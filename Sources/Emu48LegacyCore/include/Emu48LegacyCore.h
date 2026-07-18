#ifndef HP_EMU48_LEGACY_CORE_H
#define HP_EMU48_LEGACY_CORE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

enum { HPEmu48LegacyRegisterNibbleCount = 16 };

typedef struct HPEmu48LegacyProbeState {
    uint32_t programCounter;
    uint32_t returnStackPointer;
    uint32_t returnStack[8];
    uint8_t registerC[HPEmu48LegacyRegisterNibbleCount];
    uint8_t nibblePointer;
    uint8_t decimalMode;
    uint8_t carry;
    uint8_t reserved;
    uint64_t cycles;
} HPEmu48LegacyProbeState;

void hpemu48_legacy_probe_reset(void);
void hpemu48_legacy_eval_opcode(uint8_t *instructionWindow);
void hpemu48_legacy_probe_copy_state(HPEmu48LegacyProbeState *state);

#ifdef __cplusplus
}
#endif

#endif
