/*
 * Internal HP serial (UART) printer transport boundary.
 *
 * Register and transmit behavior is derived from Emu48 MOPS.C and SERIAL.C by
 * Christoph Gießelink. The explicit resettable queue and C ABI are Mac50g host
 * adaptations mirroring LegacyRedeye.h.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#ifndef HP_EMU48_LEGACY_SERIAL_H
#define HP_EMU48_LEGACY_SERIAL_H

#include "Emu48LegacyCompat.h"

void hpemu48_legacy_serial_reset(void);
void hpemu48_legacy_serial_transmit(void);
BOOL hpemu48_legacy_serial_update_usrq(void);

#endif
