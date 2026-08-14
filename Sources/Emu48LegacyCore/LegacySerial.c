/*
 * HP serial (UART) printer transport.
 *
 * Register and transmit behavior is derived from Emu48 MOPS.C and SERIAL.C by
 * Christoph Gießelink. The explicit resettable state, bounded event queue,
 * diagnostics, and C ABI are Mac50g host adaptations mirroring LegacyRedeye.c.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#include "LegacySerial.h"

#include "Emu48LegacyCore.h"
#include "Legacy/IO.h"

#include <pthread.h>

enum {
    HPEmu48LegacySerialQueueCapacity = 256
};

static HPEmu48LegacySerialByte
    gSerialBytes[HPEmu48LegacySerialQueueCapacity];
static size_t gSerialByteReadIndex;
static size_t gSerialByteCount;
static uint64_t gDroppedSerialBytes;
static pthread_mutex_t gSerialLock = PTHREAD_MUTEX_INITIALIZER;

static void hpemu48_legacy_serial_enqueue(BYTE value) {
    pthread_mutex_lock(&gSerialLock);
    if (gSerialByteCount == HPEmu48LegacySerialQueueCapacity) {
        gSerialByteReadIndex =
            (gSerialByteReadIndex + 1) % HPEmu48LegacySerialQueueCapacity;
        --gSerialByteCount;
        ++gDroppedSerialBytes;
    }

    const size_t writeIndex =
        (gSerialByteReadIndex + gSerialByteCount) %
        HPEmu48LegacySerialQueueCapacity;
    gSerialBytes[writeIndex] = (HPEmu48LegacySerialByte) {
        .cycles = Chipset.cycles,
        .value = value
    };
    ++gSerialByteCount;
    pthread_mutex_unlock(&gSerialLock);
}

void hpemu48_legacy_serial_reset(void) {
    pthread_mutex_lock(&gSerialLock);
    gSerialByteReadIndex = 0;
    gSerialByteCount = 0;
    gDroppedSerialBytes = 0;
    pthread_mutex_unlock(&gSerialLock);
}

static BOOL hpemu48_legacy_serial_usrq_active(void) {
    const BYTE ioc = Chipset.IORam[IOC];

    // NINT2ERBZ || NINT2ERBF || NINT2ETBE (Emu48 SERIAL.C).
    return ((ioc & (SON | ERBZ)) == (SON | ERBZ) &&
            (Chipset.IORam[RCS] & RBZ) != 0) ||
           ((ioc & (SON | ERBF)) == (SON | ERBF) &&
            (Chipset.IORam[RCS] & RBF) != 0) ||
           ((ioc & (SON | ETBE)) == (SON | ETBE) &&
            (Chipset.IORam[TCS] & TBF) == 0);
}

BOOL hpemu48_legacy_serial_update_usrq(void) {
    const BOOL usrq = hpemu48_legacy_serial_usrq_active();
    IOBit(SRQ1, USRQ, usrq);
    return usrq;
}

void hpemu48_legacy_serial_transmit(void) {
    const BYTE value =
        (BYTE)((Chipset.IORam[TBR_MSB] << 4) | Chipset.IORam[TBR_LSB]);

    hpemu48_legacy_serial_enqueue(value);

    // No host serial port: the byte is consumed synchronously, so the
    // transmitter is never observably busy (mirrors Emu48's no-port path).
    IOBit(TCS, TBF, FALSE);
    IOBit(TCS, TBZ, FALSE);

    if (hpemu48_legacy_serial_update_usrq()) {
        Chipset.SoftInt = TRUE;
        bInterrupt = TRUE;
    }
}

size_t hpemu48_legacy_drain_serial_bytes(
    HPEmu48LegacySerialByte *bytes,
    size_t capacity
) {
    if (bytes == NULL || capacity == 0) {
        return 0;
    }

    pthread_mutex_lock(&gSerialLock);
    const size_t count =
        capacity < gSerialByteCount ? capacity : gSerialByteCount;
    for (size_t index = 0; index < count; ++index) {
        bytes[index] = gSerialBytes[gSerialByteReadIndex];
        gSerialByteReadIndex =
            (gSerialByteReadIndex + 1) % HPEmu48LegacySerialQueueCapacity;
    }
    gSerialByteCount -= count;
    pthread_mutex_unlock(&gSerialLock);
    return count;
}

void hpemu48_legacy_copy_serial_transport_state(
    HPEmu48LegacySerialTransportState *state
) {
    if (state == NULL) {
        return;
    }

    memset(state, 0, sizeof(*state));
    pthread_mutex_lock(&gSerialLock);
    state->droppedByteCount = gDroppedSerialBytes;
    state->queuedByteCount = (uint32_t)gSerialByteCount;
    pthread_mutex_unlock(&gSerialLock);
    state->ioControl = Chipset.IORam[IOC];
    state->receiveStatus = Chipset.IORam[RCS];
    state->transmitStatus = Chipset.IORam[TCS];
    state->softwareInterrupt = (uint8_t)(Chipset.SoftInt != FALSE);
}
