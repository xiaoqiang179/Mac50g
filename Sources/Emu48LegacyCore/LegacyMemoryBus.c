#include "Emu48LegacyCompat.h"
#include "Emu48LegacyCore.h"
#include "Legacy/Opcodes.h"
#include "Legacy/Ops.h"

enum {
    HPEmu48AddressMask = 0xFFFFF,
    HPEmu48ROMViewSelectBit = 0x40000,
    HPEmu48ROMBankNibbleCount = 0x40000,
    HPEmu48Port0NibbleCount = 256 * 2 * 1024
};

static BYTE *gROM;
static size_t gROMNibbleCount;
static BYTE *gPort0;

extern void EvalOpcode(LPBYTE instructionWindow);
extern void hpemu48_legacy_timers_advance(void);
extern void ReadIO(BYTE *destination, DWORD offset, DWORD count, BOOL update);
extern void WriteIO(BYTE *source, DWORD offset, DWORD count);

static BYTE hpemu48_read_rom(DWORD address) {
    const DWORD latch = (Chipset.Bank_FF >> 1) & 0x3F;
    const size_t bank = (address & HPEmu48ROMViewSelectBit) != 0
        ? (size_t)(latch & 0x0F)
        : (size_t)(latch >> 4);
    const size_t offset = address & (HPEmu48ROMBankNibbleCount - 1);
    const size_t index =
        (bank * HPEmu48ROMBankNibbleCount + offset) % gROMNibbleCount;
    return gROM[index];
}

static size_t hpemu48_port0_index(DWORD address) {
    return address & (HPEmu48Port0NibbleCount - 1);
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

    for (size_t index = 0; index < byteCount; ++index) {
        expanded[index * 2] = bytes[index] & 0x0F;
        expanded[index * 2 + 1] = bytes[index] >> 4;
    }

    free(gROM);
    free(gPort0);
    gROM = expanded;
    gROMNibbleCount = byteCount * 2;
    gPort0 = port0;
    hpemu48_legacy_probe_reset();
    Chipset.Port0Size = 256;
    Chipset.Port1Size = 128;
    Chipset.Port2Size = 128;
    Chipset.cards_status = 0x0F;
    return HPEmu48LegacyStatusOK;
}

void hpemu48_legacy_unload_rom(void) {
    free(gROM);
    free(gPort0);
    gROM = NULL;
    gPort0 = NULL;
    gROMNibbleCount = 0;
    hpemu48_legacy_probe_reset();
}

HPEmu48LegacyStatus hpemu48_legacy_step(HPEmu48LegacyStepResult *result) {
    if (result == NULL) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    memset(result, 0, sizeof(*result));
    if (gROM == NULL) {
        return HPEmu48LegacyStatusROMNotLoaded;
    }

    BYTE instructionWindow[21];
    const DWORD programCounter = Chipset.pc & HPEmu48AddressMask;
    const uint64_t cyclesBefore = Chipset.cycles;
    Npeek(instructionWindow, programCounter, ARRAYSIZEOF(instructionWindow));
    F_s[0] = Chipset.P;
    F_l[1] = Chipset.P + 1;
    EvalOpcode(instructionWindow);
    hpemu48_legacy_timers_advance();

    if (Chipset.SoftInt) {
        Chipset.SoftInt = FALSE;
        if (Chipset.inte) {
            Chipset.inte = FALSE;
            rstkpush(Chipset.pc);
            Chipset.pc = 0xF;
        }
    }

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
    if (Chipset.P0Cfig &&
        (((page ^ Chipset.P0Base) & (BYTE)~Chipset.P0Size) == 0)) {
        return M_RAM;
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
        case M_RAM:
            destination[index] = gPort0[hpemu48_port0_index(current)];
            break;
        default:
            destination[index] = hpemu48_read_rom(current);
            break;
        }
    }
}

void Nread(BYTE *destination, DWORD address, UINT count) {
    for (UINT index = 0; index < count; ++index) {
        const DWORD current = (address + index) & HPEmu48AddressMask;
        const enum MMUMAP mapping = MapData(current);
        if (mapping == M_IO) {
            const DWORD offset = current & 0x3F;
            ReadIO(&destination[index], offset, 1, TRUE);
            if (offset != 0x3F) {
                continue;
            }
        } else if (mapping == M_RAM) {
            destination[index] = gPort0[hpemu48_port0_index(current)];
        } else {
            destination[index] = hpemu48_read_rom(current);
        }
        const BYTE nibble = destination[index];
        Chipset.crc =
            (Chipset.crc >> 4) ^ (((Chipset.crc ^ nibble) & 0xF) * 0x1081);
    }
}

void Nwrite(BYTE *source, DWORD address, UINT count) {
    UINT index = 0;
    while (index < count) {
        const DWORD current = (address + index) & HPEmu48AddressMask;
        switch (MapData(current)) {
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
        case M_RAM:
            gPort0[hpemu48_port0_index(current)] = source[index] & 0x0F;
            ++index;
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
