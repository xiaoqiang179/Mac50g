/*
 * Deterministic timer and I/O behavior adapted from Emu48 TIMER.C, MOPS.C,
 * and ENGINE.C; Win32 timing is replaced by explicit emulated cycle deltas.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#include "Emu48LegacyCompat.h"
#include "Emu48LegacyCore.h"
#include "LegacyRedeye.h"
#include "LegacySerial.h"
#include "Legacy/IO.h"

/* ENGINE.C selects dwT2Cycles per 1/16384 s. TIMER.C uses a 62 ms
 * Timer1 period and integer division for the cycle estimate in CalcT2. */
static uint64_t hpemu48_timer1_phase_threshold(void) {
    return (uint64_t)dwT2Cycles * 16384 * 62;
}

static uint32_t hpemu48_timer2_cycles_per_tick(void) {
    return (9 * dwT2Cycles) / 5;
}

static BOOL gTimersRunning;
static uint64_t gTimerLastCycles;
static uint64_t gTimer1PhaseMilliCycles;
static uint32_t gTimer2CycleRemainder;
static BOOL gTimer1InterruptLine;
static BOOL gTimer2InterruptLine;

static void hpemu48_legacy_timers_advance_delta(uint64_t cycleDelta);

static void hpemu48_legacy_check_timer1(BYTE value) {
    gTimer1InterruptLine =
        (Chipset.IORam[TIMER1_CTRL] & INTR) != 0 && (value & 8) != 0;
    IOBit(SRQ1, TSRQ, gTimer1InterruptLine || gTimer2InterruptLine);

    if ((value & 8) == 0) {
        Chipset.IORam[TIMER1_CTRL] &= (BYTE)~SRQ;
        return;
    }
    if ((Chipset.IORam[TIMER1_CTRL] & (WKE | INTR)) != 0) {
        Chipset.IORam[TIMER1_CTRL] |= SRQ;
    }
    if ((!Chipset.Shutdn || (Chipset.IORam[TIMER1_CTRL] & WKE) != 0) &&
        (Chipset.IORam[TIMER1_CTRL] & INTR) != 0) {
        Chipset.SoftInt = TRUE;
        bInterrupt = TRUE;
    }
    if (Chipset.Shutdn && (Chipset.IORam[TIMER1_CTRL] & WKE) != 0) {
        Chipset.IORam[TIMER1_CTRL] &= (BYTE)~WKE;
        Chipset.bShutdnWake = TRUE;
    }
}

static void hpemu48_legacy_check_timer2(DWORD value) {
    gTimer2InterruptLine =
        (Chipset.IORam[TIMER2_CTRL] & INTR) != 0 &&
        (value & 0x80000000U) != 0;
    IOBit(SRQ1, TSRQ, gTimer1InterruptLine || gTimer2InterruptLine);

    if ((value & 0x80000000U) == 0) {
        Chipset.IORam[TIMER2_CTRL] &= (BYTE)~SRQ;
        return;
    }
    if ((Chipset.IORam[TIMER2_CTRL] & (WKE | INTR)) != 0) {
        Chipset.IORam[TIMER2_CTRL] |= SRQ;
    }
    if ((!Chipset.Shutdn || (Chipset.IORam[TIMER2_CTRL] & WKE) != 0) &&
        (Chipset.IORam[TIMER2_CTRL] & INTR) != 0) {
        Chipset.SoftInt = TRUE;
        bInterrupt = TRUE;
    }
    if (Chipset.Shutdn && (Chipset.IORam[TIMER2_CTRL] & WKE) != 0) {
        Chipset.IORam[TIMER2_CTRL] &= (BYTE)~WKE;
        Chipset.bShutdnWake = TRUE;
    }
}

void hpemu48_legacy_timers_reset(void) {
    gTimersRunning = FALSE;
    gTimerLastCycles = Chipset.cycles;
    gTimer1PhaseMilliCycles = 0;
    gTimer2CycleRemainder = 0;
    gTimer1InterruptLine = FALSE;
    gTimer2InterruptLine = FALSE;
}

