/*
 * Mac50g host adapter around Emu48 ENGINE.C, KEYBOARD.C, and SOUND.C behavior,
 * plus global-state contracts from FILES.C/MOPS.C. Queues and APIs are local.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#include "Emu48LegacyCompat.h"
#include "Emu48LegacyCore.h"
#include "LegacyNet.h"
#include "LegacyRedeye.h"
#include "LegacySerial.h"
#include "Legacy/IO.h"

#include <pthread.h>

CHIPSET Chipset;
BOOL bInterrupt;
BYTE cCurrentRomType = 'Q';
UINT nCurrentClass = 50;
DWORD dwT2Cycles;
LPBYTE RMap[256];

enum {
    HPEmu48LegacyAudioQueueCapacity = 64,
    HPEmu48LegacyToneQueueCapacity = 16
};

static HPEmu48LegacyAudioEdge gAudioEdges[HPEmu48LegacyAudioQueueCapacity];
static size_t gAudioEdgeReadIndex;
static size_t gAudioEdgeCount;
static uint64_t gDroppedAudioEdges;
static HPEmu48LegacyTone gTones[HPEmu48LegacyToneQueueCapacity];
static size_t gToneReadIndex;
static size_t gToneCount;
static pthread_mutex_t gAudioEdgeLock = PTHREAD_MUTEX_INITIALIZER;

extern void EvalOpcode(LPBYTE instructionWindow);
extern void hpemu48_legacy_timers_reset(void);
extern void hpemu48_legacy_restore_loaded_storage_metadata(void);

/* FILES.C NewDocument and ENGINE.C SetT2Cycles. Capacities exclude any
 * external Port 2 card. Describing a model does not enable its execution. */
const HPEmu48LegacyModelInfo *hpemu48_legacy_model_info(HPEmu48LegacyModel model) {
    static const HPEmu48LegacyModelInfo models[] = {
        {
            .model = HPEmu48LegacyModel50g, .calculatorClass = 50,
            .packedROMBytes = 2 * 1024 * 1024, .cyclesPerSample = 369,
            .lcdWidth = HPEmu48LegacyLCDWidth, .lcdHeight = 80,
            .port0KiB = 256, .port1KiB = 128, .port2KiB = 128,
            .initialCardsStatus = 0xF, .hasFlash = 1, .hasSD = 1, .canLoad = 1
        },
        {
            .model = HPEmu48LegacyModel48GX,
            .packedROMBytes = 512 * 1024, .cyclesPerSample = 123,
            .lcdWidth = HPEmu48LegacyLCDWidth, .lcdHeight = 64,
            .port0KiB = 128, .port1KiB = 128,
            .initialCardsStatus = 0xA, .canLoad = 1
        },
        {
            .model = HPEmu48LegacyModel48SX,
            .packedROMBytes = 256 * 1024, .cyclesPerSample = 82,
            .lcdWidth = HPEmu48LegacyLCDWidth, .lcdHeight = 64,
            .port0KiB = 32, .port1KiB = 128,
            .initialCardsStatus = 0x5
        },
        {
            .model = HPEmu48LegacyModel49G,
            .packedROMBytes = 2 * 1024 * 1024, .cyclesPerSample = 123,
            .lcdWidth = HPEmu48LegacyLCDWidth, .lcdHeight = 64,
            .port0KiB = 256, .port1KiB = 128, .port2KiB = 128,
            .initialCardsStatus = 0xF, .hasFlash = 1
        }
    };
    for (size_t i = 0; i < ARRAYSIZEOF(models); ++i) {
        if (models[i].model == model) return &models[i];
    }
    return NULL;
}

static WORD hpemu48_legacy_keyboard_input(void) {
    WORD input = 0;
    for (BYTE row = 0; row < HPEmu48LegacyKeyboardRowCount; ++row) {
        if ((Chipset.out & (1U << row)) != 0) {
            input |= Chipset.Keyboard_Row[row];
        }
    }
    return input;
}

