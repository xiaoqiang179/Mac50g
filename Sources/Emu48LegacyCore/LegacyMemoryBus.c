/*
 * HP49/50 memory, configuration, I/O, ROM-bank, and LCD behavior adapted from
 * Emu48 MOPS.C, FILES.C, and DISPLAY.C. Snapshot and public ABI code is Mac50g.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#include "Emu48LegacyCompat.h"
#include "Emu48LegacyCore.h"
#include "LegacyFlash.h"
#include "LegacyNet.h"
#include "LegacyRedeye.h"
#include "LegacySDCard.h"
#include "LegacySerial.h"
#include "Legacy/IO.h"
#include "Legacy/Opcodes.h"
#include "Legacy/Ops.h"

enum {
    HPEmu48AddressMask = 0xFFFFF,
    HPEmu48ROMViewSelectBit = 0x40000,
    HPEmu48ROMBankNibbleCount = 0x40000,
    HPEmu48Port0NibbleCount = 256 * 2 * 1024,
    HPEmu48Port1NibbleCount = 128 * 2 * 1024,
    HPEmu48Port2NibbleCount = 128 * 2 * 1024,
    HPEmu48StorageSnapshotHeaderSize = 48,
    HPEmu48StorageSnapshotVersion = 2
};

static const BYTE gStorageSnapshotMagic[8] = {
    'H', 'P', '4', '8', 'S', 'T', 'G', '1'
};

static BYTE *gROM;
static size_t gROMNibbleCount;
static BYTE *gPort0;
static BYTE *gPort1;
static BYTE *gPort2;
static uint64_t gROMIdentity;

extern void EvalOpcode(LPBYTE instructionWindow);
extern void hpemu48_legacy_timers_advance(void);
extern void hpemu48_legacy_timers_resume_from_snapshot(void);
extern void ReadIO(BYTE *destination, DWORD offset, DWORD count, BOOL update);
extern void WriteIO(BYTE *source, DWORD offset, DWORD count);

static BYTE hpemu48_open_bus(DWORD address);

static uint64_t hpemu48_hash_bytes(const BYTE *bytes, size_t count) {
    uint64_t hash = UINT64_C(14695981039346656037);
    for (size_t index = 0; index < count; ++index) {
        hash = (hash ^ bytes[index]) * UINT64_C(1099511628211);
    }
    return hash;
}

static void hpemu48_write_u32_le(BYTE *destination, uint32_t value) {
    for (size_t index = 0; index < 4; ++index) {
        destination[index] = (BYTE)(value >> (index * 8));
    }
}

static void hpemu48_write_u64_le(BYTE *destination, uint64_t value) {
    for (size_t index = 0; index < 8; ++index) {
        destination[index] = (BYTE)(value >> (index * 8));
    }
}

static uint32_t hpemu48_read_u32_le(const BYTE *source) {
    uint32_t value = 0;
    for (size_t index = 0; index < 4; ++index) {
        value |= (uint32_t)source[index] << (index * 8);
    }
    return value;
}

static uint64_t hpemu48_read_u64_le(const BYTE *source) {
    uint64_t value = 0;
    for (size_t index = 0; index < 8; ++index) {
        value |= (uint64_t)source[index] << (index * 8);
    }
    return value;
}

static void hpemu48_pack_nibbles(
    BYTE *destination,
    const BYTE *nibbles,
    size_t nibbleCount
) {
    for (size_t index = 0; index < nibbleCount; index += 2) {
        destination[index / 2] =
            (BYTE)(nibbles[index] | (nibbles[index + 1] << 4));
    }
}

static void hpemu48_unpack_nibbles(
    BYTE *destination,
    const BYTE *packedBytes,
    size_t byteCount
) {
    for (size_t index = 0; index < byteCount; ++index) {
        destination[index * 2] = packedBytes[index] & 0x0F;
        destination[index * 2 + 1] = packedBytes[index] >> 4;
    }
}

static BOOL hpemu48_nibbles_are_valid(const BYTE *nibbles, size_t count) {
    if (nibbles == NULL) {
        return FALSE;
    }
    for (size_t index = 0; index < count; ++index) {
        if (nibbles[index] > 0x0F) {
            return FALSE;
        }
    }
    return TRUE;
}

static BOOL hpemu48_chipset_is_valid(const CHIPSET *chipset) {
    return chipset != NULL && chipset->type == 'Q' &&
        chipset->Port0Size == 256 && chipset->Port1Size == 128 &&
        chipset->Port2Size == 128 &&
        chipset->pc <= HPEmu48AddressMask &&
        chipset->d0 <= HPEmu48AddressMask &&
        chipset->d1 <= HPEmu48AddressMask &&
        chipset->rstkp < ARRAYSIZEOF(chipset->rstk) &&
        chipset->P <= 0x0F && chipset->t1 <= 0x0F &&
        hpemu48_nibbles_are_valid(chipset->A, sizeof(chipset->A)) &&
        hpemu48_nibbles_are_valid(chipset->B, sizeof(chipset->B)) &&
        hpemu48_nibbles_are_valid(chipset->C, sizeof(chipset->C)) &&
        hpemu48_nibbles_are_valid(chipset->D, sizeof(chipset->D)) &&
        hpemu48_nibbles_are_valid(chipset->R0, sizeof(chipset->R0)) &&
        hpemu48_nibbles_are_valid(chipset->R1, sizeof(chipset->R1)) &&
        hpemu48_nibbles_are_valid(chipset->R2, sizeof(chipset->R2)) &&
        hpemu48_nibbles_are_valid(chipset->R3, sizeof(chipset->R3)) &&
        hpemu48_nibbles_are_valid(chipset->R4, sizeof(chipset->R4)) &&
        hpemu48_nibbles_are_valid(chipset->ST, sizeof(chipset->ST)) &&
        hpemu48_nibbles_are_valid(chipset->IORam, sizeof(chipset->IORam)) &&
        hpemu48_nibbles_are_valid(
            chipset->d0memory,
            sizeof(chipset->d0memory)
        );
}

BOOL hpemu48_legacy_service_pending_interrupt(void) {
    if (!Chipset.SoftInt) {
        return FALSE;
    }
    Chipset.SoftInt = FALSE;
    if (!Chipset.inte) {
        return FALSE;
    }
    Chipset.inte = FALSE;
    rstkpush(Chipset.pc);
    Chipset.pc = 0xF;
    return TRUE;
}

static BYTE hpemu48_read_rom(DWORD address) {
    if (gROM == NULL || gROMNibbleCount == 0) {
        return hpemu48_open_bus(address);
    }
    const DWORD latch = (Chipset.Bank_FF >> 1) & 0x3F;
    const size_t bank = (address & HPEmu48ROMViewSelectBit) != 0
        ? (size_t)(latch & 0x0F)
        : (size_t)(latch >> 4);
    const size_t offset = address & (HPEmu48ROMBankNibbleCount - 1);
    const size_t index =
        (bank * HPEmu48ROMBankNibbleCount + offset) % gROMNibbleCount;
    return gROM[index];
}

static DWORD hpemu48_flash_address(DWORD address) {
    const DWORD latch = (Chipset.Bank_FF >> 1) & 0x3F;
    const DWORD bank = (address & HPEmu48ROMViewSelectBit) != 0
        ? latch & 0x0F
        : latch >> 4;
    return bank * HPEmu48ROMBankNibbleCount +
        (address & (HPEmu48ROMBankNibbleCount - 1));
}

static size_t hpemu48_port0_index(DWORD address) {
    return address & (HPEmu48Port0NibbleCount - 1);
}

static size_t hpemu48_port1_index(DWORD address) {
    return address & (HPEmu48Port1NibbleCount - 1);
}

static size_t hpemu48_port2_index(DWORD address) {
    return address & (HPEmu48Port2NibbleCount - 1);
}

static BYTE hpemu48_open_bus(DWORD address) {
    return (address & 1) != 0 ? 0x0E : 0x0D;
}

static BOOL hpemu48_flash_window_enabled(void) {
    return Chipset.type == 'Q' && (Chipset.IORam[LCR] & LED) != 0;
}

static size_t hpemu48_d0_index(DWORD address) {
    const BYTE page = (BYTE)(address >> 12);
    const BYTE basePage = (BYTE)Chipset.d0address;
    const BYTE relativePage = (BYTE)(page - basePage);
    return (size_t)relativePage * 0x1000 + (address & 0x0FFF);
}

void hpemu48_legacy_restore_loaded_storage_metadata(void) {
    if (gROM == NULL) {
        return;
    }
    Chipset.Port0Size = 256;
    Chipset.Port1Size = 128;
    Chipset.Port2Size = 128;
    Chipset.cards_status = 0x0F;
}

HPEmu48LegacyStatus hpemu48_legacy_load_packed_rom(
    const uint8_t *bytes,
    size_t byteCount
) {
    if (bytes == NULL || byteCount == 0 ||
        (byteCount & (byteCount - 1)) != 0 ||
        byteCount > SIZE_MAX / 2) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    BYTE *expanded = malloc(byteCount * 2);
    if (expanded == NULL) {
        return HPEmu48LegacyStatusOutOfMemory;
    }
    BYTE *port0 = calloc(HPEmu48Port0NibbleCount, sizeof(BYTE));
    if (port0 == NULL) {
        free(expanded);
        return HPEmu48LegacyStatusOutOfMemory;
    }
    BYTE *port1 = calloc(HPEmu48Port1NibbleCount, sizeof(BYTE));
    if (port1 == NULL) {
        free(port0);
        free(expanded);
        return HPEmu48LegacyStatusOutOfMemory;
    }
    BYTE *port2 = calloc(HPEmu48Port2NibbleCount, sizeof(BYTE));
    if (port2 == NULL) {
        free(port1);
        free(port0);
        free(expanded);
        return HPEmu48LegacyStatusOutOfMemory;
    }

    for (size_t index = 0; index < byteCount; ++index) {
        expanded[index * 2] = bytes[index] & 0x0F;
        expanded[index * 2 + 1] = bytes[index] >> 4;
    }

    free(gROM);
    free(gPort0);
    free(gPort1);
    free(gPort2);
    gROM = expanded;
    gROMNibbleCount = byteCount * 2;
    gPort0 = port0;
    gPort1 = port1;
    gPort2 = port2;
    gROMIdentity = hpemu48_hash_bytes(bytes, byteCount);
    hpemu48_legacy_flash_init(gROM, gROMNibbleCount);
    hpemu48_legacy_probe_reset();
    hpemu48_legacy_restore_loaded_storage_metadata();
    hpemu48_sd_init();
    return HPEmu48LegacyStatusOK;
}

void hpemu48_legacy_unload_rom(void) {
    hpemu48_sd_deinit();
    hpemu48_legacy_flash_unload();
    free(gROM);
    free(gPort0);
    free(gPort1);
    free(gPort2);
    gROM = NULL;
    gPort0 = NULL;
    gPort1 = NULL;
    gPort2 = NULL;
    gROMNibbleCount = 0;
    gROMIdentity = 0;
    hpemu48_legacy_probe_reset();
}

size_t hpemu48_legacy_storage_snapshot_size(void) {
    if (gROM == NULL || gPort0 == NULL || gPort1 == NULL || gPort2 == NULL ||
        gROMNibbleCount == 0 || (gROMNibbleCount & 1) != 0) {
        return 0;
    }
    return HPEmu48StorageSnapshotHeaderSize + sizeof(CHIPSET) +
        gROMNibbleCount / 2 +
        HPEmu48Port0NibbleCount / 2 + HPEmu48Port1NibbleCount / 2 +
        HPEmu48Port2NibbleCount / 2;
}

HPEmu48LegacyStatus hpemu48_legacy_copy_storage_snapshot(
    uint8_t *destination,
    size_t capacity,
    size_t *written
) {
    if (gROM == NULL || gROMNibbleCount == 0) {
        return HPEmu48LegacyStatusROMNotLoaded;
    }
    if (destination == NULL || written == NULL) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    hpemu48_legacy_timers_advance();
    const size_t required = hpemu48_legacy_storage_snapshot_size();
    if (required == 0 ||
        !hpemu48_chipset_is_valid(&Chipset) ||
        !hpemu48_nibbles_are_valid(gROM, gROMNibbleCount) ||
        !hpemu48_nibbles_are_valid(gPort0, HPEmu48Port0NibbleCount) ||
        !hpemu48_nibbles_are_valid(gPort1, HPEmu48Port1NibbleCount) ||
        !hpemu48_nibbles_are_valid(gPort2, HPEmu48Port2NibbleCount)) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    *written = required;
    if (capacity < required) {
        return HPEmu48LegacyStatusBufferTooSmall;
    }

    const uint32_t flashByteCount = (uint32_t)(gROMNibbleCount / 2);
    const uint32_t port0ByteCount = HPEmu48Port0NibbleCount / 2;
    const uint32_t port1ByteCount = HPEmu48Port1NibbleCount / 2;
    const uint32_t port2ByteCount = HPEmu48Port2NibbleCount / 2;
    memcpy(destination, gStorageSnapshotMagic, sizeof(gStorageSnapshotMagic));
    hpemu48_write_u32_le(destination + 8, HPEmu48StorageSnapshotVersion);
    hpemu48_write_u32_le(destination + 12, (uint32_t)'Q');
    hpemu48_write_u64_le(destination + 16, gROMIdentity);
    hpemu48_write_u32_le(destination + 24, flashByteCount);
    hpemu48_write_u32_le(destination + 28, port0ByteCount);
    hpemu48_write_u32_le(destination + 32, port1ByteCount);
    hpemu48_write_u32_le(destination + 36, port2ByteCount);
    hpemu48_write_u32_le(destination + 40, (uint32_t)sizeof(CHIPSET));
    hpemu48_write_u32_le(destination + 44, HPEmu48StorageSnapshotHeaderSize);

    BYTE *cursor = destination + HPEmu48StorageSnapshotHeaderSize;
    memcpy(cursor, &Chipset, sizeof(CHIPSET));
    cursor += sizeof(CHIPSET);
    hpemu48_pack_nibbles(cursor, gROM, gROMNibbleCount);
    cursor += flashByteCount;
    hpemu48_pack_nibbles(cursor, gPort0, HPEmu48Port0NibbleCount);
    cursor += port0ByteCount;
    hpemu48_pack_nibbles(cursor, gPort1, HPEmu48Port1NibbleCount);
    cursor += port1ByteCount;
    hpemu48_pack_nibbles(cursor, gPort2, HPEmu48Port2NibbleCount);
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_restore_storage_snapshot(
    const uint8_t *source,
    size_t count
) {
    if (gROM == NULL || gROMNibbleCount == 0) {
        return HPEmu48LegacyStatusROMNotLoaded;
    }
    if (source == NULL || count < HPEmu48StorageSnapshotHeaderSize ||
        hpemu48_legacy_storage_snapshot_size() == 0) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    const uint32_t expectedFlashBytes = (uint32_t)(gROMNibbleCount / 2);
    const uint32_t expectedPort0Bytes = HPEmu48Port0NibbleCount / 2;
    const uint32_t expectedPort1Bytes = HPEmu48Port1NibbleCount / 2;
    const uint32_t expectedPort2Bytes = HPEmu48Port2NibbleCount / 2;
    if (memcmp(source, gStorageSnapshotMagic, sizeof(gStorageSnapshotMagic)) != 0 ||
        hpemu48_read_u32_le(source + 8) != HPEmu48StorageSnapshotVersion ||
        hpemu48_read_u32_le(source + 12) != (uint32_t)'Q' ||
        hpemu48_read_u64_le(source + 16) != gROMIdentity ||
        hpemu48_read_u32_le(source + 24) != expectedFlashBytes ||
        hpemu48_read_u32_le(source + 28) != expectedPort0Bytes ||
        hpemu48_read_u32_le(source + 32) != expectedPort1Bytes ||
        hpemu48_read_u32_le(source + 36) != expectedPort2Bytes ||
        hpemu48_read_u32_le(source + 40) != sizeof(CHIPSET) ||
        hpemu48_read_u32_le(source + 44) !=
            HPEmu48StorageSnapshotHeaderSize ||
        count != hpemu48_legacy_storage_snapshot_size()) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    CHIPSET restoredChipset;
    memcpy(
        &restoredChipset,
        source + HPEmu48StorageSnapshotHeaderSize,
        sizeof(restoredChipset)
    );
    if (!hpemu48_chipset_is_valid(&restoredChipset)) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    BYTE *restoredROM = malloc(gROMNibbleCount);
    BYTE *restoredPort0 = malloc(HPEmu48Port0NibbleCount);
    BYTE *restoredPort1 = malloc(HPEmu48Port1NibbleCount);
    BYTE *restoredPort2 = malloc(HPEmu48Port2NibbleCount);
    if (restoredROM == NULL || restoredPort0 == NULL || restoredPort1 == NULL ||
        restoredPort2 == NULL) {
        free(restoredROM);
        free(restoredPort0);
        free(restoredPort1);
        free(restoredPort2);
        return HPEmu48LegacyStatusOutOfMemory;
    }

    const BYTE *cursor = source + HPEmu48StorageSnapshotHeaderSize +
        sizeof(CHIPSET);
    hpemu48_unpack_nibbles(restoredROM, cursor, expectedFlashBytes);
    cursor += expectedFlashBytes;
    hpemu48_unpack_nibbles(restoredPort0, cursor, expectedPort0Bytes);
    cursor += expectedPort0Bytes;
    hpemu48_unpack_nibbles(restoredPort1, cursor, expectedPort1Bytes);
    cursor += expectedPort1Bytes;
    hpemu48_unpack_nibbles(restoredPort2, cursor, expectedPort2Bytes);

    free(gROM);
    free(gPort0);
    free(gPort1);
    free(gPort2);
    gROM = restoredROM;
    gPort0 = restoredPort0;
    gPort1 = restoredPort1;
    gPort2 = restoredPort2;
    Chipset = restoredChipset;
    hpemu48_legacy_redeye_reset();
    hpemu48_legacy_serial_reset();
    hpemu48_legacy_net_reset();
    hpemu48_legacy_flash_init(gROM, gROMNibbleCount);
    bInterrupt = Chipset.SoftInt;
    hpemu48_legacy_timers_resume_from_snapshot();
    RomSwitch(Chipset.Bank_FF);
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_step(HPEmu48LegacyStepResult *result) {
    if (result == NULL) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    memset(result, 0, sizeof(*result));
    if (gROM == NULL) {
        return HPEmu48LegacyStatusROMNotLoaded;
    }

    if (Chipset.Shutdn) {
        result->programCounter = Chipset.pc & HPEmu48AddressMask;
        result->nextProgramCounter = result->programCounter;
        result->shutdown = 1;
        return HPEmu48LegacyStatusOK;
    }

    BYTE instructionWindow[21];
    const DWORD programCounter = Chipset.pc & HPEmu48AddressMask;
    const uint64_t cyclesBefore = Chipset.cycles;
    Npeek(instructionWindow, programCounter, ARRAYSIZEOF(instructionWindow));
    F_s[0] = Chipset.P;
    F_l[1] = Chipset.P + 1;
    EvalOpcode(instructionWindow);
    hpemu48_legacy_timers_advance();

    (void)hpemu48_legacy_service_pending_interrupt();

    result->cycleDelta = Chipset.cycles - cyclesBefore;
    result->programCounter = programCounter;
    result->nextProgramCounter = Chipset.pc & HPEmu48AddressMask;
    result->opcodePrefix = instructionWindow[0];
    result->shutdown = (uint8_t)(Chipset.Shutdn != FALSE);
    return HPEmu48LegacyStatusOK;
}

enum MMUMAP MapData(DWORD address) {
    const BYTE page = (BYTE)(address >> 12);
    if (Chipset.IOCfig && ((address & 0xFFFC0) == Chipset.IOBase)) {
        return M_IO;
    }
    if (Chipset.d0address != 0) {
        const BYTE basePage = (BYTE)Chipset.d0address;
        if (page == basePage || page == (BYTE)(basePage + 1)) {
            return M_D0;
        }
    }
    if (Chipset.P0Cfig &&
        (((page ^ Chipset.P0Base) & (BYTE)~Chipset.P0Size) == 0)) {
        return M_RAM;
    }
    if (Chipset.P1Cfig &&
        (((page ^ Chipset.P1Base) & (BYTE)~Chipset.P1Size) == 0)) {
        return M_P1;
    }
    if (Chipset.BSCfig &&
        (((page ^ Chipset.BSBase) & (BYTE)~Chipset.BSSize) == 0)) {
        return M_BS;
    }
    if (Chipset.P2Cfig &&
        (((page ^ Chipset.P2Base) & (BYTE)~Chipset.P2Size) == 0)) {
        return M_P2;
    }
    return M_ROM;
}

void Npeek(BYTE *destination, DWORD address, UINT count) {
    for (UINT index = 0; index < count; ++index) {
        const DWORD current = (address + index) & HPEmu48AddressMask;
        switch (MapData(current)) {
        case M_IO:
            ReadIO(&destination[index], current & 0x3F, 1, FALSE);
            break;
        case M_D0:
            destination[index] = Chipset.d0memory[hpemu48_d0_index(current)];
            break;
        case M_RAM:
            destination[index] = gPort0 != NULL
                ? gPort0[hpemu48_port0_index(current)]
                : hpemu48_open_bus(current);
            break;
        case M_P1:
            destination[index] = gPort1 != NULL &&
                    (Chipset.cards_status & P2C) != 0
                ? gPort1[hpemu48_port1_index(current)]
                : hpemu48_open_bus(current);
            break;
        case M_P2:
            if (hpemu48_flash_window_enabled()) {
                hpemu48_legacy_flash_read(
                    &destination[index], hpemu48_flash_address(current), 1
                );
            } else {
                destination[index] = gPort2 != NULL
                    ? gPort2[hpemu48_port2_index(current)]
                    : hpemu48_open_bus(current);
            }
            break;
        case M_BS:
            destination[index] = hpemu48_open_bus(current);
            break;
        default:
            destination[index] = hpemu48_legacy_flash_is_array_mode()
                ? hpemu48_read_rom(current)
                : hpemu48_open_bus(current);
            break;
        }
    }
}

void Nread(BYTE *destination, DWORD address, UINT count) {
    UINT index = 0;
    while (index < count) {
        const DWORD current = (address + index) & HPEmu48AddressMask;
        const enum MMUMAP mapping = MapData(current);
        if (mapping == M_BS) {
            const DWORD pageOffset = current & 0x0FFF;
            UINT busCount = count - index;
            const UINT availableNibbles = (UINT)(0x1000 - pageOffset);
            if (busCount > availableNibbles) {
                busCount = availableNibbles;
            }
            RomSwitch(pageOffset + busCount);
            for (UINT busIndex = 0; busIndex < busCount; ++busIndex) {
                const BYTE nibble = hpemu48_open_bus(current + busIndex);
                destination[index + busIndex] = nibble;
                Chipset.crc =
                    (Chipset.crc >> 4) ^
                    (((Chipset.crc ^ nibble) & 0xF) * 0x1081);
            }
            index += busCount;
            continue;
        }
        if (mapping == M_IO) {
            const DWORD offset = current & 0x3F;
            ReadIO(&destination[index], offset, 1, TRUE);
            if (offset != 0x3F) {
                ++index;
                continue;
            }
        } else if (mapping == M_D0) {
            destination[index] = Chipset.d0memory[hpemu48_d0_index(current)];
        } else if (mapping == M_RAM) {
            destination[index] = gPort0 != NULL
                ? gPort0[hpemu48_port0_index(current)]
                : hpemu48_open_bus(current);
        } else if (mapping == M_P1) {
            destination[index] = gPort1 != NULL &&
                    (Chipset.cards_status & P2C) != 0
                ? gPort1[hpemu48_port1_index(current)]
                : hpemu48_open_bus(current);
        } else if (mapping == M_P2) {
            if (hpemu48_flash_window_enabled()) {
                hpemu48_legacy_flash_read(
                    &destination[index], hpemu48_flash_address(current), 1
                );
            } else {
                destination[index] = gPort2 != NULL
                    ? gPort2[hpemu48_port2_index(current)]
                    : hpemu48_open_bus(current);
            }
        } else if (mapping == M_BS) {
            destination[index] = hpemu48_open_bus(current);
        } else {
            destination[index] = hpemu48_legacy_flash_is_array_mode()
                ? hpemu48_read_rom(current)
                : hpemu48_open_bus(current);
        }
        const BYTE nibble = destination[index];
        Chipset.crc =
            (Chipset.crc >> 4) ^ (((Chipset.crc ^ nibble) & 0xF) * 0x1081);
        ++index;
    }
}

void Nwrite(BYTE *source, DWORD address, UINT count) {
    UINT index = 0;
    while (index < count) {
        const DWORD current = (address + index) & HPEmu48AddressMask;
        const enum MMUMAP mapping = MapData(current);
        if (mapping == M_BS) {
            const DWORD pageOffset = current & 0x0FFF;
            UINT busCount = count - index;
            const UINT availableNibbles = (UINT)(0x1000 - pageOffset);
            if (busCount > availableNibbles) {
                busCount = availableNibbles;
            }
            BOOL latch = FALSE;
            DWORD latchValue = 0;
            if ((Chipset.cards_status & P1W) != 0) {
                latchValue = pageOffset + busCount - 1;
                latch = TRUE;
            } else {
                if ((pageOffset & 1) != 0) {
                    latchValue = pageOffset;
                    latch = TRUE;
                }
                if (((pageOffset + busCount) & 1) != 0) {
                    latchValue = pageOffset + busCount - 1;
                    latch = TRUE;
                }
            }
            if (latch) {
                RomSwitch(latchValue);
            }
            index += busCount;
            continue;
        }
        switch (mapping) {
        case M_IO: {
            const DWORD offset = current & 0x3F;
            UINT ioCount = count - index;
            const UINT availableNibbles = (UINT)(0x40 - offset);
            if (ioCount > availableNibbles) {
                ioCount = availableNibbles;
            }
            WriteIO(&source[index], offset, ioCount);
            index += ioCount;
            break;
        }
        case M_D0:
            Chipset.d0memory[hpemu48_d0_index(current)] = source[index] & 0x0F;
            ++index;
            break;
        case M_RAM:
            if (gPort0 != NULL) {
                gPort0[hpemu48_port0_index(current)] = source[index] & 0x0F;
            }
            ++index;
            break;
        case M_P1:
            if (gPort1 != NULL &&
                (Chipset.cards_status & (P2C | P2W)) == (P2C | P2W)) {
                gPort1[hpemu48_port1_index(current)] = source[index] & 0x0F;
            }
            ++index;
            break;
        case M_P2:
            if (hpemu48_flash_window_enabled()) {
                const DWORD pageOffset = current & 0x0FFF;
                UINT flashCount = count - index;
                const UINT availableNibbles = (UINT)(0x1000 - pageOffset);
                if (flashCount > availableNibbles) {
                    flashCount = availableNibbles;
                }
                hpemu48_legacy_flash_write(
                    &source[index], hpemu48_flash_address(current), flashCount
                );
                index += flashCount;
            } else if (gPort2 != NULL) {
                gPort2[hpemu48_port2_index(current)] = source[index] & 0x0F;
                ++index;
            } else {
                ++index;
            }
            break;
        default:
            ++index;
            break;
        }
    }
}

void IOBit(DWORD address, BYTE bit, BOOL set) {
    BYTE *value = &Chipset.IORam[address & 0x3F];
    if (set) {
        *value |= bit;
    } else {
        *value &= (BYTE)~bit;
    }
}

void RomSwitch(DWORD address) {
    Chipset.Bank_FF = address & HPEmu48AddressMask;
}

void Reset(void) {
    Chipset.IOCfig = FALSE;
    Chipset.IOBase = 0x100000;
    Chipset.P0Cfig = Chipset.P0Cfg2 = FALSE;
    Chipset.P0Base = Chipset.P0Size = Chipset.P0End = 0;
    Chipset.BSCfig = Chipset.BSCfg2 = FALSE;
    Chipset.BSBase = Chipset.BSSize = Chipset.BSEnd = 0;
    Chipset.P1Cfig = Chipset.P1Cfg2 = FALSE;
    Chipset.P1Base = Chipset.P1Size = Chipset.P1End = 0;
    Chipset.P2Cfig = Chipset.P2Cfg2 = FALSE;
    Chipset.P2Base = Chipset.P2Size = Chipset.P2End = 0;
}

void Config(void) {
    const DWORD value = Npack(Chipset.C, 5);
    BYTE page = (BYTE)(value >> 12);
    const BYTE sizeMask = page ^ 0xFF;
    if (!Chipset.IOCfig) {
        Chipset.IOCfig = TRUE;
        Chipset.IOBase = value & 0xFFFC0;
        return;
    }
    if (!Chipset.P0Cfg2) {
        Chipset.P0Cfg2 = TRUE;
        Chipset.P0Size = sizeMask;
        return;
    }
    if (!Chipset.P0Cfig) {
        Chipset.P0Cfig = TRUE;
        Chipset.P0Base = page;
        page &= (BYTE)~Chipset.P0Size;
        Chipset.P0End = page + Chipset.P0Size;
        return;
    }
#define HP_EMU48_CONFIG_MODULE(prefix) \
    if (!Chipset.prefix##Cfg2) { \
        Chipset.prefix##Cfg2 = TRUE; \
        Chipset.prefix##Size = sizeMask; \
        return; \
    } \
    if (!Chipset.prefix##Cfig) { \
        Chipset.prefix##Cfig = TRUE; \
        Chipset.prefix##Base = page; \
        page &= (BYTE)~Chipset.prefix##Size; \
        Chipset.prefix##End = page + Chipset.prefix##Size; \
        return; \
    }
    HP_EMU48_CONFIG_MODULE(BS)
    HP_EMU48_CONFIG_MODULE(P1)
    HP_EMU48_CONFIG_MODULE(P2)
#undef HP_EMU48_CONFIG_MODULE
}

void Uncnfg(void) {
    const DWORD value = Npack(Chipset.C, 5);
    const BYTE page = (BYTE)(value >> 12);
    if (Chipset.IOCfig && ((value & 0xFFFC0) == Chipset.IOBase)) {
        Chipset.IOCfig = FALSE;
        return;
    }
#define HP_EMU48_UNCONFIG_MODULE(prefix) \
    if (Chipset.prefix##Cfig && \
        ((page & (BYTE)~Chipset.prefix##Size) == \
         (Chipset.prefix##Base & (BYTE)~Chipset.prefix##Size))) { \
        Chipset.prefix##Cfig = FALSE; \
        Chipset.prefix##Cfg2 = FALSE; \
        return; \
    }
    HP_EMU48_UNCONFIG_MODULE(P0)
    HP_EMU48_UNCONFIG_MODULE(P1)
    HP_EMU48_UNCONFIG_MODULE(BS)
    HP_EMU48_UNCONFIG_MODULE(P2)
#undef HP_EMU48_UNCONFIG_MODULE
}

void C_Eq_Id(void) {
    if (!Chipset.IOCfig) {
        Nunpack(Chipset.C, Chipset.IOBase ^ 0x00019, 5);
        return;
    }
    if (!Chipset.P0Cfg2) {
        Nunpack(Chipset.C, (Chipset.P0Size * 0x1000) ^ 0xFF003, 5);
        return;
    }
    if (!Chipset.P0Cfig) {
        Nunpack(Chipset.C, (Chipset.P0Base * 0x1000) ^ 0x000F4, 5);
        return;
    }
    if (!Chipset.BSCfg2) {
        Nunpack(Chipset.C, (Chipset.BSSize * 0x1000) ^ 0xFF005, 5);
        return;
    }
    if (!Chipset.BSCfig) {
        Nunpack(Chipset.C, (Chipset.BSBase * 0x1000) ^ 0x000F6, 5);
        return;
    }
    if (!Chipset.P1Cfg2) {
        Nunpack(Chipset.C, (Chipset.P1Size * 0x1000) ^ 0xFF007, 5);
        return;
    }
    if (!Chipset.P1Cfig) {
        Nunpack(Chipset.C, (Chipset.P1Base * 0x1000) ^ 0x000F8, 5);
        return;
    }
    if (!Chipset.P2Cfg2) {
        Nunpack(Chipset.C, (Chipset.P2Size * 0x1000) ^ 0xFF001, 5);
        return;
    }
    if (!Chipset.P2Cfig) {
        Nunpack(Chipset.C, (Chipset.P2Base * 0x1000) ^ 0x000F2, 5);
        return;
    }
    memset(Chipset.C, 0, 5);
}

HPEmu48LegacyStatus hpemu48_legacy_probe_configure_module(
    HPEmu48LegacyModule module,
    uint8_t basePage,
    uint8_t sizeMask
) {
    BOOL *addressConfigured;
    BOOL *sizeConfigured;
    BYTE *base;
    BYTE *size;
    BYTE *end;
    switch (module) {
    case HPEmu48LegacyModulePort0:
        addressConfigured = &Chipset.P0Cfig;
        sizeConfigured = &Chipset.P0Cfg2;
        base = &Chipset.P0Base;
        size = &Chipset.P0Size;
        end = &Chipset.P0End;
        break;
    case HPEmu48LegacyModuleBankSelect:
        addressConfigured = &Chipset.BSCfig;
        sizeConfigured = &Chipset.BSCfg2;
        base = &Chipset.BSBase;
        size = &Chipset.BSSize;
        end = &Chipset.BSEnd;
        break;
    case HPEmu48LegacyModulePort1:
        addressConfigured = &Chipset.P1Cfig;
        sizeConfigured = &Chipset.P1Cfg2;
        base = &Chipset.P1Base;
        size = &Chipset.P1Size;
        end = &Chipset.P1End;
        break;
    case HPEmu48LegacyModulePort2:
        addressConfigured = &Chipset.P2Cfig;
        sizeConfigured = &Chipset.P2Cfg2;
        base = &Chipset.P2Base;
        size = &Chipset.P2Size;
        end = &Chipset.P2End;
        break;
    default:
        return HPEmu48LegacyStatusInvalidArgument;
    }
    *addressConfigured = TRUE;
    *sizeConfigured = TRUE;
    *base = basePage;
    *size = sizeMask;
    *end = (BYTE)((basePage & (BYTE)~sizeMask) + sizeMask);
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_probe_set_cards_status(uint8_t status) {
    if (status > 0x0F) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    Chipset.cards_status = status;
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_probe_peek_memory(
    uint32_t address,
    uint8_t *nibbles,
    size_t count
) {
    if (gROM == NULL) {
        return HPEmu48LegacyStatusROMNotLoaded;
    }
    if (address > HPEmu48AddressMask || nibbles == NULL || count == 0 ||
        count > UINT32_MAX) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    Npeek(nibbles, address, (UINT)count);
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_probe_read_memory(
    uint32_t address,
    uint8_t *nibbles,
    size_t count
) {
    if (gROM == NULL) {
        return HPEmu48LegacyStatusROMNotLoaded;
    }
    if (address > HPEmu48AddressMask || nibbles == NULL || count == 0 ||
        count > UINT32_MAX) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    Nread(nibbles, address, (UINT)count);
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_probe_write_memory(
    uint32_t address,
    const uint8_t *nibbles,
    size_t count
) {
    if (gROM == NULL) {
        return HPEmu48LegacyStatusROMNotLoaded;
    }
    if (address > HPEmu48AddressMask || nibbles == NULL || count == 0 ||
        count > UINT32_MAX) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    for (size_t index = 0; index < count; ++index) {
        if (nibbles[index] > 0x0F) {
            return HPEmu48LegacyStatusInvalidArgument;
        }
    }
    Nwrite((BYTE *)nibbles, address, (UINT)count);
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_copy_lcd_frame(
    uint8_t *pixels,
    size_t capacity,
    HPEmu48LegacyDisplayState *state
) {
    if (pixels == NULL || state == NULL ||
        capacity < HPEmu48LegacyLCDPixelCount) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    if (gROM == NULL) {
        return HPEmu48LegacyStatusROMNotLoaded;
    }

    memset(pixels, 0, HPEmu48LegacyLCDPixelCount);
    memset(state, 0, sizeof(*state));
    const UINT headerLines = Chipset.d0size < HPEmu48LegacyLCDHeight
        ? Chipset.d0size
        : HPEmu48LegacyLCDHeight;
    const UINT screenLines = HPEmu48LegacyLCDHeight - headerLines;
    UINT menuLines = 0;
    if (Chipset.lcounter != 0 && Chipset.lcounter < 63) {
        const UINT requestedMenuLines = 63 - Chipset.lcounter;
        menuLines = requestedMenuLines < screenLines
            ? requestedMenuLines
            : screenLines;
    }
    const UINT mainLines = screenLines - menuLines;
    const INT lineStride =
        (34 + Chipset.loffset + (INT)(Chipset.boffset / 4) * 2) & ~1;

    state->headerAddress =
        ((DWORD)(BYTE)Chipset.d0address << 12) & HPEmu48AddressMask;
    state->headerOffset = Chipset.d0offset;
    state->mainAddress = Chipset.start1;
    state->menuAddress = Chipset.start2;
    state->lineStride = lineStride;
    state->bitOffset = (uint8_t)Chipset.boffset;
    state->contrast = (uint8_t)Chipset.contrast;
    state->displayOn =
        (uint8_t)((Chipset.IORam[BITOFFSET] & DON) != 0);
    state->headerLines = (uint8_t)headerLines;
    state->mainLines = (uint8_t)mainLines;
    state->menuLines = (uint8_t)menuLines;
    state->annunciators = (uint8_t)(
        Chipset.IORam[ANNCTRL] | (Chipset.IORam[ANNCTRL + 1] << 4)
    );
    if ((state->annunciators & AON) == 0 ||
        (Chipset.IORam[TIMER2_CTRL] & RUN) == 0) {
        state->annunciators = 0;
    } else {
        state->annunciators &= 0x3F;
    }

    if (state->displayOn == 0) {
        return HPEmu48LegacyStatusOK;
    }

    BYTE rowNibbles[36];
    for (UINT row = 0; row < headerLines; ++row) {
        const size_t rowStart = (size_t)row * 34;
        for (UINT column = 0; column < HPEmu48LegacyLCDWidth; ++column) {
            const DWORD sourcePixel = Chipset.d0offset + column;
            if (sourcePixel < 34 * 4) {
                pixels[row * HPEmu48LegacyLCDWidth + column] =
                    (Chipset.d0memory[rowStart + sourcePixel / 4] >>
                     (sourcePixel % 4)) & 1;
            }
        }
    }

    for (UINT row = 0; row < mainLines; ++row) {
        const int64_t unmaskedAddress =
            (int64_t)Chipset.start1 + (int64_t)row * lineStride;
        const DWORD address = (DWORD)unmaskedAddress & HPEmu48AddressMask;
        Npeek(rowNibbles, address, ARRAYSIZEOF(rowNibbles));
        const UINT destinationRow = headerLines + row;
        for (UINT column = 0; column < HPEmu48LegacyLCDWidth; ++column) {
            const UINT sourcePixel = Chipset.boffset + column;
            pixels[destinationRow * HPEmu48LegacyLCDWidth + column] =
                (rowNibbles[sourcePixel / 4] >> (sourcePixel % 4)) & 1;
        }
    }

    for (UINT row = 0; row < menuLines; ++row) {
        const DWORD address =
            (Chipset.start2 + row * 34) & HPEmu48AddressMask;
        Npeek(rowNibbles, address, 34);
        const UINT destinationRow = headerLines + mainLines + row;
        for (UINT column = 0; column < HPEmu48LegacyLCDWidth; ++column) {
            pixels[destinationRow * HPEmu48LegacyLCDWidth + column] =
                (rowNibbles[column / 4] >> (column % 4)) & 1;
        }
    }
    return HPEmu48LegacyStatusOK;
}

/* ── SD card public ABI wrappers ──────────────────────── */

