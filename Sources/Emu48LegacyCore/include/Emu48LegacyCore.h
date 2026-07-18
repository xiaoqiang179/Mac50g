#ifndef HP_EMU48_LEGACY_CORE_H
#define HP_EMU48_LEGACY_CORE_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

void hpemu48_legacy_eval_opcode(uint8_t *instructionWindow);

#ifdef __cplusplus
}
#endif

#endif
