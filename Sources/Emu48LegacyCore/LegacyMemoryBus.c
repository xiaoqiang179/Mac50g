/*
 * HP48/49/50 memory, configuration, I/O, ROM-bank, and LCD behavior adapted from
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
    HPEmu48StorageSnapshotVersion = 3,
    HPEmu48StorageBlockHeaderSize = 12
};

/* Fixed payload sizes of the versioned blocks. Any change must bump the
 * affected block version; the round-trip test is the safety net for mistakes. */
enum {
    HPEmu48BlockCorePayloadSize = 239,
    HPEmu48BlockMmuPayloadSize = 43,
    HPEmu48BlockIoPayloadSize = 64,
    HPEmu48BlockTimrPayloadSize = 18,
    HPEmu48BlockDispPayloadSize = 8239,
    HPEmu48BlockFstaPayloadSize = 53
};

static const BYTE gStorageSnapshotMagic[8] = {
    'H', 'P', '4', '8', 'S', 'T', 'G', '1'
};

static const HPEmu48LegacyModelInfo *gModel;
static BYTE *gROM;
static size_t gROMNibbleCount;
static BYTE *gPort0;
static BYTE *gPort1;
static BYTE *gPort2;
static uint64_t gROMIdentity;

extern void EvalOpcode(LPBYTE instructionWindow);
extern void hpemu48_legacy_timers_advance(void);
extern void hpemu48_legacy_timers_resume_from_snapshot(void);
extern void hpemu48_legacy_timers_copy_phase_state(
    uint64_t *phaseMilliCycles,
    uint32_t *cycleRemainder,
    uint8_t *running
);
extern void hpemu48_legacy_timers_restore_phase_state(
    uint64_t phaseMilliCycles,
    uint32_t cycleRemainder
);
extern void ReadIO(BYTE *destination, DWORD offset, DWORD count, BOOL update);
extern void WriteIO(BYTE *source, DWORD offset, DWORD count);

static BYTE hpemu48_open_bus(DWORD address);

static size_t hpemu48_rom_index(
    DWORD bankSelectAddress,
    DWORD saturnAddress,
    BYTE *physicalBank
) {
    /* On the GX the bank latch selects an external card, never ROM.
     * With DA19 low the lower 256 KiB repeats at nibble address 0x80000. */
    if (cCurrentRomType == 'G') {
        if (physicalBank != NULL) *physicalBank = 0;
        return (Chipset.IORam[LINECOUNT + 1] & DA19)
            ? saturnAddress : saturnAddress & 0x7FFFF;
    }
    const DWORD latch = (bankSelectAddress >> 1) & 0x3F;
    const BYTE bank = (BYTE)(
        (saturnAddress & HPEmu48ROMViewSelectBit) != 0
            ? latch & 0x0F
            : latch >> 4
    );
    if (physicalBank != NULL) {
        *physicalBank = bank;
    }
    const size_t offset =
        saturnAddress & (HPEmu48ROMBankNibbleCount - 1);
    return (
        (size_t)bank * HPEmu48ROMBankNibbleCount + offset
    ) % gROMNibbleCount;
}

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

