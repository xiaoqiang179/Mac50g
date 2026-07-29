/*
 * Internal HP Redeye printer transport boundary.
 *
 * Decoder behavior is derived from Emu48 REDEYE.C by Christoph Gießelink.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#ifndef HP_EMU48_LEGACY_REDEYE_H
#define HP_EMU48_LEGACY_REDEYE_H

#include "Emu48LegacyCompat.h"

void hpemu48_legacy_redeye_reset(void);
void hpemu48_legacy_redeye_write(BYTE halfBit);

#endif
