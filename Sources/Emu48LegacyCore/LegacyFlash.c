/*
 * Intel 28F160 write-state-machine port for the HP49/50 flash window.
 *
 * Derived mechanically from Emu48 I28F160.C.
 * Copyright (C) 2000 Christoph Giesselink
 * Copyright (C) 2026 Mac50g contributors
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#include "LegacyFlash.h"

#include <string.h>

enum {
    FlashReadArray = 0xFF,
    FlashReadIdentifier = 0x90,
    FlashReadQuery = 0x98,
    FlashReadStatus = 0x70,
    FlashClearStatus = 0x50,
    FlashWriteBuffer = 0xE8,
    FlashProgram = 0x40,
    FlashProgramAlternate = 0x10,
    FlashBlockErase = 0x20,
    FlashSuspend = 0xB0,
    FlashResume = 0xD0,
    FlashConfigureStatusPin = 0xB8,
    FlashSetClearLock = 0x60,
    FlashFullChipErase = 0x30,
    FlashConfirm = 0xD0
};

enum {
    FlashStatusReady = 0x80,
    FlashStatusEraseSuspended = 0x40,
    FlashStatusEraseError = 0x20,
    FlashStatusProgramError = 0x10,
    FlashStatusVPPError = 0x08,
    FlashStatusProgramSuspended = 0x04,
    FlashStatusProtected = 0x02,
    FlashExtendedBufferAvailable = 0x80
};

typedef enum FlashWriteState {
    FlashWriteIdle,
    FlashWriteBufferCount,
    FlashWriteBufferData,
    FlashWriteBufferConfirm,
    FlashWriteProgramData,
    FlashWriteBlockEraseConfirm,
    FlashWriteChipEraseConfirm,
    FlashWriteStatusPinData,
    FlashWriteLockData
} FlashWriteState;

typedef enum FlashReadState {
    FlashReadData,
    FlashReadID,
    FlashReadCFI,
    FlashReadStatusRegister,
    FlashReadExtendedStatus
} FlashReadState;

typedef struct FlashState {
    BOOL romArray;
    DWORD lockConfiguration;
    FlashWriteState writeState;
    FlashReadState readState;
    BYTE status;
    BYTE extendedStatus;
    BYTE writeRemaining;
    BYTE writeSize;
    DWORD writeAddress;
    BYTE writeBuffer[32];
} FlashState;

static BYTE *gFlashROM;
static size_t gFlashNibbleCount;
static FlashState gFlash;

/* Intel CFI and identifier data copied from Emu48's I28F160 model. */
static const BYTE kQueryTable[64] = {
    0xB0, 0xD0, 0x00, 0x02, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x51, 0x52, 0x59, 0x01, 0x00, 0x31, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x30, 0x55, 0x30, 0x55, 0x03,
    0x06, 0x0A, 0x0F, 0x04, 0x04, 0x04, 0x04, 0x15,
    0x02, 0x00, 0x05, 0x00, 0x01, 0x1F, 0x00, 0x00,
    0x01, 0x50, 0x52, 0x49, 0x31, 0x30, 0x0F, 0x00,
    0x00, 0x00, 0x01, 0x03, 0x00, 0x50, 0x50, 0x00
};

static BYTE read_byte(DWORD byteAddress) {
    if (gFlashROM == NULL || gFlashNibbleCount == 0) {
        return 0xFF;
    }
    const size_t nibbleAddress = (size_t)byteAddress * 2;
    if (nibbleAddress >= gFlashNibbleCount - 1) {
        return 0xFF;
    }
    return (BYTE)(gFlashROM[nibbleAddress] |
        (gFlashROM[nibbleAddress + 1] << 4));
}

static void write_byte(DWORD byteAddress, BYTE value) {
    if (gFlashROM == NULL || gFlashNibbleCount == 0) {
        return;
    }
    const size_t nibbleAddress = (size_t)byteAddress * 2;
    if (nibbleAddress >= gFlashNibbleCount - 1) {
        return;
    }
    gFlashROM[nibbleAddress] &= value & 0x0F;
    gFlashROM[nibbleAddress + 1] &= value >> 4;
}

static void erase_nibbles(size_t address, size_t count) {
    if (gFlashROM == NULL || gFlashNibbleCount == 0) {
        return;
    }
    if (address >= gFlashNibbleCount) {
        return;
    }
    if (count > gFlashNibbleCount - address) {
        count = gFlashNibbleCount - address;
    }
    for (size_t index = 0; index < count; ++index) {
        gFlashROM[address + index] = 0x0F;
    }
}

static DWORD block_size_bytes(void) {
    return (DWORD)(((kQueryTable[0x30] << 8) | kQueryTable[0x2F]) * 256);
}