static void hpemu48_write_u16_le(BYTE *destination, uint16_t value) {
    destination[0] = (BYTE)(value & 0xFF);
    destination[1] = (BYTE)(value >> 8);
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

static uint16_t hpemu48_read_u16_le(const BYTE *source) {
    return (uint16_t)(source[0] | (source[1] << 8));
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

static BOOL hpemu48_cards_status_is_valid(BYTE status) {
    /* On GX the P1 bits describe external Port 2, which is currently empty. */
    return status <= 0x0F &&
        (!gModel || gModel->model != HPEmu48LegacyModel48GX || !(status & (P1C | P1W)));
}

static BOOL hpemu48_chipset_is_valid(const CHIPSET *chipset) {
    return chipset != NULL && gModel != NULL && chipset->type == gModel->model &&
        chipset->Port0Size == gModel->port0KiB &&
        chipset->Port1Size == gModel->port1KiB &&
        chipset->Port2Size == gModel->port2KiB &&
        chipset->boffset < 8 &&
        hpemu48_cards_status_is_valid(chipset->cards_status) &&
        (chipset->type != 'G' || (chipset->d0size == 0 && chipset->d0address == 0)) &&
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
    return gROM[hpemu48_rom_index(Chipset.Bank_FF, address, NULL)];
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
    return address & (Chipset.Port0Size * 2048u - 1);
}

static size_t hpemu48_port1_index(DWORD address) {
    return address & (HPEmu48Port1NibbleCount - 1);
}

static size_t hpemu48_port2_index(DWORD address) {
    return address & (HPEmu48Port2NibbleCount - 1);
}

BOOL hpemu48_port0_write(const BYTE *source, DWORD nibbleOffset, UINT count) {
    if (gPort0 == NULL || (count != 0 && source == NULL)) {
        return FALSE;
    }
    for (UINT index = 0; index < count; ++index) {
        gPort0[hpemu48_port0_index(nibbleOffset + index)] =
            source[index] & 0x0F;
    }
    return TRUE;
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
    if (gModel == NULL) {
        return;
    }
    Chipset.Port0Size = gModel->port0KiB;
    Chipset.Port1Size = gModel->port1KiB;
    Chipset.Port2Size = gModel->port2KiB;
    Chipset.cards_status = gModel->initialCardsStatus;
}

const HPEmu48LegacyModelInfo *hpemu48_legacy_current_model_info(void) {
    return gModel;
}

static HPEmu48LegacyStatus load_packed_rom(
    const HPEmu48LegacyModelInfo *model,
    const uint8_t *bytes,
    size_t byteCount
) {
    if (bytes == NULL || byteCount == 0 ||
        (byteCount & (byteCount - 1)) != 0 ||
        byteCount > UINT32_MAX / 2) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    BYTE *expanded = malloc(byteCount * 2);
    BYTE *port0 = calloc(model->port0KiB, 2048);
    BYTE *port1 = calloc(model->port1KiB, 2048);
    BYTE *port2 = model->port2KiB ? calloc(model->port2KiB, 2048) : NULL;
    if (!expanded || !port0 || !port1 || (model->port2KiB && !port2)) {
        free(port2);
        free(port1);
        free(port0);
        free(expanded);
        return HPEmu48LegacyStatusOutOfMemory;
    }

    hpemu48_unpack_nibbles(expanded, bytes, byteCount);
    const uint64_t identity = hpemu48_hash_bytes(bytes, byteCount);

    if (gModel != NULL) hpemu48_sd_deinit();
    hpemu48_legacy_flash_unload();
    free(gROM);
    free(gPort0);
    free(gPort1);
    free(gPort2);
    gModel = model;
    gROM = expanded;
    gROMNibbleCount = byteCount * 2;
    gPort0 = port0;
    gPort1 = port1;
    gPort2 = port2;
    gROMIdentity = identity;
    if (model->hasFlash) hpemu48_legacy_flash_init(gROM, gROMNibbleCount);
    hpemu48_legacy_probe_reset();
    hpemu48_sd_init();
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_load_packed_rom_for_model(
    HPEmu48LegacyModel model,
    const uint8_t *bytes,
    size_t byteCount
) {
    const HPEmu48LegacyModelInfo *info = hpemu48_legacy_model_info(model);
    if (!info || !info->canLoad || byteCount != info->packedROMBytes) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    return load_packed_rom(info, bytes, byteCount);
}

HPEmu48LegacyStatus hpemu48_legacy_load_packed_rom(
    const uint8_t *bytes,
    size_t byteCount
) {
    return load_packed_rom(hpemu48_legacy_model_info(HPEmu48LegacyModel50g), bytes, byteCount);
}

void hpemu48_legacy_unload_rom(void) {
    hpemu48_sd_deinit();
    hpemu48_legacy_flash_unload();
    free(gROM);
    free(gPort0);
    free(gPort1);
    free(gPort2);
    gModel = NULL;
    gROM = NULL;
    gPort0 = NULL;
    gPort1 = NULL;
    gPort2 = NULL;
    gROMNibbleCount = 0;
    gROMIdentity = 0;
    hpemu48_legacy_probe_reset();
}

uint8_t hpemu48_legacy_is_rom_loaded(void) {
    return (gROM != NULL && gROMNibbleCount != 0) ? 1 : 0;
}

/* ---- Versioned block snapshot (v3) ---- */

static void hpemu48_write_block_header(
    BYTE *destination,
    const char tag[4],
    uint32_t version,
    uint32_t length
) {
    destination[0] = (BYTE)tag[0];
    destination[1] = (BYTE)tag[1];
    destination[2] = (BYTE)tag[2];
    destination[3] = (BYTE)tag[3];
    hpemu48_write_u32_le(destination + 4, version);
    hpemu48_write_u32_le(destination + 8, length);
}

static BOOL hpemu48_block_tag_matches(const BYTE *header, const char tag[4]) {
    return header[0] == (BYTE)tag[0] && header[1] == (BYTE)tag[1] &&
        header[2] == (BYTE)tag[2] && header[3] == (BYTE)tag[3];
}

static void hpemu48_put_u8(BYTE **cursor, uint8_t value) {
    *(*cursor)++ = value;
}

static void hpemu48_put_u16(BYTE **cursor, uint16_t value) {
    hpemu48_write_u16_le(*cursor, value);
    *cursor += 2;
}

static void hpemu48_put_u32(BYTE **cursor, uint32_t value) {
    hpemu48_write_u32_le(*cursor, value);
    *cursor += 4;
}

static void hpemu48_put_u64(BYTE **cursor, uint64_t value) {
    hpemu48_write_u64_le(*cursor, value);
    *cursor += 8;
}

static void hpemu48_put_bytes(BYTE **cursor, const BYTE *source, size_t count) {
    memcpy(*cursor, source, count);
    *cursor += count;
}

static uint8_t hpemu48_get_u8(const BYTE **cursor) {
    return *(*cursor)++;
}

static uint16_t hpemu48_get_u16(const BYTE **cursor) {
    uint16_t value = hpemu48_read_u16_le(*cursor);
    *cursor += 2;
    return value;
}

static uint32_t hpemu48_get_u32(const BYTE **cursor) {
    uint32_t value = hpemu48_read_u32_le(*cursor);
    *cursor += 4;
    return value;
}

static uint64_t hpemu48_get_u64(const BYTE **cursor) {
    uint64_t value = hpemu48_read_u64_le(*cursor);
    *cursor += 8;
    return value;
}

static void hpemu48_get_bytes(
    const BYTE **cursor,
    BYTE *destination,
    size_t count
) {
    memcpy(destination, *cursor, count);
    *cursor += count;
}

static size_t hpemu48_write_core_block(BYTE *destination) {
    BYTE *cursor = destination;
    hpemu48_write_block_header(cursor, "CORE", 1, HPEmu48BlockCorePayloadSize);
    cursor += HPEmu48StorageBlockHeaderSize;

    hpemu48_put_u32(&cursor, Chipset.pc);
    hpemu48_put_u32(&cursor, Chipset.d0);
    hpemu48_put_u32(&cursor, Chipset.d1);
    hpemu48_put_u32(&cursor, Chipset.rstkp);
    for (size_t index = 0; index < 8; ++index) {
        hpemu48_put_u32(&cursor, Chipset.rstk[index]);
    }
    hpemu48_put_bytes(&cursor, Chipset.A, 16);
    hpemu48_put_bytes(&cursor, Chipset.B, 16);
    hpemu48_put_bytes(&cursor, Chipset.C, 16);
    hpemu48_put_bytes(&cursor, Chipset.D, 16);
    hpemu48_put_bytes(&cursor, Chipset.R0, 16);
    hpemu48_put_bytes(&cursor, Chipset.R1, 16);
    hpemu48_put_bytes(&cursor, Chipset.R2, 16);
    hpemu48_put_bytes(&cursor, Chipset.R3, 16);
    hpemu48_put_bytes(&cursor, Chipset.R4, 16);
    hpemu48_put_bytes(&cursor, Chipset.ST, 4);
    hpemu48_put_u8(&cursor, Chipset.HST);
    hpemu48_put_u8(&cursor, Chipset.P);
    hpemu48_put_u16(&cursor, Chipset.out);
    hpemu48_put_u16(&cursor, Chipset.in);
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.SoftInt != FALSE));
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.Shutdn != FALSE));
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.mode_dec != FALSE));
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.inte != FALSE));
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.intk != FALSE));
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.intd != FALSE));
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.carry != FALSE));
    hpemu48_put_u16(&cursor, Chipset.crc);
    hpemu48_put_u16(&cursor, Chipset.wPort2Crc);
    hpemu48_put_u16(&cursor, Chipset.wRomCrc);
    hpemu48_put_u64(&cursor, Chipset.cycles);
    hpemu48_put_u32(&cursor, Chipset.dwKdnCycles);
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.bShutdnWake != FALSE));
    hpemu48_put_bytes(&cursor, Chipset.Keyboard_Row, 9);
    hpemu48_put_u16(&cursor, Chipset.IR15X);

    return (size_t)(cursor - destination);
}

