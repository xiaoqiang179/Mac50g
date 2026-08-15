/*
 * Internal host-boundary for the Apple/Saturnator OUTBYT network transmit
 * queue. The byte send path is derived from Emu48's SendByteUdp() call site in
 * APPLE.C (o80B65); the explicit resettable queue and C ABI are Mac50g host
 * adaptations mirroring LegacySerial.h.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#ifndef HP_EMU48_LEGACY_NET_H
#define HP_EMU48_LEGACY_NET_H

#include "Emu48LegacyCompat.h"

void hpemu48_legacy_net_reset(void);
void hpemu48_legacy_net_transmit(BYTE value);

#endif