void hpemu48_legacy_timers_advance(void) {
    const uint64_t now = Chipset.cycles;
    const uint64_t cycleDelta = now - gTimerLastCycles;
    gTimerLastCycles = now;
    hpemu48_legacy_timers_advance_delta(cycleDelta);
}

static void hpemu48_legacy_timers_advance_delta(uint64_t cycleDelta) {
    if (!gTimersRunning || cycleDelta == 0) {
        return;
    }

    const uint64_t timer1Threshold = hpemu48_timer1_phase_threshold();
    gTimer1PhaseMilliCycles += cycleDelta * 1000;
    while (gTimer1PhaseMilliCycles >= timer1Threshold) {
        gTimer1PhaseMilliCycles -= timer1Threshold;
        Chipset.t1 = (Chipset.t1 - 1) & 0x0F;
        hpemu48_legacy_check_timer1(Chipset.t1);
    }

    const uint32_t timer2Period = hpemu48_timer2_cycles_per_tick();
    const uint64_t timer2Cycles = gTimer2CycleRemainder + cycleDelta;
    const uint64_t timer2Ticks = timer2Cycles / timer2Period;
    gTimer2CycleRemainder = (uint32_t)(timer2Cycles % timer2Period);
    if (timer2Ticks != 0) {
        Chipset.t2 -= (DWORD)timer2Ticks;
        if (Chipset.inte && (Chipset.t2 & 0x80000000U) != 0 &&
            (!Chipset.Shutdn || (Chipset.IORam[TIMER2_CTRL] & WKE) != 0) &&
            (Chipset.IORam[TIMER2_CTRL] & INTR) != 0) {
            Chipset.t2 = 0xFFFFFFFFU;
        }
        hpemu48_legacy_check_timer2(Chipset.t2);
    }
}

HPEmu48LegacyStatus hpemu48_legacy_idle(
    uint64_t deviceCycleDelta,
    HPEmu48LegacyIdleResult *result
) {
    if (result == NULL || deviceCycleDelta == 0) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    memset(result, 0, sizeof(*result));
    result->deviceCycleDelta = deviceCycleDelta;
    result->programCounter = Chipset.pc;
    if (!Chipset.Shutdn) {
        result->shutdown = 0;
        return HPEmu48LegacyStatusInvalidArgument;
    }

    hpemu48_legacy_timers_advance_delta(deviceCycleDelta);
    if (Chipset.bShutdnWake || Chipset.in != 0) {
        Chipset.Shutdn = FALSE;
        Chipset.bShutdnWake = FALSE;
        bInterrupt = FALSE;
        result->woke = 1;
        result->interruptTaken =
            (uint8_t)(hpemu48_legacy_service_pending_interrupt() != FALSE);
    }
    result->programCounter = Chipset.pc;
    result->shutdown = (uint8_t)(Chipset.Shutdn != FALSE);
    return HPEmu48LegacyStatusOK;
}

void StartTimers(void) {
    if (gTimersRunning || dwT2Cycles == 0 || (Chipset.IORam[TIMER2_CTRL] & RUN) == 0) {
        return;
    }
    gTimersRunning = TRUE;
    gTimerLastCycles = Chipset.cycles;
    gTimer1PhaseMilliCycles = 0;
    gTimer2CycleRemainder = 0;
    hpemu48_legacy_check_timer1(Chipset.t1);
    hpemu48_legacy_check_timer2(Chipset.t2);
}

void StopTimers(void) {
    if (!gTimersRunning) {
        return;
    }
    hpemu48_legacy_timers_advance();
    gTimersRunning = FALSE;
}

BYTE ReadT1(void) {
    hpemu48_legacy_timers_advance();
    hpemu48_legacy_check_timer1(Chipset.t1);
    return Chipset.t1;
}

DWORD ReadT2(void) {
    hpemu48_legacy_timers_advance();
    hpemu48_legacy_check_timer2(Chipset.t2);
    return Chipset.t2;
}

void SetT1(BYTE value) {
    hpemu48_legacy_timers_advance();
    value &= 0x0F;
    if (Chipset.t1 == value) {
        return;
    }
    Chipset.t1 = value;
    if (gTimersRunning) {
        gTimer1PhaseMilliCycles = 0;
    }
    hpemu48_legacy_check_timer1(Chipset.t1);
}