static size_t hpemu48_write_mmu_block(BYTE *destination) {
    BYTE *cursor = destination;
    hpemu48_write_block_header(cursor, "MMU ", 1, HPEmu48BlockMmuPayloadSize);
    cursor += HPEmu48StorageBlockHeaderSize;

    hpemu48_put_u8(&cursor, Chipset.type);
    hpemu48_put_u32(&cursor, Chipset.Port0Size);
    hpemu48_put_u32(&cursor, Chipset.Port1Size);
    hpemu48_put_u32(&cursor, Chipset.Port2Size);
    hpemu48_put_u32(&cursor, Chipset.Bank_FF);
    hpemu48_put_u8(&cursor, Chipset.cards_status);
    hpemu48_put_u32(&cursor, Chipset.IOBase);
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.IOCfig != FALSE));
    hpemu48_put_u8(&cursor, Chipset.P0Base);
    hpemu48_put_u8(&cursor, Chipset.BSBase);
    hpemu48_put_u8(&cursor, Chipset.P1Base);
    hpemu48_put_u8(&cursor, Chipset.P2Base);
    hpemu48_put_u8(&cursor, Chipset.P0Size);
    hpemu48_put_u8(&cursor, Chipset.BSSize);
    hpemu48_put_u8(&cursor, Chipset.P1Size);
    hpemu48_put_u8(&cursor, Chipset.P2Size);
    hpemu48_put_u8(&cursor, Chipset.P0End);
    hpemu48_put_u8(&cursor, Chipset.BSEnd);
    hpemu48_put_u8(&cursor, Chipset.P1End);
    hpemu48_put_u8(&cursor, Chipset.P2End);
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.P0Cfig != FALSE));
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.BSCfig != FALSE));
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.P1Cfig != FALSE));
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.P2Cfig != FALSE));
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.P0Cfg2 != FALSE));
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.BSCfg2 != FALSE));
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.P1Cfg2 != FALSE));
    hpemu48_put_u8(&cursor, (uint8_t)(Chipset.P2Cfg2 != FALSE));

    return (size_t)(cursor - destination);
}

static size_t hpemu48_write_io_block(BYTE *destination) {
    BYTE *cursor = destination;
    hpemu48_write_block_header(cursor, "IORE", 1, HPEmu48BlockIoPayloadSize);
    cursor += HPEmu48StorageBlockHeaderSize;
    hpemu48_put_bytes(&cursor, Chipset.IORam, 64);
    return (size_t)(cursor - destination);
}

static size_t hpemu48_write_timr_block(BYTE *destination) {
    uint64_t phase = 0;
    uint32_t remainder = 0;
    uint8_t running = 0;
    hpemu48_legacy_timers_copy_phase_state(&phase, &remainder, &running);

    BYTE *cursor = destination;
    hpemu48_write_block_header(cursor, "TIMR", 1, HPEmu48BlockTimrPayloadSize);
    cursor += HPEmu48StorageBlockHeaderSize;
    hpemu48_put_u8(&cursor, Chipset.t1);
    hpemu48_put_u32(&cursor, Chipset.t2);
    hpemu48_put_u64(&cursor, phase);
    hpemu48_put_u32(&cursor, remainder);
    hpemu48_put_u8(&cursor, running);
    return (size_t)(cursor - destination);
}

