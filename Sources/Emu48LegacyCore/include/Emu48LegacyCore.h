#ifndef HP_EMU48_LEGACY_CORE_H
#define HP_EMU48_LEGACY_CORE_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

enum { HPEmu48LegacyRegisterNibbleCount = 16 };
enum { HPEmu48LegacyKeyboardRowCount = 9 };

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

typedef struct HPEmu48LegacyPeripheralState {
    uint16_t outputRegister;
    uint16_t inputRegister;
    uint8_t keyboardRows[HPEmu48LegacyKeyboardRowCount];
    uint8_t keyboardPadding;
    uint16_t onKeyMask;
    uint32_t keyboardScanStartCycles;
    uint32_t timer2Cycles;
    uint64_t droppedAudioEdges;
    uint8_t softwareInterrupt;
    uint8_t shutdownWake;
    uint8_t interruptEnabled;
    uint8_t keyboardInterruptEnabled;
    uint8_t keyboardInterruptPending;
    uint8_t reserved[3];
} HPEmu48LegacyPeripheralState;

typedef struct HPEmu48LegacyAudioEdge {
    uint64_t cycles;
    uint16_t previousOutput;
    uint16_t nextOutput;
    uint8_t previousLevel;
    uint8_t nextLevel;
    uint8_t reserved[2];
} HPEmu48LegacyAudioEdge;

void hpemu48_legacy_probe_reset(void);
void hpemu48_legacy_eval_opcode(uint8_t *instructionWindow);
void hpemu48_legacy_probe_copy_state(HPEmu48LegacyProbeState *state);
HPEmu48LegacyStatus hpemu48_legacy_load_packed_rom(
    const uint8_t *bytes,
    size_t byteCount
);
void hpemu48_legacy_unload_rom(void);
HPEmu48LegacyStatus hpemu48_legacy_step(HPEmu48LegacyStepResult *result);
HPEmu48LegacyStatus hpemu48_legacy_keyboard_set_key(
    uint8_t row,
    uint16_t inputMask,
    uint8_t pressed
);
void hpemu48_legacy_keyboard_set_on_key(uint8_t pressed);
void hpemu48_legacy_copy_peripheral_state(
    HPEmu48LegacyPeripheralState *state
);
size_t hpemu48_legacy_drain_audio_edges(
    HPEmu48LegacyAudioEdge *edges,
    size_t capacity
);

#ifdef __cplusplus
}
#endif

#endif