void SetT2(DWORD value) {
    hpemu48_legacy_timers_advance();
    Chipset.t2 = value;
    if (gTimersRunning) {
        gTimer2CycleRemainder = 0;
    }
    hpemu48_legacy_check_timer2(Chipset.t2);
}

/* MOPS.C ReadIO(0x19): the card contacts can pull the interrupt lines low
 * when detection is off. A debugger/LCD peek must not acknowledge anything. */
static BYTE hpemu48_read_srq2(BOOL update) {
    if (update) {
        UpdateKdnBit();
    }
    BYTE value = Chipset.IORam[SRQ2];
    BOOL nint2 = Chipset.IORam[SRQ1] == 0 && (value & LSRQ) == 0;
    if ((Chipset.IORam[CARDCTL] & ECDT) == 0 &&
        (Chipset.IORam[TIMER2_CTRL] & RUN) != 0) {
        nint2 = nint2 && (Chipset.cards_status & (P2W | P2C)) != P2C;
        if ((Chipset.cards_status & (P1W | P1C)) == P1C) {
            value &= (BYTE)~NINT;
        }
    }
    value = (value & (BYTE)~NINT2) | (nint2 ? NINT2 : 0);
    if (update) {
        Chipset.IORam[SRQ2] = value;
    }
    return value;
}

void ReadIO(BYTE *destination, DWORD offset, DWORD count, BOOL update) {
    for (DWORD index = 0; index < count; ++index) {
        const DWORD current = offset + index;
        if (current >= CRC && current < CRC + 4) {
            destination[index] = (Chipset.crc >> ((current - CRC) * 4)) & 0x0F;
        } else if (current == LPE) {
            destination[index] = Chipset.IORam[current];
            if (update) {
                Chipset.IORam[current] &= (BYTE)~RST;
            }
        } else if (current == CARDCTL) {
            BYTE control = Chipset.IORam[current] & (ECDT | RCDT);
            if ((Chipset.IORam[SRQ2] & NINT) == 0) {
                control |= SMP;
            }
            destination[index] = control;
            if (update) {
                Chipset.IORam[current] = control;
            }
        } else if (current == CARDSTAT) {
            destination[index] =
                (Chipset.IORam[CARDCTL] & ECDT) != 0
                    ? Chipset.cards_status
                    : 0;
        } else if (current == IOC) {
            destination[index] = Chipset.IORam[current];
        } else if (current == RCS) {
            destination[index] = Chipset.IORam[current] | RX;
        } else if (current == TCS) {
            destination[index] = Chipset.IORam[current];
        } else if (current == CRER) {
            destination[index] = 0;
        } else if (current == RBR_LSB) {
            destination[index] = Chipset.IORam[current];
        } else if (current == RBR_MSB) {
            destination[index] = Chipset.IORam[current];
            if (update) {
                Chipset.IORam[RCS] &= (BYTE)~RBF;
                hpemu48_legacy_serial_update_usrq();
            }
        } else if (current == SRQ2) {
            destination[index] = hpemu48_read_srq2(update);
        } else if (current == LCR) {
            destination[index] =
                Chipset.IORam[current] & (LED | ELBE);
        } else if (current == LBR) {
            destination[index] = Chipset.IORam[current] & LBO;
        } else if ((current >= DISP1CTL && current < LINECOUNT) ||
                   (current >= DISP2CTL && current < DISP2CTL + 5)) {
            destination[index] = 3; /* Write-only LCD address/stride registers. */
        } else if (current == LINECOUNT + 1) {
            destination[index] = Chipset.IORam[current];
            if (update) {
                /* MOPS.C latches the high nibble into 0x2A..0x2D on read. */
                memset(&Chipset.IORam[current + 1], destination[index], 4);
            }
        } else if (current == TIMER1_CTRL) {
            if (update) {
                (void)ReadT1();
            }
            destination[index] = Chipset.IORam[current];
        } else if (current == TIMER2_CTRL) {
            if (update) {
                (void)ReadT2();
            }
            destination[index] = Chipset.IORam[current];
        } else if (current == TIMER1) {
            destination[index] = update ? ReadT1() : Chipset.t1;
        } else if (current >= TIMER2 && current < 0x40) {
            const DWORD timer2 = update ? ReadT2() : Chipset.t2;
            destination[index] =
                (BYTE)((timer2 >> ((current - TIMER2) * 4)) & 0x0F);
        } else {
            destination[index] = Chipset.IORam[current];
        }
    }
}

