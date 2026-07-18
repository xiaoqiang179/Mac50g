#include "Emu48LegacyCompat.h"
#include "Emu48LegacyCore.h"

CHIPSET Chipset;
BOOL bInterrupt;
BYTE cCurrentRomType = 'Q';
DWORD dwT2Cycles;
LPBYTE RMap[256];

extern void EvalOpcode(LPBYTE instructionWindow);

void hpemu48_legacy_probe_reset(void) {
    memset(&Chipset, 0, sizeof(Chipset));
    Chipset.type = 'Q';
    Chipset.IOBase = 0x100000;
    bInterrupt = FALSE;
}

void hpemu48_legacy_probe_copy_state(HPEmu48LegacyProbeState *state) {
    if (state == NULL) {
        return;
    }
    memset(state, 0, sizeof(*state));
    state->programCounter = Chipset.pc;
    state->returnStackPointer = Chipset.rstkp;
    memcpy(state->returnStack, Chipset.rstk, sizeof(state->returnStack));
    memcpy(state->registerC, Chipset.C, sizeof(state->registerC));
    state->nibblePointer = Chipset.P;
    state->decimalMode = (uint8_t)(Chipset.mode_dec != FALSE);
    state->carry = (uint8_t)(Chipset.carry != FALSE);
    state->cycles = Chipset.cycles;
}

void Npeek(BYTE *destination, DWORD address, UINT count) {
    (void)address;
    memset(destination, 0, count);
}

void Nread(BYTE *destination, DWORD address, UINT count) {
    Npeek(destination, address, count);
}

void Nwrite(BYTE *source, DWORD address, UINT count) {
    (void)source;
    (void)address;
    (void)count;
}

void IOBit(DWORD address, BYTE bit, BOOL set) {
    (void)address;
    (void)bit;
    (void)set;
}

void Config(void) {}
void Uncnfg(void) {}

void Reset(void) {
    Chipset.IOCfig = FALSE;
    Chipset.IOBase = 0x100000;
    Chipset.P0Cfig = FALSE;
    Chipset.P0Cfg2 = FALSE;
    Chipset.P0Base = Chipset.P0Size = Chipset.P0End = 0;
    Chipset.BSCfig = FALSE;
    Chipset.BSCfg2 = FALSE;
    Chipset.BSBase = Chipset.BSSize = Chipset.BSEnd = 0;
    Chipset.P1Cfig = FALSE;
    Chipset.P1Cfg2 = FALSE;
    Chipset.P1Base = Chipset.P1Size = Chipset.P1End = 0;
    Chipset.P2Cfig = FALSE;
    Chipset.P2Cfg2 = FALSE;
    Chipset.P2Base = Chipset.P2Size = Chipset.P2End = 0;
}

void C_Eq_Id(void) {}
void RomSwitch(DWORD address) { Chipset.Bank_FF = address; }
BYTE ReadT1(void) { return Chipset.t1; }
DWORD ReadT2(void) { return Chipset.t2; }
void SoundOut(CHIPSET *chipset, WORD output) {
    (void)chipset;
    (void)output;
}
void ScanKeyboard(BOOL active, BOOL reset) {
    (void)active;
    (void)reset;
}
void UpdateKdnBit(void) {}
enum MMUMAP MapData(DWORD address) {
    (void)address;
    return M_ROM;
}

void o80B00(void) {}
void o80BExt(LPBYTE instructionWindow) { (void)instructionWindow; }
