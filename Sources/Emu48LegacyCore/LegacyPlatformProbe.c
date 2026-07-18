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
    state->romBankAddress = Chipset.Bank_FF;
    state->ioBase = Chipset.IOBase;
    state->ioConfigured = (uint8_t)(Chipset.IOCfig != FALSE);
    state->port0BasePage = Chipset.P0Base;
    state->port0SizeMask = Chipset.P0Size;
    state->port0EndPage = Chipset.P0End;
    state->port0AddressConfigured = (uint8_t)(Chipset.P0Cfig != FALSE);
    state->port0SizeConfigured = (uint8_t)(Chipset.P0Cfg2 != FALSE);
    state->cycles = Chipset.cycles;
}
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
void o80B00(void) {}
void o80BExt(LPBYTE instructionWindow) { (void)instructionWindow; }