static size_t hpemu48_write_disp_block(BYTE *destination) {
    BYTE *cursor = destination;
    hpemu48_write_block_header(cursor, "DISP", 1, HPEmu48BlockDispPayloadSize);
    cursor += HPEmu48StorageBlockHeaderSize;
    hpemu48_put_u16(&cursor, (uint16_t)(uint16_t)Chipset.loffset);
    hpemu48_put_u32(&cursor, (uint32_t)Chipset.width);
    hpemu48_put_u32(&cursor, Chipset.boffset);
    hpemu48_put_u32(&cursor, Chipset.lcounter);
    hpemu48_put_u8(&cursor, Chipset.contrast);
    hpemu48_put_u32(&cursor, Chipset.start1);
    hpemu48_put_u32(&cursor, Chipset.start12);
    hpemu48_put_u32(&cursor, Chipset.end1);
    hpemu48_put_u32(&cursor, Chipset.start2);
    hpemu48_put_u32(&cursor, Chipset.end2);
    hpemu48_put_u32(&cursor, Chipset.d0size);
    hpemu48_put_u32(&cursor, Chipset.d0offset);
    hpemu48_put_u32(&cursor, Chipset.d0address);
    hpemu48_put_bytes(&cursor, Chipset.d0memory, 8192);
    return (size_t)(cursor - destination);
}

static size_t hpemu48_write_fsta_block(BYTE *destination) {
    HPEmu48LegacyFlashWSMState wsm;
    hpemu48_legacy_flash_copy_wsm_state(&wsm);

    BYTE *cursor = destination;
    hpemu48_write_block_header(cursor, "FSTA", 1, HPEmu48BlockFstaPayloadSize);
    cursor += HPEmu48StorageBlockHeaderSize;
    hpemu48_put_u8(&cursor, (uint8_t)(wsm.romArray != FALSE));
    hpemu48_put_u32(&cursor, wsm.lockConfiguration);
    hpemu48_put_u32(&cursor, wsm.writeState);
    hpemu48_put_u32(&cursor, wsm.readState);
    hpemu48_put_u8(&cursor, wsm.status);
    hpemu48_put_u8(&cursor, wsm.extendedStatus);
    hpemu48_put_u8(&cursor, wsm.writeRemaining);
    hpemu48_put_u8(&cursor, wsm.writeSize);
    hpemu48_put_u32(&cursor, wsm.writeAddress);
    hpemu48_put_bytes(&cursor, wsm.writeBuffer, 32);
    return (size_t)(cursor - destination);
}

static BOOL hpemu48_read_core_block(
    const BYTE *payload,
    size_t length,
    CHIPSET *chipset
) {
    if (payload == NULL || length < HPEmu48BlockCorePayloadSize) {
        return FALSE;
    }
    const BYTE *cursor = payload;
    chipset->pc = hpemu48_get_u32(&cursor);
    chipset->d0 = hpemu48_get_u32(&cursor);
    chipset->d1 = hpemu48_get_u32(&cursor);
    chipset->rstkp = hpemu48_get_u32(&cursor);
    for (size_t index = 0; index < 8; ++index) {
        chipset->rstk[index] = hpemu48_get_u32(&cursor);
    }
    hpemu48_get_bytes(&cursor, chipset->A, 16);
    hpemu48_get_bytes(&cursor, chipset->B, 16);
    hpemu48_get_bytes(&cursor, chipset->C, 16);
    hpemu48_get_bytes(&cursor, chipset->D, 16);
    hpemu48_get_bytes(&cursor, chipset->R0, 16);
    hpemu48_get_bytes(&cursor, chipset->R1, 16);
    hpemu48_get_bytes(&cursor, chipset->R2, 16);
    hpemu48_get_bytes(&cursor, chipset->R3, 16);
    hpemu48_get_bytes(&cursor, chipset->R4, 16);
    hpemu48_get_bytes(&cursor, chipset->ST, 4);
    chipset->HST = hpemu48_get_u8(&cursor);
    chipset->P = hpemu48_get_u8(&cursor);
    chipset->out = hpemu48_get_u16(&cursor);
    chipset->in = hpemu48_get_u16(&cursor);
    chipset->SoftInt = hpemu48_get_u8(&cursor) != 0;
    chipset->Shutdn = hpemu48_get_u8(&cursor) != 0;
    chipset->mode_dec = hpemu48_get_u8(&cursor) != 0;
    chipset->inte = hpemu48_get_u8(&cursor) != 0;
    chipset->intk = hpemu48_get_u8(&cursor) != 0;
    chipset->intd = hpemu48_get_u8(&cursor) != 0;
    chipset->carry = hpemu48_get_u8(&cursor) != 0;
    chipset->crc = hpemu48_get_u16(&cursor);
    chipset->wPort2Crc = hpemu48_get_u16(&cursor);
    chipset->wRomCrc = hpemu48_get_u16(&cursor);
    chipset->cycles = hpemu48_get_u64(&cursor);
    chipset->dwKdnCycles = hpemu48_get_u32(&cursor);
    chipset->bShutdnWake = hpemu48_get_u8(&cursor) != 0;
    hpemu48_get_bytes(&cursor, chipset->Keyboard_Row, 9);
    chipset->IR15X = hpemu48_get_u16(&cursor);
    return TRUE;
}