static void hpemu48_legacy_reset_audio_edges(void) {
    pthread_mutex_lock(&gAudioEdgeLock);
    gAudioEdgeReadIndex = 0;
    gAudioEdgeCount = 0;
    gDroppedAudioEdges = 0;
    gToneReadIndex = 0;
    gToneCount = 0;
    pthread_mutex_unlock(&gAudioEdgeLock);
}

void hpemu48_legacy_probe_reset(void) {
    const HPEmu48LegacyModelInfo *model = hpemu48_legacy_current_model_info();
    if (model == NULL) model = hpemu48_legacy_model_info(HPEmu48LegacyModel50g);
    memset(&Chipset, 0, sizeof(Chipset));
    cCurrentRomType = Chipset.type = (BYTE)model->model;
    nCurrentClass = model->calculatorClass;
    Chipset.IOBase = 0x100000;
    Chipset.inte = TRUE;
    Chipset.intk = TRUE;
    Chipset.IORam[LPE] = RST;
    dwT2Cycles = model->cyclesPerSample;
    bInterrupt = FALSE;
    hpemu48_legacy_reset_audio_edges();
    hpemu48_legacy_redeye_reset();
    hpemu48_legacy_serial_reset();
    hpemu48_legacy_net_reset();
    hpemu48_legacy_timers_reset();
    hpemu48_legacy_restore_loaded_storage_metadata();
}