static BYTE read_state(DWORD byteAddress) {
    switch (gFlash.readState) {
    case FlashReadData:
        return read_byte(byteAddress);
    case FlashReadID: {
        DWORD address = byteAddress >> 1;
        if ((address & 0x03) != 0x02) {
            return kQueryTable[address & 0x03];
        }
        BYTE value = (BYTE)((gFlash.lockConfiguration >> (address >> 15)) & 1);
        if ((address & 0x1F) >= 4) {
            value |= 0x02;
        }
        return value;
    }
    case FlashReadCFI: {
        DWORD address = byteAddress >> 1;
        if ((address & 0x7F) == 0x02) {
            return (BYTE)((gFlash.lockConfiguration >> (address >> 15)) & 1);
        }
        address &= 0x7F;
        if (address >= 0x40 && address < 0x50) {
            return 0;
        }
        return kQueryTable[address & 0x3F];
    }
    case FlashReadStatusRegister:
        return gFlash.status;
    case FlashReadExtendedStatus:
        return gFlash.extendedStatus;
    }
    return 0xFF;
}

static void fail_sequence(void) {
    gFlash.writeRemaining = 0;
    gFlash.status |= FlashStatusEraseError | FlashStatusProgramError |
        FlashStatusReady;
    gFlash.writeState = FlashWriteIdle;
    gFlash.readState = FlashReadStatusRegister;
}

static void begin_buffer_write(DWORD byteAddress) {
    gFlash.extendedStatus = 0;
    if (gFlash.writeRemaining == 0) {
        gFlash.writeRemaining = 1;
        gFlash.writeAddress = byteAddress;
        gFlash.extendedStatus = FlashExtendedBufferAvailable;
        memset(gFlash.writeBuffer, 0xFF, sizeof(gFlash.writeBuffer));
        gFlash.writeState = FlashWriteBufferCount;
        gFlash.readState = FlashReadExtendedStatus;
    }
}

static void begin_program(void) {
    gFlash.status &= (BYTE)~FlashStatusReady;
    gFlash.writeState = FlashWriteProgramData;
    gFlash.readState = FlashReadStatusRegister;
}

static void begin_erase(FlashWriteState state) {
    gFlash.status &= (BYTE)~FlashStatusReady;
    gFlash.writeState = state;
    gFlash.readState = FlashReadStatusRegister;
}

static void write_idle(BYTE value, DWORD byteAddress) {
    const BOOL previousArrayMode = gFlash.romArray;
    gFlash.romArray = FALSE;
    switch (value) {
    case FlashReadArray:
        gFlash.romArray = TRUE;
        gFlash.writeState = FlashWriteIdle;
        gFlash.readState = FlashReadData;
        break;
    case FlashReadIdentifier:
        gFlash.readState = FlashReadID;
        break;
    case FlashReadQuery:
        gFlash.readState = FlashReadCFI;
        break;
    case FlashReadStatus:
        gFlash.readState = FlashReadStatusRegister;
        break;
    case FlashClearStatus:
        gFlash.status = 0;
        break;
    case FlashWriteBuffer:
        begin_buffer_write(byteAddress);
        break;
    case FlashProgram:
    case FlashProgramAlternate:
        begin_program();
        break;
    case FlashBlockErase:
        begin_erase(FlashWriteBlockEraseConfirm);
        break;
    case FlashSuspend:
        gFlash.status |= FlashStatusReady;
        gFlash.status &= (BYTE)~(FlashStatusEraseSuspended |
            FlashStatusProgramSuspended);
        gFlash.readState = FlashReadStatusRegister;
        break;
    case FlashResume:
        gFlash.status &= (BYTE)~(FlashStatusReady |
            FlashStatusEraseSuspended | FlashStatusProgramSuspended);
        gFlash.status |= FlashStatusReady;
        gFlash.readState = FlashReadStatusRegister;
        break;
    case FlashConfigureStatusPin:
        gFlash.romArray = previousArrayMode;
        gFlash.writeState = FlashWriteStatusPinData;
        break;
    case FlashSetClearLock:
        begin_erase(FlashWriteLockData);
        break;
    case FlashFullChipErase:
        begin_erase(FlashWriteChipEraseConfirm);
        break;
    default:
        gFlash.romArray = previousArrayMode;
        break;
    }
}

static void write_buffer_count(BYTE value, DWORD byteAddress) {
    if (value >= sizeof(gFlash.writeBuffer)) {
        fail_sequence();
        return;
    }
    gFlash.writeRemaining = (BYTE)(gFlash.writeRemaining + value);
    gFlash.writeSize = value;
    gFlash.writeAddress = byteAddress;
    gFlash.status &= (BYTE)~FlashStatusReady;
    gFlash.writeState = FlashWriteBufferData;
    gFlash.readState = FlashReadStatusRegister;
}

