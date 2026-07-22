/*
 * Frozen historical test comparator. CPU, ROM-bank, and configuration behavior
 * was implemented from Emu48 OPCODES.C, MOPS.C, and related core definitions.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#include "HPEmuCore.h"

#include <stdlib.h>
#include <string.h>

struct HPEmuMachine {
    HPEmuDeviceProfile profile;
    HPEmuCPUState cpu;
    HPEmuMemoryConfigurationState memoryConfiguration;
    uint8_t *romNibbles;
    size_t romNibbleCount;
    uint32_t romBankAddress;
    uint8_t *lcdPixels;
    size_t lcdPixelCount;
};

enum {
    HPEmuSaturnAddressMask = 0xFFFFF,
    HPEmuHP50gROMViewSelectBit = 0x40000,
    HPEmuHP50gROMBankNibbleCount = 0x40000
};

typedef HPEmuStatus (*HPEmuInstructionHandler)(
    HPEmuMachine *machine,
    const uint8_t *instructionWindow,
    HPEmuStepResult *result
);

static void hpemu_reset_memory_configuration(HPEmuMachine *machine) {
    memset(&machine->memoryConfiguration, 0, sizeof(machine->memoryConfiguration));
    machine->memoryConfiguration.ioBase = 0x100000;
}

static HPEmuStatus hpemu_execute_set_nibble_pointer(
    HPEmuMachine *machine,
    const uint8_t *instructionWindow,
    HPEmuStepResult *result
) {
    machine->cpu.programCounter =
        (machine->cpu.programCounter + 2) & HPEmuSaturnAddressMask;
    machine->cpu.cycles += 2;
    machine->cpu.nibblePointer = instructionWindow[1];
    result->instructionNibbleCount = 2;
    return HPEmuStatusOK;
}

static HPEmuStatus hpemu_execute_set_hex_mode(
    HPEmuMachine *machine,
    const uint8_t *instructionWindow,
    HPEmuStepResult *result
) {
    (void)instructionWindow;
    machine->cpu.programCounter =
        (machine->cpu.programCounter + 2) & HPEmuSaturnAddressMask;
    machine->cpu.cycles += 3;
    machine->cpu.decimalMode = false;
    result->instructionNibbleCount = 2;
    return HPEmuStatusOK;
}

static HPEmuStatus hpemu_execute_set_decimal_mode(
    HPEmuMachine *machine,
    const uint8_t *instructionWindow,
    HPEmuStepResult *result
) {
    (void)instructionWindow;
    machine->cpu.programCounter =
        (machine->cpu.programCounter + 2) & HPEmuSaturnAddressMask;
    machine->cpu.cycles += 3;
    machine->cpu.decimalMode = true;
    result->instructionNibbleCount = 2;
    return HPEmuStatusOK;
}

static HPEmuStatus hpemu_execute_increment_nibble_pointer(
    HPEmuMachine *machine,
    const uint8_t *instructionWindow,
    HPEmuStepResult *result
) {
    (void)instructionWindow;
    machine->cpu.programCounter =
        (machine->cpu.programCounter + 2) & HPEmuSaturnAddressMask;
    machine->cpu.cycles += 3;
    if (machine->cpu.nibblePointer < 15) {
        ++machine->cpu.nibblePointer;
        machine->cpu.carry = false;
    } else {
        machine->cpu.nibblePointer = 0;
        machine->cpu.carry = true;
    }
    result->instructionNibbleCount = 2;
    return HPEmuStatusOK;
}

static HPEmuStatus hpemu_execute_decrement_nibble_pointer(
    HPEmuMachine *machine,
    const uint8_t *instructionWindow,
    HPEmuStepResult *result
) {
    (void)instructionWindow;
    machine->cpu.programCounter =
        (machine->cpu.programCounter + 2) & HPEmuSaturnAddressMask;
    machine->cpu.cycles += 3;
    if (machine->cpu.nibblePointer > 0) {
        --machine->cpu.nibblePointer;
        machine->cpu.carry = false;
    } else {
        machine->cpu.nibblePointer = 15;
        machine->cpu.carry = true;
    }
    result->instructionNibbleCount = 2;
    return HPEmuStatusOK;
}

static HPEmuStatus hpemu_execute_relative_goto(
    HPEmuMachine *machine,
    const uint8_t *instructionWindow,
    HPEmuStepResult *result
) {
    const uint32_t rawDisplacement =
        (uint32_t)instructionWindow[1] |
        ((uint32_t)instructionWindow[2] << 4) |
        ((uint32_t)instructionWindow[3] << 8);
    const int32_t displacement = (rawDisplacement & 0x800) != 0
        ? (int32_t)rawDisplacement - 0x1000
        : (int32_t)rawDisplacement;
    machine->cpu.programCounter =
        (uint32_t)((int32_t)machine->cpu.programCounter + 1 + displacement) &
        HPEmuSaturnAddressMask;
    machine->cpu.cycles += 11;
    result->instructionNibbleCount = 4;
    return HPEmuStatusOK;
}

static void hpemu_push_return_address(
    HPEmuMachine *machine,
    uint32_t address
) {
    const uint32_t stackPointer =
        machine->cpu.returnStackPointer & (HPEmuReturnStackDepth - 1);
    machine->cpu.returnStack[stackPointer] = address;
    machine->cpu.returnStackPointer =
        (stackPointer + 1) & (HPEmuReturnStackDepth - 1);
}

static HPEmuStatus hpemu_execute_relative_gosub_long(
    HPEmuMachine *machine,
    const uint8_t *instructionWindow,
    HPEmuStepResult *result
) {
    const uint32_t rawDisplacement =
        (uint32_t)instructionWindow[2] |
        ((uint32_t)instructionWindow[3] << 4) |
        ((uint32_t)instructionWindow[4] << 8) |
        ((uint32_t)instructionWindow[5] << 12);
    const int32_t displacement = (rawDisplacement & 0x8000) != 0
        ? (int32_t)rawDisplacement - 0x10000
        : (int32_t)rawDisplacement;
    const uint32_t returnAddress = machine->cpu.programCounter + 6;
    hpemu_push_return_address(machine, returnAddress);
    machine->cpu.programCounter =
        (uint32_t)((int32_t)machine->cpu.programCounter + 6 + displacement) &
        HPEmuSaturnAddressMask;
    machine->cpu.cycles += 14;
    result->instructionNibbleCount = 6;
    return HPEmuStatusOK;
}

static HPEmuStatus hpemu_execute_memory_configuration_reset(
    HPEmuMachine *machine,
    const uint8_t *instructionWindow,
    HPEmuStepResult *result
) {
    (void)instructionWindow;
    machine->cpu.programCounter =
        (machine->cpu.programCounter + 3) & HPEmuSaturnAddressMask;
    machine->cpu.cycles += 6;
    hpemu_reset_memory_configuration(machine);
    result->instructionNibbleCount = 3;
    return HPEmuStatusOK;
}

static const HPEmuInstructionHandler kHPEmuZeroInstructionHandlers[16] = {
    [0x4] = hpemu_execute_set_hex_mode,
    [0x5] = hpemu_execute_set_decimal_mode,
    [0xC] = hpemu_execute_increment_nibble_pointer,
    [0xD] = hpemu_execute_decrement_nibble_pointer
};

static HPEmuStatus hpemu_dispatch_zero_instruction_group(
    HPEmuMachine *machine,
    const uint8_t *instructionWindow,
    HPEmuStepResult *result
) {
    const HPEmuInstructionHandler handler =
        kHPEmuZeroInstructionHandlers[instructionWindow[1]];
    if (handler == NULL) {
        return HPEmuStatusNotImplemented;
    }
    return handler(machine, instructionWindow, result);
}

static const HPEmuInstructionHandler kHPEmuEightZeroInstructionHandlers[16] = {
    [0xA] = hpemu_execute_memory_configuration_reset
};

static HPEmuStatus hpemu_dispatch_eight_zero_instruction_group(
    HPEmuMachine *machine,
    const uint8_t *instructionWindow,
    HPEmuStepResult *result
) {
    const HPEmuInstructionHandler handler =
        kHPEmuEightZeroInstructionHandlers[instructionWindow[2]];
    if (handler == NULL) {
        return HPEmuStatusNotImplemented;
    }
    return handler(machine, instructionWindow, result);
}

static const HPEmuInstructionHandler kHPEmuEightInstructionHandlers[16] = {
    [0x0] = hpemu_dispatch_eight_zero_instruction_group,
    [0xE] = hpemu_execute_relative_gosub_long
};

static HPEmuStatus hpemu_dispatch_eight_instruction_group(
    HPEmuMachine *machine,
    const uint8_t *instructionWindow,
    HPEmuStepResult *result
) {
    const HPEmuInstructionHandler handler =
        kHPEmuEightInstructionHandlers[instructionWindow[1]];
    if (handler == NULL) {
        return HPEmuStatusNotImplemented;
    }
    return handler(machine, instructionWindow, result);
}

static const HPEmuInstructionHandler kHPEmuRootInstructionHandlers[16] = {
    hpemu_dispatch_zero_instruction_group,
    NULL,
    hpemu_execute_set_nibble_pointer,
    NULL,
    NULL, NULL,
    hpemu_execute_relative_goto,
    NULL,
    hpemu_dispatch_eight_instruction_group,
    NULL, NULL, NULL,
    NULL, NULL, NULL, NULL
};

static HPEmuStatus hpemu_machine_dispatch_instruction(
    HPEmuMachine *machine,
    const uint8_t *instructionWindow,
    HPEmuStepResult *result
) {
    const HPEmuInstructionHandler handler =
        kHPEmuRootInstructionHandlers[instructionWindow[0]];
    if (handler == NULL) {
        return HPEmuStatusNotImplemented;
    }
    return handler(machine, instructionWindow, result);
}

static const HPEmuDeviceProfile kHP50gProfile = {
    .modelCode = 'Q',
    .calculatorClass = 50,
    .lcdWidth = 131,
    .lcdHeight = 80,
    .initialHeaderLines = 16,
    .port0SizeKB = 256,
    .port1SizeKB = 128,
    .port2SizeKB = 128
};

const char *hpemu_core_version(void) {
    return "0.1.0-phase1";
}

const HPEmuDeviceProfile *hpemu_profile_hp50g(void) {
    return &kHP50gProfile;
}

HPEmuMachine *hpemu_machine_create(const HPEmuDeviceProfile *profile) {
    if (profile == NULL || profile->lcdWidth == 0 || profile->lcdHeight == 0) {
        return NULL;
    }

    if ((size_t)profile->lcdWidth > SIZE_MAX / (size_t)profile->lcdHeight) {
        return NULL;
    }

    HPEmuMachine *machine = calloc(1, sizeof(*machine));
    if (machine == NULL) {
        return NULL;
    }

    machine->profile = *profile;
    hpemu_reset_memory_configuration(machine);
    machine->lcdPixelCount =
        (size_t)profile->lcdWidth * (size_t)profile->lcdHeight;
    machine->lcdPixels = calloc(machine->lcdPixelCount, sizeof(uint8_t));
    if (machine->lcdPixels == NULL) {
        free(machine);
        return NULL;
    }

    return machine;
}

void hpemu_machine_destroy(HPEmuMachine *machine) {
    if (machine == NULL) {
        return;
    }

    free(machine->romNibbles);
    free(machine->lcdPixels);
    memset(machine, 0, sizeof(*machine));
    free(machine);
}

HPEmuStatus hpemu_machine_load_packed_rom(
    HPEmuMachine *machine,
    const uint8_t *bytes,
    size_t byteCount
) {
    if (machine == NULL || bytes == NULL || byteCount == 0) {
        return HPEmuStatusInvalidArgument;
    }

    if (byteCount > SIZE_MAX / 2) {
        return HPEmuStatusInvalidArgument;
    }

    const size_t nibbleCount = byteCount * 2;
    uint8_t *expanded = malloc(nibbleCount);
    if (expanded == NULL) {
        return HPEmuStatusOutOfMemory;
    }

    for (size_t index = 0; index < byteCount; ++index) {
        const uint8_t value = bytes[index];
        expanded[index * 2] = value & 0x0F;
        expanded[index * 2 + 1] = value >> 4;
    }

    free(machine->romNibbles);
    machine->romNibbles = expanded;
    machine->romNibbleCount = nibbleCount;
    machine->romBankAddress = 0;
    return HPEmuStatusOK;
}

HPEmuStatus hpemu_machine_reset(HPEmuMachine *machine) {
    if (machine == NULL) {
        return HPEmuStatusInvalidArgument;
    }
    if (machine->romNibbles == NULL) {
        return HPEmuStatusROMNotLoaded;
    }

    memset(&machine->cpu, 0, sizeof(machine->cpu));
    hpemu_reset_memory_configuration(machine);
    machine->romBankAddress = 0;
    memset(machine->lcdPixels, 0, machine->lcdPixelCount);
    return HPEmuStatusOK;
}

HPEmuStatus hpemu_machine_copy_cpu_state(
    const HPEmuMachine *machine,
    HPEmuCPUState *state
) {
    if (machine == NULL || state == NULL) {
        return HPEmuStatusInvalidArgument;
    }

    *state = machine->cpu;
    return HPEmuStatusOK;
}

HPEmuStatus hpemu_machine_copy_memory_configuration(
    const HPEmuMachine *machine,
    HPEmuMemoryConfigurationState *state
) {
    if (machine == NULL || state == NULL) {
        return HPEmuStatusInvalidArgument;
    }

    *state = machine->memoryConfiguration;
    return HPEmuStatusOK;
}

HPEmuStatus hpemu_machine_restore_memory_configuration(
    HPEmuMachine *machine,
    const HPEmuMemoryConfigurationState *state
) {
    if (machine == NULL || state == NULL) {
        return HPEmuStatusInvalidArgument;
    }

    machine->memoryConfiguration = *state;
    return HPEmuStatusOK;
}

bool hpemu_machine_has_rom(const HPEmuMachine *machine) {
    return machine != NULL && machine->romNibbles != NULL;
}

size_t hpemu_machine_rom_nibble_count(const HPEmuMachine *machine) {
    return machine == NULL ? 0 : machine->romNibbleCount;
}

HPEmuStatus hpemu_machine_rom_nibble_at(
    const HPEmuMachine *machine,
    size_t index,
    uint8_t *value
) {
    if (machine == NULL || value == NULL) {
        return HPEmuStatusInvalidArgument;
    }
    if (machine->romNibbles == NULL) {
        return HPEmuStatusROMNotLoaded;
    }
    if (index >= machine->romNibbleCount) {
        return HPEmuStatusInvalidArgument;
    }

    *value = machine->romNibbles[index];
    return HPEmuStatusOK;
}

HPEmuStatus hpemu_machine_set_rom_bank_address(
    HPEmuMachine *machine,
    uint32_t address
) {
    if (machine == NULL) {
        return HPEmuStatusInvalidArgument;
    }
    if (machine->profile.modelCode != 'Q') {
        return HPEmuStatusNotImplemented;
    }

    machine->romBankAddress = address & HPEmuSaturnAddressMask;
    return HPEmuStatusOK;
}

HPEmuStatus hpemu_machine_fetch_rom_nibbles(
    const HPEmuMachine *machine,
    uint32_t address,
    uint8_t *destination,
    size_t count
) {
    if (machine == NULL || destination == NULL) {
        return HPEmuStatusInvalidArgument;
    }
    if (machine->romNibbles == NULL) {
        return HPEmuStatusROMNotLoaded;
    }
    if (machine->profile.modelCode != 'Q') {
        return HPEmuStatusNotImplemented;
    }

    const uint32_t latch = (machine->romBankAddress >> 1) & 0x3F;
    uint32_t currentAddress = address & HPEmuSaturnAddressMask;
    for (size_t index = 0; index < count; ++index) {
        const size_t bank = (currentAddress & HPEmuHP50gROMViewSelectBit) != 0
            ? (size_t)(latch & 0x0F)
            : (size_t)(latch >> 4);
        const size_t bankOffset =
            (size_t)(currentAddress & (HPEmuHP50gROMBankNibbleCount - 1));
        const size_t romIndex =
            (bank * HPEmuHP50gROMBankNibbleCount + bankOffset) &
            (machine->romNibbleCount - 1);
        destination[index] = machine->romNibbles[romIndex];
        currentAddress = (currentAddress + 1) & HPEmuSaturnAddressMask;
    }

    return HPEmuStatusOK;
}

HPEmuStatus hpemu_machine_step(
    HPEmuMachine *machine,
    HPEmuStepResult *result
) {
    if (machine == NULL || result == NULL) {
        return HPEmuStatusInvalidArgument;
    }

    memset(result, 0, sizeof(*result));
    if (machine->romNibbles == NULL) {
        return HPEmuStatusROMNotLoaded;
    }
    if (machine->profile.modelCode != 'Q') {
        return HPEmuStatusNotImplemented;
    }

    const HPEmuCPUState cpuBefore = machine->cpu;
    const HPEmuMemoryConfigurationState memoryConfigurationBefore =
        machine->memoryConfiguration;
    const uint32_t romBankAddressBefore = machine->romBankAddress;
    uint8_t instructionWindow[HPEmuMaximumInstructionNibbleCount];
    const uint32_t programCounter =
        machine->cpu.programCounter & HPEmuSaturnAddressMask;
    HPEmuStatus status = hpemu_machine_fetch_rom_nibbles(
        machine,
        programCounter,
        instructionWindow,
        HPEmuMaximumInstructionNibbleCount
    );
    if (status != HPEmuStatusOK) {
        return status;
    }

    result->programCounter = programCounter;
    result->opcodePrefix = instructionWindow[0];
    result->fetchedNibbleCount = HPEmuMaximumInstructionNibbleCount;

    status = hpemu_machine_dispatch_instruction(
        machine,
        instructionWindow,
        result
    );
    if (status != HPEmuStatusOK) {
        machine->cpu = cpuBefore;
        machine->memoryConfiguration = memoryConfigurationBefore;
        machine->romBankAddress = romBankAddressBefore;
        result->cycleDelta = 0;
        result->instructionNibbleCount = 0;
        return status;
    }

    result->cycleDelta = machine->cpu.cycles - cpuBefore.cycles;
    return HPEmuStatusOK;
}

size_t hpemu_machine_lcd_pixel_count(const HPEmuMachine *machine) {
    return machine == NULL ? 0 : machine->lcdPixelCount;
}

HPEmuStatus hpemu_machine_copy_lcd(
    const HPEmuMachine *machine,
    uint8_t *destination,
    size_t destinationCount
) {
    if (machine == NULL || destination == NULL) {
        return HPEmuStatusInvalidArgument;
    }
    if (destinationCount < machine->lcdPixelCount) {
        return HPEmuStatusBufferTooSmall;
    }

    memcpy(destination, machine->lcdPixels, machine->lcdPixelCount);
    return HPEmuStatusOK;
}