void WriteIO(BYTE *source, DWORD offset, DWORD count) {
    DWORD index = 0;
    BOOL tbrWritten = FALSE;
    while (index < count) {
        const DWORD current = offset + index;
        const BYTE value = source[index] & 0x0F;
        if (current >= CRC && current < CRC + 4) {
            const DWORD shift = (current - CRC) * 4;
            Chipset.crc = (WORD)((Chipset.crc & ~(0x0FU << shift)) |
                                 ((DWORD)value << shift));
        } else if (current == LPD || current == 0x0A || current == CARDSTAT ||
                   current == SRQ1 || current == SRQ2 ||
                   (current > LINECOUNT + 1 && current < TIMER1_CTRL) ||
                   current == 0x35 || current == 0x36) {
            /* Read-only status registers and reserved LCD addresses. */
        } else if (current == BAUD) {
            Chipset.IORam[current] =
                (Chipset.IORam[current] & UCK) | (value & 0x07);
        } else if (current == CARDCTL) {
            BYTE cardControl = value;
            if ((cardControl & SWINT) != 0) {
                cardControl &= (ECDT | RCDT | SMP);
                Chipset.SoftInt = TRUE;
                bInterrupt = TRUE;
            }
            if ((cardControl & SMP) == 0) {
                BOOL nint = TRUE;
                if ((cardControl & ECDT) == 0 &&
                    (Chipset.IORam[TIMER2_CTRL] & RUN) != 0) {
                    nint =
                        (Chipset.cards_status & (P1W | P1C)) != P1C;
                }
                IOBit(SRQ2, NINT, nint);
            }
            if (((cardControl ^ Chipset.IORam[current]) & ECDT) != 0 &&
                (cardControl & ECDT) == 0 &&
                (Chipset.IORam[TIMER2_CTRL] & RUN) != 0) {
                BOOL nint = (Chipset.IORam[SRQ2] & NINT) != 0;
                if ((Chipset.cards_status & (P1W | P1C)) != P1C) {
                    nint = nint && (ReadT2() & 1) != 0;
                }
                IOBit(SRQ2, NINT, nint);
                Chipset.HST |= MP;
                if (Chipset.cards_status != (P2W | P1W | P2C | P1C) ||
                    (Chipset.IORam[SRQ2] & NINT2) == 0 ||
                    (Chipset.IORam[SRQ2] & NINT) == 0) {
                    Chipset.SoftInt = TRUE;
                    bInterrupt = TRUE;
                }
            }
            Chipset.IORam[current] = cardControl;
        } else if (current == IOC) {
            Chipset.IORam[current] = value;
            if ((value & SON) == 0) {
                Chipset.IORam[IOC] = 0;
                Chipset.IORam[RCS] = 0;
                Chipset.IORam[TCS] = 0;
                Chipset.IORam[RBR_LSB] = 0;
                Chipset.IORam[RBR_MSB] = 0;
                Chipset.IORam[TBR_LSB] = 0;
                Chipset.IORam[TBR_MSB] = 0;
            }
            if (hpemu48_legacy_serial_update_usrq()) {
                Chipset.SoftInt = TRUE;
                bInterrupt = TRUE;
            }
        } else if (current == RCS) {
            if (Chipset.IORam[IOC] & SON) {
                Chipset.IORam[current] =
                    (Chipset.IORam[current] & RX) | (value & 0x07);
            }
        } else if (current == TCS) {
            if (Chipset.IORam[IOC] & SON) {
                Chipset.IORam[current] = value;
            }
        } else if (current == CRER) {
            IOBit(RCS, RER, FALSE);
        } else if (current == RBR_LSB || current == RBR_MSB) {
            /* Receive buffer register is read-only. */
        } else if (current == TBR_LSB || current == TBR_MSB) {
            if (Chipset.IORam[IOC] & SON) {
                Chipset.IORam[current] = value;
                tbrWritten = TRUE;
            }
        } else if (current == LCR) {
            if (cCurrentRomType != 'Q' &&
                cCurrentRomType != '2' &&
                cCurrentRomType != 'P' &&
                ((value ^ Chipset.IORam[current]) & ELBE) != 0) {
                const BOOL ledServiceRequest =
                    (value & (ELBE | LBF)) == ELBE;
                IOBit(SRQ2, LSRQ, ledServiceRequest);
                if (ledServiceRequest) {
                    Chipset.SoftInt = TRUE;
                    bInterrupt = TRUE;
                }
            }
            Chipset.IORam[current] = value;
        } else if (current == LBR) {
            hpemu48_legacy_redeye_write(value & LBO);
            Chipset.IORam[current] = value & LBO;
        } else if (current == LINECOUNT + 1) {
            /* Only the two LC bits set display geometry. The GX bus samples
             * DA19 directly here on each ROM access. M32 is read-only. */
            Chipset.lcounter =
                (Chipset.lcounter & ~0x30U) | ((value & (LC5 | LC4)) << 4);
            Chipset.IORam[current] = (Chipset.IORam[current] & M32) |
                                     (value & (DA19 | LC5 | LC4));
        } else if (current == TIMER1_CTRL) {
            Chipset.IORam[current] = value;
            (void)ReadT1();
        } else if (current == TIMER2_CTRL) {
            Chipset.IORam[current] = value;
            (void)ReadT2();
            if ((value & RUN) != 0) {
                StartTimers();
            } else {
                StopTimers();
            }
        } else if (current == TIMER1) {
            SetT1(value);
        } else if (current >= TIMER2 && current < 0x40) {
            DWORD timer2 = ReadT2();
            DWORD timer2NibbleCount = count - index;
            const DWORD availableNibbles = 0x40 - current;
            if (timer2NibbleCount > availableNibbles) {
                timer2NibbleCount = availableNibbles;
            }
            for (DWORD nibbleIndex = 0;
                 nibbleIndex < timer2NibbleCount;
                 ++nibbleIndex) {
                const DWORD shift =
                    (current - TIMER2 + nibbleIndex) * 4;
                const DWORD nibble = source[index + nibbleIndex] & 0x0F;
                timer2 =
                    (timer2 & ~(0x0FU << shift)) | (nibble << shift);
            }
            SetT2(timer2);
            index += timer2NibbleCount;
            continue;
        } else {
            Chipset.IORam[current] = value;
            if (current == BITOFFSET) {
                Chipset.boffset = value & (OFF2 | OFF1 | OFF0);
            } else if (current == 0x01) {
                Chipset.contrast = (Chipset.contrast & 0x10) | value;
            } else if (current == 0x02) {
                Chipset.contrast =
                    (Chipset.contrast & 0x0F) | ((value & 1) << 4);
            } else if (current >= DISP1CTL && current < DISP1CTL + 5) {
                DWORD address = 0;
                for (DWORD nibble = 0; nibble < 5; ++nibble) {
                    address |= (DWORD)Chipset.IORam[DISP1CTL + nibble]
                        << (nibble * 4);
                }
                Chipset.start1 = address & 0xFFFFE;
            } else if (current >= LINENIBS && current < LINENIBS + 3) {
                INT lineOffset = 0;
                for (DWORD nibble = 0; nibble < 3; ++nibble) {
                    lineOffset |= (INT)Chipset.IORam[LINENIBS + nibble]
                        << (nibble * 4);
                }
                if ((lineOffset & 0x800) != 0) {
                    lineOffset -= 0x1000;
                }
                Chipset.loffset = (signed short)lineOffset;
            } else if (current == LINECOUNT) {
                Chipset.lcounter = (Chipset.lcounter & ~0x0FU) | value;
            } else if (current >= DISP2CTL && current < DISP2CTL + 5) {
                DWORD address = 0;
                for (DWORD nibble = 0; nibble < 5; ++nibble) {
                    address |= (DWORD)Chipset.IORam[DISP2CTL + nibble]
                        << (nibble * 4);
                }
                Chipset.start2 = address & 0xFFFFE;
            }
        }
        ++index;
    }

    if (tbrWritten) {
        IOBit(TCS, TBF, TRUE);
        hpemu48_legacy_serial_transmit();
    }
}