static void write_buffer_data(BYTE value, DWORD byteAddress) {
    if (gFlash.writeRemaining == gFlash.writeSize + 1) {
        const DWORD mask = ~(block_size_bytes() - 1);
        if ((gFlash.writeAddress & mask) != (byteAddress & mask)) {
            fail_sequence();
            return;
        }
        gFlash.writeAddress = byteAddress;
        gFlash.writeBuffer[0] = value;
    } else if (byteAddress >= gFlash.writeAddress &&
               byteAddress <= gFlash.writeAddress + gFlash.writeSize) {
        gFlash.writeBuffer[byteAddress - gFlash.writeAddress] = value;
    } else {
        fail_sequence();
        return;
    }
    if (--gFlash.writeRemaining == 0) {
        gFlash.writeState = FlashWriteBufferConfirm;
    }
}

static void confirm_buffer(BYTE value) {
    if (value == FlashConfirm) {
        for (BYTE index = 0; index <= gFlash.writeSize; ++index) {
            write_byte(gFlash.writeAddress + index, gFlash.writeBuffer[index]);
        }
    } else {
        gFlash.status |= FlashStatusEraseError | FlashStatusProgramError;
    }
    gFlash.writeRemaining = 0;
    gFlash.status |= FlashStatusReady;
    gFlash.writeState = FlashWriteIdle;
    gFlash.readState = FlashReadStatusRegister;
}

static void program_byte(BYTE value, DWORD byteAddress) {
    write_byte(byteAddress, value);
    gFlash.status |= FlashStatusReady;
    gFlash.writeState = FlashWriteIdle;
    gFlash.readState = FlashReadStatusRegister;
}

static void confirm_block_erase(BYTE value, DWORD byteAddress) {
    if (value == FlashConfirm) {
        if ((gFlash.lockConfiguration & (1U << (byteAddress >> 16))) != 0) {
            gFlash.status |= FlashStatusEraseError | FlashStatusProtected;
        } else {
            const DWORD blockSize = block_size_bytes();
            const DWORD blockAddress = byteAddress & ~(blockSize - 1);
            erase_nibbles((size_t)blockAddress * 2, (size_t)blockSize * 2);
        }
    } else {
        gFlash.status |= FlashStatusEraseError | FlashStatusProgramError;
    }
    gFlash.status |= FlashStatusReady;
    gFlash.writeState = FlashWriteIdle;
    gFlash.readState = FlashReadStatusRegister;
}

static void confirm_chip_erase(BYTE value) {
    if (value == FlashConfirm) {
        const DWORD blockSize = block_size_bytes();
        const UINT blockCount =
            ((UINT)kQueryTable[0x2E] << 8) | kQueryTable[0x2D];
        for (UINT block = 0; block <= blockCount; ++block) {
            if ((gFlash.lockConfiguration & (1U << block)) == 0) {
                erase_nibbles((size_t)block * blockSize * 2,
                    (size_t)blockSize * 2);
            }
        }
    } else {
        gFlash.status |= FlashStatusEraseError | FlashStatusProgramError;
    }
    gFlash.status |= FlashStatusReady;
    gFlash.writeState = FlashWriteIdle;
    gFlash.readState = FlashReadStatusRegister;
}

static void write_lock(BYTE value, DWORD byteAddress) {
    /* Emu48 models WP# low, so lock changes are rejected with protect status. */
    (void)byteAddress;
    if (value == 0x01) {
        gFlash.status |= FlashStatusProgramError | FlashStatusProtected;
    } else if (value == FlashConfirm) {
        gFlash.status |= FlashStatusEraseError | FlashStatusProtected;
    } else {
        gFlash.status |= FlashStatusEraseError | FlashStatusProgramError;
    }
    gFlash.status |= FlashStatusReady;
    gFlash.writeState = FlashWriteIdle;
    gFlash.readState = FlashReadStatusRegister;
}

static void write_state(BYTE value, DWORD byteAddress) {
    switch (gFlash.writeState) {
    case FlashWriteIdle:
        write_idle(value, byteAddress);
        break;
    case FlashWriteBufferCount:
        write_buffer_count(value, byteAddress);
        break;
    case FlashWriteBufferData:
        write_buffer_data(value, byteAddress);
        break;
    case FlashWriteBufferConfirm:
        confirm_buffer(value);
        break;
    case FlashWriteProgramData:
        program_byte(value, byteAddress);
        break;
    case FlashWriteBlockEraseConfirm:
        confirm_block_erase(value, byteAddress);
        break;
    case FlashWriteChipEraseConfirm:
        confirm_chip_erase(value);
        break;
    case FlashWriteStatusPinData:
        gFlash.writeState = FlashWriteIdle;
        break;
    case FlashWriteLockData:
        write_lock(value, byteAddress);
        break;
    }
}