static BOOL hpemu48_read_mmu_block(
    const BYTE *payload,
    size_t length,
    CHIPSET *chipset
) {
    if (payload == NULL || length < HPEmu48BlockMmuPayloadSize) {
        return FALSE;
    }
    const BYTE *cursor = payload;
    chipset->type = hpemu48_get_u8(&cursor);
    chipset->Port0Size = hpemu48_get_u32(&cursor);
    chipset->Port1Size = hpemu48_get_u32(&cursor);
    chipset->Port2Size = hpemu48_get_u32(&cursor);
    chipset->Bank_FF = hpemu48_get_u32(&cursor);
    chipset->cards_status = hpemu48_get_u8(&cursor);
    chipset->IOBase = hpemu48_get_u32(&cursor);
    chipset->IOCfig = hpemu48_get_u8(&cursor) != 0;
    chipset->P0Base = hpemu48_get_u8(&cursor);
    chipset->BSBase = hpemu48_get_u8(&cursor);
    chipset->P1Base = hpemu48_get_u8(&cursor);
    chipset->P2Base = hpemu48_get_u8(&cursor);
    chipset->P0Size = hpemu48_get_u8(&cursor);
    chipset->BSSize = hpemu48_get_u8(&cursor);
    chipset->P1Size = hpemu48_get_u8(&cursor);
    chipset->P2Size = hpemu48_get_u8(&cursor);
    chipset->P0End = hpemu48_get_u8(&cursor);
    chipset->BSEnd = hpemu48_get_u8(&cursor);
    chipset->P1End = hpemu48_get_u8(&cursor);
    chipset->P2End = hpemu48_get_u8(&cursor);
    chipset->P0Cfig = hpemu48_get_u8(&cursor) != 0;
    chipset->BSCfig = hpemu48_get_u8(&cursor) != 0;
    chipset->P1Cfig = hpemu48_get_u8(&cursor) != 0;
    chipset->P2Cfig = hpemu48_get_u8(&cursor) != 0;
    chipset->P0Cfg2 = hpemu48_get_u8(&cursor) != 0;
    chipset->BSCfg2 = hpemu48_get_u8(&cursor) != 0;
    chipset->P1Cfg2 = hpemu48_get_u8(&cursor) != 0;
    chipset->P2Cfg2 = hpemu48_get_u8(&cursor) != 0;
    return TRUE;
}

static BOOL hpemu48_read_io_block(
    const BYTE *payload,
    size_t length,
    CHIPSET *chipset
) {
    if (payload == NULL || length < HPEmu48BlockIoPayloadSize) {
        return FALSE;
    }
    memcpy(chipset->IORam, payload, 64);
    return TRUE;
}

static BOOL hpemu48_read_timr_block(
    const BYTE *payload,
    size_t length,
    CHIPSET *chipset,
    uint64_t *phase,
    uint32_t *remainder
) {
    if (payload == NULL || length < HPEmu48BlockTimrPayloadSize) {
        return FALSE;
    }
    const BYTE *cursor = payload;
    chipset->t1 = hpemu48_get_u8(&cursor);
    chipset->t2 = hpemu48_get_u32(&cursor);
    *phase = hpemu48_get_u64(&cursor);
    *remainder = hpemu48_get_u32(&cursor);
    (void)hpemu48_get_u8(&cursor); /* running, re-derived from RUN on restore */
    return TRUE;
}

static BOOL hpemu48_read_disp_block(
    const BYTE *payload,
    size_t length,
    CHIPSET *chipset
) {
    if (payload == NULL || length < HPEmu48BlockDispPayloadSize) {
        return FALSE;
    }
    const BYTE *cursor = payload;
    chipset->loffset = (signed short)(int16_t)hpemu48_get_u16(&cursor);
    chipset->width = (signed int)(int32_t)hpemu48_get_u32(&cursor);
    chipset->boffset = hpemu48_get_u32(&cursor);
    chipset->lcounter = hpemu48_get_u32(&cursor);
    chipset->contrast = hpemu48_get_u8(&cursor);
    chipset->start1 = hpemu48_get_u32(&cursor);
    chipset->start12 = hpemu48_get_u32(&cursor);
    chipset->end1 = hpemu48_get_u32(&cursor);
    chipset->start2 = hpemu48_get_u32(&cursor);
    chipset->end2 = hpemu48_get_u32(&cursor);
    chipset->d0size = hpemu48_get_u32(&cursor);
    chipset->d0offset = hpemu48_get_u32(&cursor);
    chipset->d0address = hpemu48_get_u32(&cursor);
    hpemu48_get_bytes(&cursor, chipset->d0memory, 8192);
    return TRUE;
}

static BOOL hpemu48_read_fsta_block(
    const BYTE *payload,
    size_t length,
    HPEmu48LegacyFlashWSMState *wsm
) {
    if (payload == NULL || length < HPEmu48BlockFstaPayloadSize) {
        return FALSE;
    }
    const BYTE *cursor = payload;
    wsm->romArray = hpemu48_get_u8(&cursor) != 0;
    wsm->lockConfiguration = hpemu48_get_u32(&cursor);
    wsm->writeState = hpemu48_get_u32(&cursor);
    wsm->readState = hpemu48_get_u32(&cursor);
    wsm->status = hpemu48_get_u8(&cursor);
    wsm->extendedStatus = hpemu48_get_u8(&cursor);
    wsm->writeRemaining = hpemu48_get_u8(&cursor);
    wsm->writeSize = hpemu48_get_u8(&cursor);
    wsm->writeAddress = hpemu48_get_u32(&cursor);
    hpemu48_get_bytes(&cursor, wsm->writeBuffer, 32);
    return TRUE;
}

