/*
 * HP Redeye printer transport decoder.
 *
 * The frame decoder and correction masks are derived from Emu48 REDEYE.C:
 * Copyright (C) 2011 Christoph Gießelink.
 * The explicit resettable state, bounded event queue, diagnostics, and C ABI
 * are Mac50g host adaptations.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#include "LegacyRedeye.h"

#include "Emu48LegacyCore.h"
#include "Legacy/IO.h"

#include <pthread.h>

enum {
    HPEmu48LegacyPrinterQueueCapacity = 256,
    HPEmu48LegacyPrinterErrorCharacter = 127
};

typedef struct HPEmu48LegacyRedeyeState {
    INT frameHalfBitCount;
    DWORD halfBitData;
    INT frameStarted;
} HPEmu48LegacyRedeyeState;

static const BYTE gCorrectionMasks[] = { 0x78, 0xE6, 0xD5, 0x8B };
static HPEmu48LegacyRedeyeState gRedeyeState;
static HPEmu48LegacyPrinterByte
    gPrinterBytes[HPEmu48LegacyPrinterQueueCapacity];
static size_t gPrinterByteReadIndex;
static size_t gPrinterByteCount;
static uint64_t gDroppedPrinterBytes;
static pthread_mutex_t gPrinterLock = PTHREAD_MUTEX_INITIALIZER;

static BYTE hpemu48_legacy_redeye_parity(BYTE value) {
    value ^= value >> 4;
    value ^= value >> 2;
    value ^= value >> 1;
    return value & 1;
}

static BYTE hpemu48_legacy_redeye_create_correction_bits(BYTE value) {
    BYTE correction = 0;
    for (size_t index = 0; index < ARRAYSIZEOF(gCorrectionMasks); ++index) {
        correction <<= 1;
        correction |= hpemu48_legacy_redeye_parity(
            (BYTE)(value & gCorrectionMasks[index])
        );
    }
    return correction;
}

static WORD hpemu48_legacy_redeye_correct_data(
    WORD data,
    WORD missed
) {
    while ((missed & 0xFF) != 0) {
        BYTE bitMask = 0;
        WORD correctionBit = 0x800;
        size_t correctionIndex = 0;

        for (; correctionIndex < ARRAYSIZEOF(gCorrectionMasks);
             ++correctionIndex, correctionBit >>= 1) {
            if ((missed & correctionBit) == 0) {
                bitMask = (BYTE)(missed & gCorrectionMasks[correctionIndex]);
                if (hpemu48_legacy_redeye_parity(bitMask)) {
                    break;
                }
            }
        }

        _ASSERT(correctionIndex < ARRAYSIZEOF(gCorrectionMasks));
        missed ^= bitMask;
        if (hpemu48_legacy_redeye_parity(
                (BYTE)(
                    (data & gCorrectionMasks[correctionIndex]) ^
                    ((data & correctionBit) >> 8)
                ))) {
            data ^= bitMask;
        }
    }
    return data & 0xFF;
}

static void hpemu48_legacy_redeye_enqueue(
    BYTE value,
    BYTE decodeStatus,
    BYTE missedBitCount
) {
    if (gPrinterByteCount == HPEmu48LegacyPrinterQueueCapacity) {
        gPrinterByteReadIndex =
            (gPrinterByteReadIndex + 1) %
            HPEmu48LegacyPrinterQueueCapacity;
        --gPrinterByteCount;
        ++gDroppedPrinterBytes;
    }

    const size_t writeIndex =
        (gPrinterByteReadIndex + gPrinterByteCount) %
        HPEmu48LegacyPrinterQueueCapacity;
    gPrinterBytes[writeIndex] = (HPEmu48LegacyPrinterByte) {
        .cycles = Chipset.cycles,
        .value = value,
        .decodeStatus = decodeStatus,
        .missedBitCount = missedBitCount
    };
    ++gPrinterByteCount;
}

static void hpemu48_legacy_redeye_decode_frame(void) {
    WORD data = 0;
    WORD missed = 0;
    BYTE missedBitCount = 0;
    BYTE decodeStatus = HPEmu48LegacyPrinterDecodeStatusValid;

    gRedeyeState.frameHalfBitCount = 0;
    gRedeyeState.frameStarted = 0;

    for (INT bit = 0; bit < 12; ++bit) {
        const BYTE pair = (BYTE)(gRedeyeState.halfBitData & 3);
        if (pair == 0 || pair == 3) {
            missed |= (WORD)(1U << bit);
            ++missedBitCount;
        } else {
            data |= (WORD)((pair >> 1) << bit);
        }
        gRedeyeState.halfBitData >>= 2;
    }

    if (missedBitCount <= 2) {
        const BYTE originalParity = (BYTE)(data >> 8);
        BYTE recalculatedParityMask = (BYTE)~(missed >> 8);
        if (missedBitCount != 0) {
            data = hpemu48_legacy_redeye_correct_data(data, missed);
            decodeStatus = HPEmu48LegacyPrinterDecodeStatusCorrected;
        }

        data &= 0xFF;
        recalculatedParityMask &=
            hpemu48_legacy_redeye_create_correction_bits((BYTE)data);
        if (originalParity != recalculatedParityMask) {
            data = HPEmu48LegacyPrinterErrorCharacter;
            decodeStatus = HPEmu48LegacyPrinterDecodeStatusError;
        }
    } else {
        data = HPEmu48LegacyPrinterErrorCharacter;
        decodeStatus = HPEmu48LegacyPrinterDecodeStatusError;
    }

    hpemu48_legacy_redeye_enqueue(
        (BYTE)data,
        decodeStatus,
        missedBitCount
    );
}

void hpemu48_legacy_redeye_reset(void) {
    pthread_mutex_lock(&gPrinterLock);
    memset(&gRedeyeState, 0, sizeof(gRedeyeState));
    gPrinterByteReadIndex = 0;
    gPrinterByteCount = 0;
    gDroppedPrinterBytes = 0;
    pthread_mutex_unlock(&gPrinterLock);
}

void hpemu48_legacy_redeye_write(BYTE halfBit) {
    const BOOL ledServiceRequest =
        (Chipset.IORam[LCR] & ELBE) != 0;
    IOBit(SRQ2, LSRQ, ledServiceRequest);
    if (ledServiceRequest) {
        Chipset.SoftInt = TRUE;
        bInterrupt = TRUE;
    }

    if ((cCurrentRomType == 'E' && nCurrentClass == 40) ||
        cCurrentRomType == 'X') {
        return;
    }

    pthread_mutex_lock(&gPrinterLock);
    gRedeyeState.halfBitData =
        (gRedeyeState.halfBitData << 1) | (halfBit & LBO);

    if (gRedeyeState.frameHalfBitCount == 0 &&
        (gRedeyeState.halfBitData & 0x3F) == 0x07) {
        gRedeyeState.frameStarted = 1;
    }

    if (gRedeyeState.frameHalfBitCount == 24) {
        hpemu48_legacy_redeye_decode_frame();
        pthread_mutex_unlock(&gPrinterLock);
        return;
    }

    gRedeyeState.frameHalfBitCount += gRedeyeState.frameStarted;
    pthread_mutex_unlock(&gPrinterLock);
}

size_t hpemu48_legacy_drain_printer_bytes(
    HPEmu48LegacyPrinterByte *bytes,
    size_t capacity
) {
    if (bytes == NULL || capacity == 0) {
        return 0;
    }

    pthread_mutex_lock(&gPrinterLock);
    const size_t count =
        capacity < gPrinterByteCount ? capacity : gPrinterByteCount;
    for (size_t index = 0; index < count; ++index) {
        bytes[index] = gPrinterBytes[gPrinterByteReadIndex];
        gPrinterByteReadIndex =
            (gPrinterByteReadIndex + 1) %
            HPEmu48LegacyPrinterQueueCapacity;
    }
    gPrinterByteCount -= count;
    pthread_mutex_unlock(&gPrinterLock);
    return count;
}

void hpemu48_legacy_copy_printer_transport_state(
    HPEmu48LegacyPrinterTransportState *state
) {
    if (state == NULL) {
        return;
    }

    memset(state, 0, sizeof(*state));
    pthread_mutex_lock(&gPrinterLock);
    state->droppedByteCount = gDroppedPrinterBytes;
    state->halfBitData = gRedeyeState.halfBitData;
    state->queuedByteCount = (uint32_t)gPrinterByteCount;
    state->frameHalfBitCount =
        (uint8_t)gRedeyeState.frameHalfBitCount;
    state->frameStarted = (uint8_t)(gRedeyeState.frameStarted != 0);
    state->ledControl = Chipset.IORam[LCR];
    state->ledBuffer = Chipset.IORam[LBR];
    state->ledServiceRequest =
        (uint8_t)((Chipset.IORam[SRQ2] & LSRQ) != 0);
    state->softwareInterrupt = (uint8_t)(Chipset.SoftInt != FALSE);
    pthread_mutex_unlock(&gPrinterLock);
}