HPEmu48LegacyStatus hpemu48_legacy_sd_mount(const char *path) {
    if (path == NULL) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    if (gROM == NULL) {
        return HPEmu48LegacyStatusROMNotLoaded;
    }
    const int result = hpemu48_sd_mount(path);
    return result == 0 ? HPEmu48LegacyStatusOK
                       : HPEmu48LegacyStatusInvalidArgument;
}

HPEmu48LegacyStatus hpemu48_legacy_sd_unmount(void) {
    hpemu48_sd_unmount();
    return HPEmu48LegacyStatusOK;
}

uint8_t hpemu48_legacy_sd_is_mounted(void) {
    return hpemu48_sd_is_mounted() ? 1 : 0;
}

HPEmu48LegacyStatus hpemu48_legacy_sd_get_info(
    uint64_t *outTotalBytes,
    uint64_t *outTotalSectors
) {
    if (outTotalBytes == NULL || outTotalSectors == NULL) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    if (!hpemu48_sd_is_mounted()) {
        *outTotalBytes = 0;
        *outTotalSectors = 0;
        return HPEmu48LegacyStatusROMNotLoaded;
    }
    const uint64_t bytes = hpemu48_sd_total_bytes();
    *outTotalBytes = bytes;
    *outTotalSectors = bytes / 512;
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_sd_create_directory(const char *path) {
    if (path == NULL) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    return hpemu48_sd_create_card_directory(path) == HPEmu48SDResultOK
        ? HPEmu48LegacyStatusOK
        : HPEmu48LegacyStatusInvalidArgument;
}
