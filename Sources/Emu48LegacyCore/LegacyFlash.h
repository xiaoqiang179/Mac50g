/*
 * This file is part of HP48Emu and is derived from Emu48's I28F160 module.
 * Copyright (C) 2000 Christoph Giesselink
 * Copyright (C) 2026 HP48Emu contributors
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#ifndef HP_EMU48_LEGACY_FLASH_H
#define HP_EMU48_LEGACY_FLASH_H

#include "Emu48LegacyCompat.h"

#include <stddef.h>

void hpemu48_legacy_flash_init(BYTE *rom, size_t nibbleCount);
void hpemu48_legacy_flash_unload(void);
BOOL hpemu48_legacy_flash_is_array_mode(void);
void hpemu48_legacy_flash_read(BYTE *destination, DWORD address, UINT count);
void hpemu48_legacy_flash_write(BYTE *source, DWORD address, UINT count);

#endif