static int hpemu48_block_kind(const BYTE *header) {
    if (hpemu48_block_tag_matches(header, "CORE")) return 1;
    if (hpemu48_block_tag_matches(header, "MMU ")) return 2;
    if (hpemu48_block_tag_matches(header, "IORE")) return 3;
    if (hpemu48_block_tag_matches(header, "TIMR")) return 4;
    if (hpemu48_block_tag_matches(header, "DISP")) return 5;
    if (hpemu48_block_tag_matches(header, "FSTA")) return 6;
    if (hpemu48_block_tag_matches(header, "STOR")) return 7;
    return 0;
}

/* Snapshot sizes are packed byte counts. The cardless GX stores P0/P1
 * only. Its read-only ROM is identified by the header, never overwritten. */
typedef struct {
    uint32_t flash, port0, port1, port2;
} StorageSizes;

static StorageSizes storage_sizes(void) {
    return (StorageSizes){
        .flash = gModel->hasFlash ? (uint32_t)(gROMNibbleCount / 2) : 0,
        .port0 = gModel->port0KiB * 1024u,
        .port1 = gModel->port1KiB * 1024u,
        .port2 = gModel->port2KiB * 1024u
    };
}

size_t hpemu48_legacy_storage_snapshot_size(void) {
    if (!gModel || !gROM || !gPort0 || !gPort1 || (gModel->port2KiB && !gPort2) ||
        gROMNibbleCount == 0 || (gROMNibbleCount & 1) != 0) {
        return 0;
    }
    const StorageSizes sizes = storage_sizes();
    const size_t storPayload = sizes.flash + sizes.port0 + sizes.port1 + sizes.port2;
    const size_t blocksSection =
        (HPEmu48StorageBlockHeaderSize + HPEmu48BlockCorePayloadSize) +
        (HPEmu48StorageBlockHeaderSize + HPEmu48BlockMmuPayloadSize) +
        (HPEmu48StorageBlockHeaderSize + HPEmu48BlockIoPayloadSize) +
        (HPEmu48StorageBlockHeaderSize + HPEmu48BlockTimrPayloadSize) +
        (HPEmu48StorageBlockHeaderSize + HPEmu48BlockDispPayloadSize) +
        (sizes.flash ? HPEmu48StorageBlockHeaderSize + HPEmu48BlockFstaPayloadSize : 0) +
        (HPEmu48StorageBlockHeaderSize + storPayload);
    return HPEmu48StorageSnapshotHeaderSize + blocksSection;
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
    const StorageSizes sizes = storage_sizes();
    if (required == 0 ||
        !hpemu48_chipset_is_valid(&Chipset) ||
        (sizes.flash && !hpemu48_nibbles_are_valid(gROM, gROMNibbleCount)) ||
        !hpemu48_nibbles_are_valid(gPort0, sizes.port0 * 2) ||
        !hpemu48_nibbles_are_valid(gPort1, sizes.port1 * 2) ||
        (sizes.port2 && !hpemu48_nibbles_are_valid(gPort2, sizes.port2 * 2))) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    *written = required;
    if (capacity < required) {
        return HPEmu48LegacyStatusBufferTooSmall;
    }

    const uint32_t storPayload = sizes.flash + sizes.port0 + sizes.port1 + sizes.port2;
    memcpy(destination, gStorageSnapshotMagic, sizeof(gStorageSnapshotMagic));
    hpemu48_write_u32_le(destination + 8, HPEmu48StorageSnapshotVersion);
    hpemu48_write_u32_le(destination + 12, gModel->model);
    hpemu48_write_u64_le(destination + 16, gROMIdentity);
    hpemu48_write_u32_le(destination + 24, sizes.flash);
    hpemu48_write_u32_le(destination + 28, sizes.port0);
    hpemu48_write_u32_le(destination + 32, sizes.port1);
    hpemu48_write_u32_le(destination + 36, sizes.port2);
    hpemu48_write_u32_le(
        destination + 40,
        (uint32_t)(required - HPEmu48StorageSnapshotHeaderSize)
    );
    hpemu48_write_u32_le(destination + 44, HPEmu48StorageSnapshotHeaderSize);

    BYTE *cursor = destination + HPEmu48StorageSnapshotHeaderSize;
    cursor += hpemu48_write_core_block(cursor);
    cursor += hpemu48_write_mmu_block(cursor);
    cursor += hpemu48_write_io_block(cursor);
    cursor += hpemu48_write_timr_block(cursor);
    cursor += hpemu48_write_disp_block(cursor);
    if (sizes.flash) cursor += hpemu48_write_fsta_block(cursor);

    hpemu48_write_block_header(cursor, "STOR", 1, storPayload);
    cursor += HPEmu48StorageBlockHeaderSize;
    if (sizes.flash) hpemu48_pack_nibbles(cursor, gROM, gROMNibbleCount);
    cursor += sizes.flash;
    hpemu48_pack_nibbles(cursor, gPort0, sizes.port0 * 2);
    cursor += sizes.port0;
    hpemu48_pack_nibbles(cursor, gPort1, sizes.port1 * 2);
    cursor += sizes.port1;
    if (sizes.port2) hpemu48_pack_nibbles(cursor, gPort2, sizes.port2 * 2);
    return HPEmu48LegacyStatusOK;
}

