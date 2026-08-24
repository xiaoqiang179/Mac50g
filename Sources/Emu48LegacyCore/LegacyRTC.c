/*
 * HP 48/49/50 real-time clock seed, adapted from Emu48 TIMER.C SetHP48Time().
 * The host supplies a broken-down local wall clock; this module converts it
 * into the 31-nibble "clock + auto-off + CRC" block the ROM reads from Port0.
 * No OS time API is called here, so the conversion stays deterministic.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#include "Emu48LegacyCompat.h"
#include "Emu48LegacyCore.h"

/*
 * Port0 nibble offset of the clock block. The reference uses `Port0 + RPLTIME`
 * with RPLTIME = 0x58 for the G/GX and 49G/49g+/50g (0x52 for the S). Only the
 * Q/Class 50 configuration is supported, hence the fixed 0x58. As an HP bus
 * address this is 0x80000 (P0 base) + 0x58 = 0x80058.
 */
enum { HPEmu48LegacyRTCNibbleOffset = 0x58 };

/* 13 time + 4 CRC + 13 auto-off + 1 sentinel nibbles. */
enum { HPEmu48LegacyRTCNibbleCount = 31 };

/* Auto-off delay in 8192 Hz ticks: 10 minutes * 60 s * 8192 ticks/s. */
enum { HPEmu48LegacyRTCOffTime = 10 * 60 * 8192 };

/* Kermit nibble CRC used by the HP clock block (reference `UpCRC`). */
static uint16_t hpemu48_up_crc(uint16_t crc, uint8_t nibble) {
    return (uint16_t)((crc >> 4) ^ (((crc ^ nibble) & 0xF) * 0x1081));
}

static BOOL hpemu48_rtc_wall_clock_is_valid(const HPEmu48LegacyWallClock *clock) {
    return clock->month >= 1 && clock->month <= 12 &&
        clock->day >= 1 && clock->day <= 31 &&
        clock->hour <= 23 &&
        clock->minute <= 59 &&
        clock->second <= 59 &&
        clock->millisecond <= 999;
}

/* Days since 01.01.0000, the Erlang BIF `localtime/0` day count used by the
 * reference. Kept as the reference's integer arithmetic (its trailing
 * `-719469L + 719528L` is the constant +59 offset). */
static uint32_t hpemu48_rtc_days_since_year_zero(
    uint32_t year,
    uint32_t month,
    uint32_t day
) {
    uint32_t adjustedMonth = month;
    if (adjustedMonth > 2) {
        adjustedMonth -= 3;
    } else {
        adjustedMonth += 9;
        --year;
    }
    uint32_t days = day + (153 * adjustedMonth + 2) / 5;
    days += (146097 * (year / 100)) / 4;
    days += (1461 * (year % 100)) / 4;
    days += (uint32_t)(-719469 + 719528);
    return days;
}

/* Wall-clock fields -> 64-bit HP clock ticks at 8192 ticks/s. */
static uint64_t hpemu48_rtc_ticks(const HPEmu48LegacyWallClock *clock) {
    uint64_t ticks = hpemu48_rtc_days_since_year_zero(
        clock->year, clock->month, clock->day
    );
    ticks = ticks * 24 + clock->hour;
    ticks = ticks * 60 + clock->minute;
    ticks = ticks * 60 + clock->second;
    ticks = (ticks << 13) | (((uint64_t)clock->millisecond << 10) / 125);
    return ticks;
}

/*
 * Encode the 31-nibble block at the reference layout:
 *   [0..12]  date/time (low nibble first)
 *   [13..16] Kermit CRC over the 13 time nibbles (low nibble first)
 *   [17..29] auto-off target (time + 10 min), low nibble first
 *   [30]     0xF sentinel
 * The current timer2 value is folded into the clock, matching the reference.
 */
static void hpemu48_rtc_encode_nibbles(
    const HPEmu48LegacyWallClock *clock,
    uint32_t timer2,
    BYTE *nibbles
) {
    uint64_t ticks = hpemu48_rtc_ticks(clock) + timer2;
    uint64_t time = ticks + HPEmu48LegacyRTCOffTime;
    uint16_t crc = 0;
    unsigned index;
    for (index = 0; index < 13; ++index) {
        const BYTE timeNibble = (BYTE)(ticks & 0xF);
        nibbles[index] = timeNibble;
        crc = hpemu48_up_crc(crc, timeNibble);
        ticks >>= 4;
        nibbles[13 + 4 + index] = (BYTE)(time & 0xF);
        time >>= 4;
    }
    for (index = 0; index < 4; ++index) {
        nibbles[13 + index] = (BYTE)(crc & 0xF);
        crc >>= 4;
    }
    nibbles[13 + 4 + 13] = 0xF;
}

HPEmu48LegacyStatus hpemu48_legacy_rtc_write_time(
    const HPEmu48LegacyWallClock *clock
) {
    if (clock == NULL || !hpemu48_rtc_wall_clock_is_valid(clock)) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    BYTE nibbles[HPEmu48LegacyRTCNibbleCount];
    hpemu48_rtc_encode_nibbles(clock, Chipset.t2, nibbles);

    if (!hpemu48_port0_write(
            nibbles, HPEmu48LegacyRTCNibbleOffset, HPEmu48LegacyRTCNibbleCount)) {
        return HPEmu48LegacyStatusROMNotLoaded;
    }
    return HPEmu48LegacyStatusOK;
}