void hpemu48_legacy_copy_timer_state(HPEmu48LegacyTimerState *state) {
    if (state == NULL) {
        return;
    }
    hpemu48_legacy_timers_advance();
    memset(state, 0, sizeof(*state));
    state->cycles = Chipset.cycles;
    state->timer1PhaseMilliCycles = gTimer1PhaseMilliCycles;
    state->timer2 = Chipset.t2;
    state->timer2CycleRemainder = gTimer2CycleRemainder;
    state->timer1 = Chipset.t1;
    state->timer1Control = Chipset.IORam[TIMER1_CTRL];
    state->timer2Control = Chipset.IORam[TIMER2_CTRL];
    state->running = (uint8_t)(gTimersRunning != FALSE);
    state->serviceRequest1 = Chipset.IORam[SRQ1];
    state->serviceRequest2 = Chipset.IORam[SRQ2];
    state->softwareInterrupt = (uint8_t)(Chipset.SoftInt != FALSE);
    state->shutdownWake = (uint8_t)(Chipset.bShutdnWake != FALSE);
    state->crc = Chipset.crc;
}

void hpemu48_legacy_timers_resume_from_snapshot(void) {
    hpemu48_legacy_timers_reset();
    if ((Chipset.IORam[TIMER2_CTRL] & RUN) != 0) {
        StartTimers();
    }
}