/* Migrate a v2 snapshot (raw CHIPSET + packed storage) to the current runtime.
 * The CHIPSET struct ABI has not changed since v2, so the raw block is still
 * byte-compatible; only Timer phase/remainder and Flash WSM transients were
 * not persisted in v2, so they fall back to their reset defaults. */
static HPEmu48LegacyStatus hpemu48_legacy_restore_v2_snapshot(
    const uint8_t *source,
    size_t count
) {
    const uint32_t expectedFlashBytes = (uint32_t)(gROMNibbleCount / 2);
    const uint32_t expectedPort0Bytes = HPEmu48Port0NibbleCount / 2;
    const uint32_t expectedPort1Bytes = HPEmu48Port1NibbleCount / 2;
    const uint32_t expectedPort2Bytes = HPEmu48Port2NibbleCount / 2;
    const size_t expectedSize = HPEmu48StorageSnapshotHeaderSize +
        sizeof(CHIPSET) + expectedFlashBytes + expectedPort0Bytes +
        expectedPort1Bytes + expectedPort2Bytes;
    if (memcmp(source, gStorageSnapshotMagic, sizeof(gStorageSnapshotMagic)) != 0 ||
        hpemu48_read_u32_le(source + 8) != 2 ||
        hpemu48_read_u32_le(source + 12) != (uint32_t)'Q' ||
        hpemu48_read_u64_le(source + 16) != gROMIdentity ||
        hpemu48_read_u32_le(source + 24) != expectedFlashBytes ||
        hpemu48_read_u32_le(source + 28) != expectedPort0Bytes ||
        hpemu48_read_u32_le(source + 32) != expectedPort1Bytes ||
        hpemu48_read_u32_le(source + 36) != expectedPort2Bytes ||
        hpemu48_read_u32_le(source + 40) != sizeof(CHIPSET) ||
        hpemu48_read_u32_le(source + 44) != HPEmu48StorageSnapshotHeaderSize ||
        count != expectedSize) {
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
    if (hpemu48_read_u32_le(source + 8) == 2) {
        if (gModel->model != HPEmu48LegacyModel50g) return HPEmu48LegacyStatusInvalidArgument;
        return hpemu48_legacy_restore_v2_snapshot(source, count);
    }

    const StorageSizes sizes = storage_sizes();
    const uint32_t expectedStorPayload = sizes.flash + sizes.port0 + sizes.port1 + sizes.port2;
    if (memcmp(source, gStorageSnapshotMagic, sizeof(gStorageSnapshotMagic)) != 0 ||
        hpemu48_read_u32_le(source + 8) != HPEmu48StorageSnapshotVersion ||
        hpemu48_read_u32_le(source + 12) != gModel->model ||
        hpemu48_read_u64_le(source + 16) != gROMIdentity ||
        hpemu48_read_u32_le(source + 24) != sizes.flash ||
        hpemu48_read_u32_le(source + 28) != sizes.port0 ||
        hpemu48_read_u32_le(source + 32) != sizes.port1 ||
        hpemu48_read_u32_le(source + 36) != sizes.port2 ||
        hpemu48_read_u32_le(source + 40) != count - HPEmu48StorageSnapshotHeaderSize ||
        hpemu48_read_u32_le(source + 44) != HPEmu48StorageSnapshotHeaderSize ||
        count != hpemu48_legacy_storage_snapshot_size()) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    CHIPSET restoredChipset;
    memset(&restoredChipset, 0, sizeof(restoredChipset));
    uint64_t restoredPhase = 0;
    uint32_t restoredRemainder = 0;
    HPEmu48LegacyFlashWSMState restoredWSM;
    memset(&restoredWSM, 0, sizeof(restoredWSM));

    const BYTE *storage = NULL;
    const uint32_t requiredMask = sizes.flash ? 0x7Fu : 0x5Fu; /* FSTA is Flash-only */
    uint32_t seenMask = 0;
    const BYTE *cursor = source + HPEmu48StorageSnapshotHeaderSize;
    const BYTE *end = source + count;
    BOOL ok = TRUE;
    while ((size_t)(end - cursor) >= HPEmu48StorageBlockHeaderSize) {
        const uint32_t blockVersion = hpemu48_read_u32_le(cursor + 4);
        const uint32_t blockLength = hpemu48_read_u32_le(cursor + 8);
        const BYTE *payload = cursor + HPEmu48StorageBlockHeaderSize;
        const int kind = hpemu48_block_kind(cursor);

        if (blockLength > (size_t)(end - payload)) {
            ok = FALSE;
            break;
        }
        if (kind == 0 || blockVersion != 1) {
            /* Unknown or unsupported block: skip for forward compatibility. */
            cursor = payload + blockLength;
            continue;
        }

        uint32_t expected = 0;
        switch (kind) {
        case 1: expected = HPEmu48BlockCorePayloadSize; break;
        case 2: expected = HPEmu48BlockMmuPayloadSize; break;
        case 3: expected = HPEmu48BlockIoPayloadSize; break;
        case 4: expected = HPEmu48BlockTimrPayloadSize; break;
        case 5: expected = HPEmu48BlockDispPayloadSize; break;
        case 6: expected = HPEmu48BlockFstaPayloadSize; break;
        case 7: expected = expectedStorPayload; break;
        default: ok = FALSE; break;
        }
        if (!ok || blockLength != expected || (seenMask & (1u << (kind - 1)))) {
            ok = FALSE;
            break;
        }

        switch (kind) {
        case 1:
            ok = hpemu48_read_core_block(payload, blockLength, &restoredChipset);
            break;
        case 2:
            ok = hpemu48_read_mmu_block(payload, blockLength, &restoredChipset);
            break;
        case 3:
            ok = hpemu48_read_io_block(payload, blockLength, &restoredChipset);
            break;
        case 4:
            ok = hpemu48_read_timr_block(
                payload, blockLength, &restoredChipset,
                &restoredPhase, &restoredRemainder
            );
            break;
        case 5:
            ok = hpemu48_read_disp_block(payload, blockLength, &restoredChipset);
            break;
        case 6:
            ok = hpemu48_read_fsta_block(payload, blockLength, &restoredWSM);
            break;
        case 7:
            storage = payload;
            break;
        default:
            ok = FALSE;
            break;
        }
        if (!ok) {
            break;
        }
        seenMask |= (1u << (kind - 1));
        cursor = payload + blockLength;
    }

    if (!ok || cursor != end || seenMask != requiredMask || storage == NULL ||
        !hpemu48_chipset_is_valid(&restoredChipset)) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    /* All sizes, blocks and device state have been checked. Every packed
     * byte expands to two valid nibbles, so this commit cannot fail. */
    if (sizes.flash) hpemu48_unpack_nibbles(gROM, storage, sizes.flash);
    storage += sizes.flash;
    hpemu48_unpack_nibbles(gPort0, storage, sizes.port0);
    storage += sizes.port0;
    hpemu48_unpack_nibbles(gPort1, storage, sizes.port1);
    storage += sizes.port1;
    if (sizes.port2) hpemu48_unpack_nibbles(gPort2, storage, sizes.port2);
    Chipset = restoredChipset;
    hpemu48_legacy_redeye_reset();
    hpemu48_legacy_serial_reset();
    hpemu48_legacy_net_reset();
    if (sizes.flash) {
        hpemu48_legacy_flash_init(gROM, gROMNibbleCount);
        hpemu48_legacy_flash_restore_wsm_state(&restoredWSM);
    }
    bInterrupt = Chipset.SoftInt;
    hpemu48_legacy_timers_resume_from_snapshot();
    hpemu48_legacy_timers_restore_phase_state(restoredPhase, restoredRemainder);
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
            destination[index] = cCurrentRomType == 'G' || hpemu48_legacy_flash_is_array_mode()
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
            destination[index] = cCurrentRomType == 'G' || hpemu48_legacy_flash_is_array_mode()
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
    if (!hpemu48_cards_status_is_valid(status)) {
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

HPEmu48LegacyStatus hpemu48_legacy_resolve_rom_address(
    uint32_t bankSelectAddress,
    uint32_t saturnAddress,
    HPEmu48LegacyROMAddress *resolved
) {
    if (gROM == NULL || gROMNibbleCount == 0) {
        return HPEmu48LegacyStatusROMNotLoaded;
    }
    if (bankSelectAddress > HPEmu48AddressMask ||
        saturnAddress > HPEmu48AddressMask || resolved == NULL) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    BYTE physicalBank = 0;
    const size_t expandedNibbleOffset = hpemu48_rom_index(
        bankSelectAddress,
        saturnAddress,
        &physicalBank
    );
    memset(resolved, 0, sizeof(*resolved));
    resolved->bankSelectAddress = bankSelectAddress;
    resolved->saturnAddress = saturnAddress;
    resolved->expandedNibbleOffset = expandedNibbleOffset;
    resolved->packedByteOffset = expandedNibbleOffset / 2;
    resolved->physicalBank = physicalBank;
    resolved->packedHighNibble = (BYTE)(expandedNibbleOffset & 1);
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_copy_rom_nibbles(
    uint32_t bankSelectAddress,
    uint32_t saturnAddress,
    uint8_t *nibbles,
    size_t count
) {
    if (gROM == NULL || gROMNibbleCount == 0) {
        return HPEmu48LegacyStatusROMNotLoaded;
    }
    if (bankSelectAddress > HPEmu48AddressMask ||
        saturnAddress > HPEmu48AddressMask || nibbles == NULL || count == 0 ||
        count > UINT32_MAX) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    for (size_t index = 0; index < count; ++index) {
        const DWORD address =
            (saturnAddress + (DWORD)index) & HPEmu48AddressMask;
        nibbles[index] = gROM[
            hpemu48_rom_index(bankSelectAddress, address, NULL)
        ];
    }
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_copy_lcd_frame(
    uint8_t *pixels,
    size_t capacity,
    HPEmu48LegacyDisplayState *state
) {
    if (pixels == NULL || state == NULL) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    if (gROM == NULL) {
        return HPEmu48LegacyStatusROMNotLoaded;
    }

    const size_t pixelCount = gModel->lcdWidth * gModel->lcdHeight;
    if (capacity < pixelCount) return HPEmu48LegacyStatusInvalidArgument;
    memset(pixels, 0, pixelCount);
    memset(state, 0, sizeof(*state));
    const UINT headerLines = Chipset.d0size < gModel->lcdHeight
        ? Chipset.d0size
        : gModel->lcdHeight;
    const UINT screenLines = gModel->lcdHeight - headerLines;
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
    if (!gModel->hasSD) return HPEmu48LegacyStatusInvalidArgument;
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
