/*
 * Host-directory-backed virtual SD card for the HP 50g BUSCC interface.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#ifndef HP_EMU48_LEGACY_SD_CARD_H
#define HP_EMU48_LEGACY_SD_CARD_H

#include "Emu48LegacyCompat.h"

#include <stddef.h>
#include <stdint.h>

#define HPEMU48_SD_PATH_CAPACITY 1024

typedef enum {
    HPEmu48SDCardStateEjected = 0,
    HPEmu48SDCardStateMounted = 1,
} HPEmu48SDCardState;

typedef enum {
    HPEmu48SDResultOK = 0,
    HPEmu48SDResultNotFound = -1,
    HPEmu48SDResultIO = -2,
    HPEmu48SDResultReadOnly = -3,
    HPEmu48SDResultInvalidPath = -9,
    HPEmu48SDResultNoCard = -200,
} HPEmu48SDResult;

typedef struct {
    HPEmu48SDCardState state;
    int rootFD;
    BOOL writeProtected;
    char mountPath[HPEMU48_SD_PATH_CAPACITY];
    char preparedPath[HPEMU48_SD_PATH_CAPACITY];
} HPEmu48SDCard;

extern HPEmu48SDCard gSDCard;

void hpemu48_sd_init(void);
void hpemu48_sd_deinit(void);

/* Mount an existing host directory as Port 3. */
int hpemu48_sd_mount(const char *path);
void hpemu48_sd_unmount(void);
BOOL hpemu48_sd_is_mounted(void);
BOOL hpemu48_sd_is_write_protected(void);

/* Create a dedicated virtual-card directory with a safety marker. */
int hpemu48_sd_create_card_directory(const char *path);

/* Capacity is the containing host volume's capacity. */
uint64_t hpemu48_sd_total_bytes(void);
uint64_t hpemu48_sd_free_bytes(void);
int hpemu48_sd_probe_path(const char *relativePath, BOOL *outIsDirectory);
int hpemu48_sd_set_prepared_path(const char *relativePath);
const char *hpemu48_sd_prepared_path(void);
int hpemu48_sd_format(void);

/*
 * File-level operations used by ACCESSSD. Relative paths are normalized and
 * resolved beneath the mounted root; absolute paths, "."/".." and symlinked
 * path components are rejected.
 */
int hpemu48_sd_stat_file(const char *relativePath, uint64_t *outSize);
int hpemu48_sd_read_file(
    const char *relativePath,
    uint8_t **outBytes,
    size_t *outSize
);
int hpemu48_sd_write_file(
    const char *relativePath,
    const uint8_t *bytes,
    size_t size
);
int hpemu48_sd_delete_file(const char *relativePath);

#endif /* HP_EMU48_LEGACY_SD_CARD_H */
