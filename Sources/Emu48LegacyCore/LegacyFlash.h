/*
 * This file is part of Mac50g and is derived from Emu48's I28F160 module.
 * Copyright (C) 2000 Christoph Giesselink
 * Copyright (C) 2026 Mac50g contributors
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

/* Linear (nibble) flash address decode, ported from Emu48 FlashROMAddr(). */
DWORD hpemu48_legacy_flash_linear_address(DWORD address);
size_t hpemu48_legacy_flash_nibble_count(void);

/* Direct array write that bypasses the write state machine, matching Emu48's
 * o80B24 (write bytes into flash) which writes pbyRom[dwAddr] directly. */
void hpemu48_legacy_flash_write_array_nibbles(
    DWORD linearAddress,
    const BYTE *source,
    UINT count
);

/* Persistent transient state of the Intel 28F160 write state machine, exposed
 * so the storage snapshot can round-trip it instead of losing erase/program/
 * suspend progress across restarts. */
typedef struct HPEmu48LegacyFlashWSMState {
    BOOL romArray;
    DWORD lockConfiguration;
    DWORD writeState;
    DWORD readState;
    BYTE status;
    BYTE extendedStatus;
    BYTE writeRemaining;
    BYTE writeSize;
    DWORD writeAddress;
    BYTE writeBuffer[32];
} HPEmu48LegacyFlashWSMState;

void hpemu48_legacy_flash_copy_wsm_state(HPEmu48LegacyFlashWSMState *state);
void hpemu48_legacy_flash_restore_wsm_state(
    const HPEmu48LegacyFlashWSMState *state
);

#endif