void hpemu48_legacy_probe_copy_state(HPEmu48LegacyProbeState *state) {
    if (state == NULL) {
        return;
    }
    memset(state, 0, sizeof(*state));
    state->programCounter = Chipset.pc;
    state->dataPointer0 = Chipset.d0;
    state->dataPointer1 = Chipset.d1;
    state->returnStackPointer = Chipset.rstkp;
    memcpy(state->returnStack, Chipset.rstk, sizeof(state->returnStack));
    memcpy(state->registerA, Chipset.A, sizeof(state->registerA));
    memcpy(state->registerB, Chipset.B, sizeof(state->registerB));
    memcpy(state->registerC, Chipset.C, sizeof(state->registerC));
    memcpy(state->registerD, Chipset.D, sizeof(state->registerD));
    memcpy(state->registerR0, Chipset.R0, sizeof(state->registerR0));
    memcpy(state->registerR1, Chipset.R1, sizeof(state->registerR1));
    memcpy(state->registerR2, Chipset.R2, sizeof(state->registerR2));
    memcpy(state->registerR3, Chipset.R3, sizeof(state->registerR3));
    memcpy(state->registerR4, Chipset.R4, sizeof(state->registerR4));
    memcpy(state->statusRegister, Chipset.ST, sizeof(state->statusRegister));
    state->nibblePointer = Chipset.P;
    state->decimalMode = (uint8_t)(Chipset.mode_dec != FALSE);
    state->carry = (uint8_t)(Chipset.carry != FALSE);
    state->hardwareStatus = Chipset.HST;
    state->outputRegister = Chipset.out;
    state->inputRegister = Chipset.in;
    state->softwareInterrupt = (uint8_t)(Chipset.SoftInt != FALSE);
    state->interruptEnabled = (uint8_t)(Chipset.inte != FALSE);
    state->keyboardInterruptEnabled = (uint8_t)(Chipset.intk != FALSE);
    state->keyboardInterruptPending = (uint8_t)(Chipset.intd != FALSE);
    state->romBankAddress = Chipset.Bank_FF;
    state->ioBase = Chipset.IOBase;
    state->ioConfigured = (uint8_t)(Chipset.IOCfig != FALSE);
    state->port0BasePage = Chipset.P0Base;
    state->port0SizeMask = Chipset.P0Size;
    state->port0EndPage = Chipset.P0End;
    state->port0AddressConfigured = (uint8_t)(Chipset.P0Cfig != FALSE);
    state->port0SizeConfigured = (uint8_t)(Chipset.P0Cfg2 != FALSE);
    state->shutdown = (uint8_t)(Chipset.Shutdn != FALSE);
    state->displayOn = (uint8_t)((Chipset.IORam[BITOFFSET] & DON) != 0);
    state->headerDisplayLines = Chipset.d0size;
    state->headerDisplayAddressPage = Chipset.d0address;
    state->headerDisplayOffset = Chipset.d0offset;
    state->cycles = Chipset.cycles;
}
void SoundOut(CHIPSET *chipset, WORD output) {
    HPEmu48LegacyAudioEdge edge = {
        .cycles = chipset->cycles,
        .previousOutput = chipset->out,
        .nextOutput = output,
        .previousLevel = (uint8_t)((chipset->out >> 11) & 1),
        .nextLevel = (uint8_t)((output >> 11) & 1)
    };
    pthread_mutex_lock(&gAudioEdgeLock);
    if (gAudioEdgeCount == HPEmu48LegacyAudioQueueCapacity) {
        gAudioEdgeReadIndex =
            (gAudioEdgeReadIndex + 1) % HPEmu48LegacyAudioQueueCapacity;
        --gAudioEdgeCount;
        ++gDroppedAudioEdges;
    }
    const size_t writeIndex =
        (gAudioEdgeReadIndex + gAudioEdgeCount) % HPEmu48LegacyAudioQueueCapacity;
    gAudioEdges[writeIndex] = edge;
    ++gAudioEdgeCount;
    pthread_mutex_unlock(&gAudioEdgeLock);
}
void SoundBeep(DWORD frequency, DWORD duration) {
    if (frequency == 0 || duration == 0) {
        return;
    }
    const HPEmu48LegacyTone tone = {
        .frequency = frequency,
        .durationMilliseconds = duration
    };
    pthread_mutex_lock(&gAudioEdgeLock);
    if (gToneCount == HPEmu48LegacyToneQueueCapacity) {
        gToneReadIndex = (gToneReadIndex + 1) % HPEmu48LegacyToneQueueCapacity;
        --gToneCount;
    }
    const size_t writeIndex =
        (gToneReadIndex + gToneCount) % HPEmu48LegacyToneQueueCapacity;
    gTones[writeIndex] = tone;
    ++gToneCount;
    pthread_mutex_unlock(&gAudioEdgeLock);
}
void ScanKeyboard(BOOL active, BOOL reset) {
    if (!(active || Chipset.Shutdn || Chipset.IR15X ||
          (Chipset.intk && (Chipset.IORam[TIMER2_CTRL] & RUN) != 0))) {
        Chipset.in &= (WORD)~0x8000;
        return;
    }

    const WORD oldInput = Chipset.in;
    UpdateKdnBit();
    Chipset.dwKdnCycles = (DWORD)(Chipset.cycles & 0xFFFFFFFF);
    Chipset.in = hpemu48_legacy_keyboard_input() | Chipset.IR15X;

    BOOL keyboardInterrupt =
        (Chipset.in && (oldInput & 0x1FF) == 0) || Chipset.IR15X || reset;
    Chipset.intd = Chipset.intd || (keyboardInterrupt && !Chipset.intk);
    keyboardInterrupt = keyboardInterrupt && Chipset.intk;
    keyboardInterrupt = keyboardInterrupt || Chipset.IR15X != 0;
    keyboardInterrupt = keyboardInterrupt && Chipset.inte;

    if (Chipset.in != 0) {
        if (keyboardInterrupt) {
            Chipset.SoftInt = TRUE;
            bInterrupt = TRUE;
        }
        if (Chipset.Shutdn) {
            Chipset.bShutdnWake = TRUE;
        }
    } else {
        Chipset.intd = FALSE;
    }
}
void UpdateKdnBit(void) {
    if (Chipset.intk && (Chipset.IORam[TIMER2_CTRL] & RUN) != 0 &&
        (DWORD)(Chipset.cycles & 0xFFFFFFFF) - Chipset.dwKdnCycles >
            dwT2Cycles * 16) {
        IOBit(SRQ2, KDN, Chipset.in != 0);
    }
}

