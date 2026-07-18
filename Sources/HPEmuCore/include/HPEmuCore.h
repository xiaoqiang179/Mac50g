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
bool hpemu_machine_has_rom(const HPEmuMachine *machine);
size_t hpemu_machine_rom_nibble_count(const HPEmuMachine *machine);
HPEmuStatus hpemu_machine_rom_nibble_at(
    const HPEmuMachine *machine,
    size_t index,
    uint8_t *value
);

size_t hpemu_machine_lcd_pixel_count(const HPEmuMachine *machine);
HPEmuStatus hpemu_machine_copy_lcd(
    const HPEmuMachine *machine,
    uint8_t *destination,
    size_t destinationCount
);

#ifdef __cplusplus
}
#endif

#endif
