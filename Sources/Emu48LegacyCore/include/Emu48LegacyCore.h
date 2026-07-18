#ifndef HP_EMU48_LEGACY_CORE_H
#define HP_EMU48_LEGACY_CORE_H

#include <stddef.h>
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
    uint32_t romBankAddress;
    uint32_t ioBase;
    uint8_t ioConfigured;
    uint8_t port0BasePage;
    uint8_t port0SizeMask;
    uint8_t port0EndPage;
    uint8_t port0AddressConfigured;
    uint8_t port0SizeConfigured;
    uint8_t memoryReserved[2];
    uint64_t cycles;
} HPEmu48LegacyProbeState;

typedef enum HPEmu48LegacyStatus {
    HPEmu48LegacyStatusOK = 0,
    HPEmu48LegacyStatusInvalidArgument = 1,
    HPEmu48LegacyStatusOutOfMemory = 2,
    HPEmu48LegacyStatusROMNotLoaded = 3
} HPEmu48LegacyStatus;

typedef struct HPEmu48LegacyStepResult {
    uint64_t cycleDelta;
    uint32_t programCounter;
    uint32_t nextProgramCounter;
    uint8_t opcodePrefix;
    uint8_t shutdown;
    uint8_t reserved[2];
} HPEmu48LegacyStepResult;

void hpemu48_legacy_probe_reset(void);
void hpemu48_legacy_eval_opcode(uint8_t *instructionWindow);
void hpemu48_legacy_probe_copy_state(HPEmu48LegacyProbeState *state);
HPEmu48LegacyStatus hpemu48_legacy_load_packed_rom(
    const uint8_t *bytes,
    size_t byteCount
);
void hpemu48_legacy_unload_rom(void);
HPEmu48LegacyStatus hpemu48_legacy_step(HPEmu48LegacyStepResult *result);

#ifdef __cplusplus
}
#endif

#endif
