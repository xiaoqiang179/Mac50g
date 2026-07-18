#include "HPEmuCore.h"

#include <stdlib.h>
#include <string.h>

struct HPEmuMachine {
    HPEmuDeviceProfile profile;
    HPEmuCPUState cpu;
    uint8_t *romNibbles;
    size_t romNibbleCount;
    uint8_t *lcdPixels;
    size_t lcdPixelCount;
};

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
