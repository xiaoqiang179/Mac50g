/*
 * Apple/Saturnator OUTBYT network transmit queue.
 *
 * Emu48 routes the OUTBYT byte through SendByteUdp(); Mac50g has no UDP
 * transport yet, so the byte lands in a bounded, resettable queue that the host
 * drains. Dropped bytes and queue depth are exposed for diagnostics, mirroring
 * LegacySerial.c.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#include "LegacyNet.h"

#include "Emu48LegacyCore.h"

#include <pthread.h>

enum {
    HPEmu48LegacyNetQueueCapacity = 256
};

static HPEmu48LegacyNetByte gNetBytes[HPEmu48LegacyNetQueueCapacity];
static size_t gNetByteReadIndex;
static size_t gNetByteCount;
static uint64_t gDroppedNetBytes;
static pthread_mutex_t gNetLock = PTHREAD_MUTEX_INITIALIZER;

void hpemu48_legacy_net_transmit(BYTE value) {
    pthread_mutex_lock(&gNetLock);
    if (gNetByteCount == HPEmu48LegacyNetQueueCapacity) {
        gNetByteReadIndex =
            (gNetByteReadIndex + 1) % HPEmu48LegacyNetQueueCapacity;
        --gNetByteCount;
        ++gDroppedNetBytes;
    }

    const size_t writeIndex =
        (gNetByteReadIndex + gNetByteCount) % HPEmu48LegacyNetQueueCapacity;
    gNetBytes[writeIndex] = (HPEmu48LegacyNetByte) {
        .cycles = Chipset.cycles,
        .value = value
    };
    ++gNetByteCount;
    pthread_mutex_unlock(&gNetLock);
}

void hpemu48_legacy_net_reset(void) {
    pthread_mutex_lock(&gNetLock);
    gNetByteReadIndex = 0;
    gNetByteCount = 0;
    gDroppedNetBytes = 0;
    pthread_mutex_unlock(&gNetLock);
}

size_t hpemu48_legacy_drain_net_bytes(
    HPEmu48LegacyNetByte *bytes,
    size_t capacity
) {
    if (bytes == NULL || capacity == 0) {
        return 0;
    }

    pthread_mutex_lock(&gNetLock);
    const size_t count = capacity < gNetByteCount ? capacity : gNetByteCount;
    for (size_t index = 0; index < count; ++index) {
        bytes[index] = gNetBytes[gNetByteReadIndex];
        gNetByteReadIndex =
            (gNetByteReadIndex + 1) % HPEmu48LegacyNetQueueCapacity;
    }
    gNetByteCount -= count;
    pthread_mutex_unlock(&gNetLock);
    return count;
}

void hpemu48_legacy_copy_net_transport_state(
    HPEmu48LegacyNetTransportState *state
) {
    if (state == NULL) {
        return;
    }

    memset(state, 0, sizeof(*state));
    pthread_mutex_lock(&gNetLock);
    state->droppedByteCount = gDroppedNetBytes;
    state->queuedByteCount = (uint32_t)gNetByteCount;
    pthread_mutex_unlock(&gNetLock);
}
