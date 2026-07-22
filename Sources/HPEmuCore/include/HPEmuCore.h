/*
 * Public interface of the frozen historical Emu48 behavior comparator.
 * It is linked only by tests and is not the Mac50g runtime C ABI.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#ifndef HP_EMU_CORE_H
#define HP_EMU_CORE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum HPEmuStatus {
    HPEmuStatusOK = 0,
    HPEmuStatusInvalidArgument = 1,
    HPEmuStatusOutOfMemory = 2,
    HPEmuStatusROMNotLoaded = 3,
    HPEmuStatusBufferTooSmall = 4,
    HPEmuStatusNotImplemented = 5
} HPEmuStatus;

typedef struct HPEmuDeviceProfile {
    uint8_t modelCode;
    uint16_t calculatorClass;
    uint16_t lcdWidth;
    uint16_t lcdHeight;
    uint16_t initialHeaderLines;
    uint16_t port0SizeKB;
    uint16_t port1SizeKB;
    uint16_t port2SizeKB;
} HPEmuDeviceProfile;

enum {
    HPEmuRegisterNibbleCount = 16,
    HPEmuScratchRegisterNibbleCount = 4,
    HPEmuReturnStackDepth = 8,
    HPEmuMaximumInstructionNibbleCount = 21
};

typedef struct HPEmuCPUState {
    uint32_t programCounter;
    uint32_t dataPointer0;
    uint32_t dataPointer1;
    uint32_t returnStackPointer;
    uint32_t returnStack[HPEmuReturnStackDepth];
    uint8_t registerA[HPEmuRegisterNibbleCount];
    uint8_t registerB[HPEmuRegisterNibbleCount];
    uint8_t registerC[HPEmuRegisterNibbleCount];
    uint8_t registerD[HPEmuRegisterNibbleCount];
    uint8_t registerR0[HPEmuRegisterNibbleCount];
    uint8_t registerR1[HPEmuRegisterNibbleCount];
    uint8_t registerR2[HPEmuRegisterNibbleCount];
    uint8_t registerR3[HPEmuRegisterNibbleCount];
    uint8_t registerR4[HPEmuRegisterNibbleCount];
    uint8_t scratch[HPEmuScratchRegisterNibbleCount];
    uint8_t hardwareStatus;
    uint8_t nibblePointer;
    bool decimalMode;
    bool carry;
    bool interruptEnable;
    bool keyboardInterruptEnable;
    bool keyboardInterruptPending;
    bool softInterrupt;
    bool shutdown;
    uint64_t cycles;
} HPEmuCPUState;

typedef struct HPEmuModuleConfigurationState {
    uint8_t basePage;
    uint8_t sizeMask;
    uint8_t endPage;
    bool addressConfigured;
    bool sizeConfigured;
    uint8_t reserved[3];
} HPEmuModuleConfigurationState;

typedef struct HPEmuMemoryConfigurationState {
    uint32_t ioBase;
    bool ioConfigured;
    uint8_t reserved[3];
    HPEmuModuleConfigurationState port0;
    HPEmuModuleConfigurationState bankSelect;
    HPEmuModuleConfigurationState port1;
    HPEmuModuleConfigurationState port2;
} HPEmuMemoryConfigurationState;

typedef enum HPEmuSaturnField {
    HPEmuSaturnFieldP = 0,
    HPEmuSaturnFieldWP = 1,
    HPEmuSaturnFieldXS = 2,
    HPEmuSaturnFieldX = 3,
    HPEmuSaturnFieldS = 4,
    HPEmuSaturnFieldM = 5,
    HPEmuSaturnFieldB = 6,
    HPEmuSaturnFieldW = 7,
    HPEmuSaturnFieldA = 15
} HPEmuSaturnField;

typedef struct HPEmuSaturnFieldRange {
    uint8_t start;
    uint8_t count;
} HPEmuSaturnFieldRange;

typedef struct HPEmuStepResult {
    uint64_t cycleDelta;
    uint32_t programCounter;
    uint8_t opcodePrefix;
    uint8_t fetchedNibbleCount;
    uint8_t instructionNibbleCount;
    uint8_t reserved;
} HPEmuStepResult;

typedef struct HPEmuMachine HPEmuMachine;

const char *hpemu_core_version(void);
const HPEmuDeviceProfile *hpemu_profile_hp50g(void);

HPEmuMachine *hpemu_machine_create(const HPEmuDeviceProfile *profile);
void hpemu_machine_destroy(HPEmuMachine *machine);

HPEmuStatus hpemu_machine_load_packed_rom(
    HPEmuMachine *machine,
    const uint8_t *bytes,
    size_t byteCount
);

HPEmuStatus hpemu_machine_reset(HPEmuMachine *machine);
HPEmuStatus hpemu_machine_copy_cpu_state(
    const HPEmuMachine *machine,
    HPEmuCPUState *state
);
HPEmuStatus hpemu_machine_copy_memory_configuration(
    const HPEmuMachine *machine,
    HPEmuMemoryConfigurationState *state
);
HPEmuStatus hpemu_machine_restore_memory_configuration(
    HPEmuMachine *machine,
    const HPEmuMemoryConfigurationState *state
);
bool hpemu_machine_has_rom(const HPEmuMachine *machine);
size_t hpemu_machine_rom_nibble_count(const HPEmuMachine *machine);
HPEmuStatus hpemu_machine_rom_nibble_at(
    const HPEmuMachine *machine,
    size_t index,
    uint8_t *value
);
HPEmuStatus hpemu_machine_set_rom_bank_address(
    HPEmuMachine *machine,
    uint32_t address
);
HPEmuStatus hpemu_machine_fetch_rom_nibbles(
    const HPEmuMachine *machine,
    uint32_t address,
    uint8_t *destination,
    size_t count
);
HPEmuStatus hpemu_machine_step(
    HPEmuMachine *machine,
    HPEmuStepResult *result
);

size_t hpemu_machine_lcd_pixel_count(const HPEmuMachine *machine);
HPEmuStatus hpemu_machine_copy_lcd(
    const HPEmuMachine *machine,
    uint8_t *destination,
    size_t destinationCount
);

HPEmuStatus hpemu_nibbles_pack64(
    const uint8_t *nibbles,
    size_t count,
    uint64_t *value
);
HPEmuStatus hpemu_nibbles_unpack64(
    uint64_t value,
    uint8_t *nibbles,
    size_t count
);
HPEmuStatus hpemu_nibbles_add(
    uint8_t *destination,
    const uint8_t *source,
    size_t count,
    bool decimalMode,
    bool *carry
);
HPEmuStatus hpemu_nibbles_subtract(
    uint8_t *destination,
    const uint8_t *source,
    size_t count,
    bool decimalMode,
    bool *borrow
);

HPEmuStatus hpemu_saturn_resolve_field(
    uint8_t selector,
    uint8_t nibblePointer,
    HPEmuSaturnFieldRange *range
);

#ifdef __cplusplus
}
#endif

#endif