void hpemu48_legacy_timers_copy_phase_state(
    uint64_t *phaseMilliCycles,
    uint32_t *cycleRemainder,
    uint8_t *running
) {
    hpemu48_legacy_timers_advance();
    if (phaseMilliCycles != NULL) {
        *phaseMilliCycles = gTimer1PhaseMilliCycles;
    }
    if (cycleRemainder != NULL) {
        *cycleRemainder = gTimer2CycleRemainder;
    }
    if (running != NULL) {
        *running = (uint8_t)(gTimersRunning != FALSE);
    }
}

void hpemu48_legacy_timers_restore_phase_state(
    uint64_t phaseMilliCycles,
    uint32_t cycleRemainder
) {
    gTimer1PhaseMilliCycles = phaseMilliCycles % hpemu48_timer1_phase_threshold();
    gTimer2CycleRemainder = cycleRemainder % hpemu48_timer2_cycles_per_tick();
    gTimerLastCycles = Chipset.cycles;
}

void hpemu48_legacy_probe_advance_cycles(uint64_t cycleDelta) {
    Chipset.cycles += cycleDelta;
    hpemu48_legacy_timers_advance();
}

void hpemu48_legacy_probe_set_shutdown(uint8_t shutdown) {
    Chipset.Shutdn = shutdown != 0;
    Chipset.bShutdnWake = FALSE;
}

HPEmu48LegacyStatus hpemu48_legacy_probe_read_io(
    uint8_t offset,
    uint8_t *nibbles,
    size_t count,
    uint8_t update
) {
    if (nibbles == NULL || count == 0 || offset >= 0x40 ||
        count > 0x40 - offset) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    ReadIO(nibbles, offset, (DWORD)count, update != 0);
    if (update != 0 && offset + count == 0x40) {
        const BYTE nibble = nibbles[count - 1];
        Chipset.crc =
            (Chipset.crc >> 4) ^ (((Chipset.crc ^ nibble) & 0xF) * 0x1081);
    }
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_probe_write_io(
    uint8_t offset,
    const uint8_t *nibbles,
    size_t count
) {
    if (nibbles == NULL || count == 0 || offset >= 0x40 ||
        count > 0x40 - offset) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    for (size_t index = 0; index < count; ++index) {
        if (nibbles[index] > 0x0F) {
            return HPEmu48LegacyStatusInvalidArgument;
        }
    }
    WriteIO((BYTE *)nibbles, offset, (DWORD)count);
    return HPEmu48LegacyStatusOK;
}