HPEmu48LegacyStatus hpemu48_legacy_keyboard_set_key(
    uint8_t row,
    uint16_t inputMask,
    uint8_t pressed
) {
    if (row >= HPEmu48LegacyKeyboardRowCount ||
        (inputMask & (uint16_t)~0xFF) != 0) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    if (pressed != 0) {
        Chipset.Keyboard_Row[row] |= (BYTE)inputMask;
    } else {
        Chipset.Keyboard_Row[row] &= (BYTE)~inputMask;
    }
    ScanKeyboard(FALSE, FALSE);
    return HPEmu48LegacyStatusOK;
}

void hpemu48_legacy_keyboard_set_on_key(uint8_t pressed) {
    Chipset.IR15X = pressed != 0 ? 0x8000 : 0;
    ScanKeyboard(FALSE, FALSE);
}

void hpemu48_legacy_copy_peripheral_state(
    HPEmu48LegacyPeripheralState *state
) {
    if (state == NULL) {
        return;
    }
    memset(state, 0, sizeof(*state));
    state->outputRegister = Chipset.out;
    state->inputRegister = Chipset.in;
    memcpy(state->keyboardRows, Chipset.Keyboard_Row, sizeof(state->keyboardRows));
    state->onKeyMask = Chipset.IR15X;
    state->keyboardScanStartCycles = Chipset.dwKdnCycles;
    state->timer2Cycles = dwT2Cycles;
    pthread_mutex_lock(&gAudioEdgeLock);
    state->droppedAudioEdges = gDroppedAudioEdges;
    pthread_mutex_unlock(&gAudioEdgeLock);
    state->softwareInterrupt = (uint8_t)(Chipset.SoftInt != FALSE);
    state->shutdownWake = (uint8_t)(Chipset.bShutdnWake != FALSE);
    state->interruptEnabled = (uint8_t)(Chipset.inte != FALSE);
    state->keyboardInterruptEnabled = (uint8_t)(Chipset.intk != FALSE);
    state->keyboardInterruptPending = (uint8_t)(Chipset.intd != FALSE);
}

size_t hpemu48_legacy_drain_audio_edges(
    HPEmu48LegacyAudioEdge *edges,
    size_t capacity
) {
    if (edges == NULL || capacity == 0) {
        return 0;
    }
    pthread_mutex_lock(&gAudioEdgeLock);
    const size_t count = capacity < gAudioEdgeCount ? capacity : gAudioEdgeCount;
    for (size_t index = 0; index < count; ++index) {
        edges[index] = gAudioEdges[gAudioEdgeReadIndex];
        gAudioEdgeReadIndex =
            (gAudioEdgeReadIndex + 1) % HPEmu48LegacyAudioQueueCapacity;
    }
    gAudioEdgeCount -= count;
    pthread_mutex_unlock(&gAudioEdgeLock);
    return count;
}

size_t hpemu48_legacy_drain_tones(
    HPEmu48LegacyTone *tones,
    size_t capacity
) {
    if (tones == NULL || capacity == 0) {
        return 0;
    }
    pthread_mutex_lock(&gAudioEdgeLock);
    const size_t count = capacity < gToneCount ? capacity : gToneCount;
    for (size_t index = 0; index < count; ++index) {
        tones[index] = gTones[gToneReadIndex];
        gToneReadIndex = (gToneReadIndex + 1) % HPEmu48LegacyToneQueueCapacity;
    }
    gToneCount -= count;
    pthread_mutex_unlock(&gAudioEdgeLock);
    return count;
}