void hpemu48_legacy_flash_init(BYTE *rom, size_t nibbleCount) {
    gFlashROM = rom;
    gFlashNibbleCount = nibbleCount;
    memset(&gFlash, 0, sizeof(gFlash));
    gFlash.lockConfiguration = 1;
    gFlash.writeState = FlashWriteIdle;
    gFlash.readState = FlashReadData;
    gFlash.romArray = TRUE;
}

void hpemu48_legacy_flash_unload(void) {
    gFlashROM = NULL;
    gFlashNibbleCount = 0;
    memset(&gFlash, 0, sizeof(gFlash));
}

BOOL hpemu48_legacy_flash_is_array_mode(void) {
    return gFlash.romArray;
}

void hpemu48_legacy_flash_read(BYTE *destination, DWORD address, UINT count) {
    while (count != 0) {
        const BYTE value = read_state(address >> 1);
        if ((address & 1) == 0) {
            *destination++ = value & 0x0F;
            ++address;
            --count;
        }
        if (count != 0 && (address & 1) != 0) {
            *destination++ = value >> 4;
            ++address;
            --count;
        }
    }
}

void hpemu48_legacy_flash_write(BYTE *source, DWORD address, UINT count) {
    while (count != 0) {
        const DWORD byteAddress = address >> 1;
        BYTE value;
        if (count > 1 && (address & 1) == 0) {
            value = *source++;
            value |= (BYTE)(*source++ << 4);
            address += 2;
            count -= 2;
        } else {
            value = read_state(byteAddress);
            if ((address & 1) != 0) {
                value = (BYTE)((value & 0x0F) | (*source << 4));
            } else {
                value = (BYTE)((value & 0xF0) | *source);
            }
            ++source;
            ++address;
            --count;
        }
        write_state(value, byteAddress);
    }
}

DWORD hpemu48_legacy_flash_linear_address(DWORD address) {
    DWORD linear = (Chipset.Bank_FF >> 1) & 0x3F;
    linear = ((address & 0x40000) != 0 ? (linear & 0x0F) : (linear >> 4)) << 18;
    linear |= address & 0x3FFFF;
    return linear;
}

size_t hpemu48_legacy_flash_nibble_count(void) {
    return gFlashNibbleCount;
}

void hpemu48_legacy_flash_write_array_nibbles(
    DWORD linearAddress,
    const BYTE *source,
    UINT count
) {
    if (gFlashROM == NULL || gFlashNibbleCount == 0 || source == NULL) {
        return;
    }
    for (UINT index = 0;
         index < count && linearAddress < gFlashNibbleCount;
         ++index) {
        gFlashROM[linearAddress++] = source[index];
    }
}

void hpemu48_legacy_flash_copy_wsm_state(HPEmu48LegacyFlashWSMState *state) {
    if (state == NULL) {
        return;
    }
    memset(state, 0, sizeof(*state));
    state->romArray = gFlash.romArray;
    state->lockConfiguration = gFlash.lockConfiguration;
    state->writeState = (DWORD)gFlash.writeState;
    state->readState = (DWORD)gFlash.readState;
    state->status = gFlash.status;
    state->extendedStatus = gFlash.extendedStatus;
    state->writeRemaining = gFlash.writeRemaining;
    state->writeSize = gFlash.writeSize;
    state->writeAddress = gFlash.writeAddress;
    memcpy(state->writeBuffer, gFlash.writeBuffer, sizeof(gFlash.writeBuffer));
}

void hpemu48_legacy_flash_restore_wsm_state(
    const HPEmu48LegacyFlashWSMState *state
) {
    if (state == NULL) {
        return;
    }
    gFlash.romArray = state->romArray != FALSE;
    gFlash.lockConfiguration = state->lockConfiguration;
    gFlash.writeState = (FlashWriteState)state->writeState;
    gFlash.readState = (FlashReadState)state->readState;
    gFlash.status = state->status;
    gFlash.extendedStatus = state->extendedStatus;
    gFlash.writeRemaining = state->writeRemaining;
    gFlash.writeSize = state->writeSize;
    gFlash.writeAddress = state->writeAddress;
    memcpy(gFlash.writeBuffer, state->writeBuffer, sizeof(gFlash.writeBuffer));
}
