/*
 * Host-directory-backed virtual SD card.
 *
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#include "LegacySDCard.h"

#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <unistd.h>

#define HPEMU48_SD_MARKER ".mac50g-sd-card"

HPEmu48SDCard gSDCard;

static int hpemu48_sd_result_from_errno(int error)
{
    switch (error) {
    case ENOENT:
        return HPEmu48SDResultNotFound;
    case EACCES:
    case EROFS:
        return HPEmu48SDResultReadOnly;
    case EINVAL:
    case ENAMETOOLONG:
    case ENOTDIR:
    case ELOOP:
        return HPEmu48SDResultInvalidPath;
    default:
        return HPEmu48SDResultIO;
    }
}

static int hpemu48_sd_normalize_path(
    const char *input,
    char output[HPEMU48_SD_PATH_CAPACITY]
)
{
    size_t inputIndex = 0;
    size_t outputIndex = 0;
    size_t componentStart = 0;

    if (input == NULL || input[0] == '\0' || input[0] == '/' ||
        input[0] == '\\') {
        return HPEmu48SDResultInvalidPath;
    }

    for (;;) {
        const unsigned char character = (unsigned char)input[inputIndex++];
        const BOOL isSeparator = character == '/' || character == '\\';

        if (character == ':' || (character != '\0' && character < 0x20)) {
            return HPEmu48SDResultInvalidPath;
        }
        if (!isSeparator && character != '\0') {
            if (outputIndex + 1 >= HPEMU48_SD_PATH_CAPACITY) {
                return HPEmu48SDResultInvalidPath;
            }
            output[outputIndex++] = (char)character;
            continue;
        }

        const size_t componentLength = outputIndex - componentStart;
        if (componentLength == 0 ||
            (componentLength == 1 && output[componentStart] == '.') ||
            (componentLength == 2 && output[componentStart] == '.' &&
             output[componentStart + 1] == '.') ||
            (componentLength == strlen(HPEMU48_SD_MARKER) &&
             memcmp(
                 output + componentStart,
                 HPEMU48_SD_MARKER,
                 componentLength
             ) == 0)) {
            return HPEmu48SDResultInvalidPath;
        }
        if (character == '\0') {
            output[outputIndex] = '\0';
            return HPEmu48SDResultOK;
        }

        output[outputIndex++] = '/';
        componentStart = outputIndex;
    }
}

static int hpemu48_sd_open_parent(
    const char *relativePath,
    BOOL createDirectories,
    int *outParentFD,
    char outLeaf[HPEMU48_SD_PATH_CAPACITY]
)
{
    char normalized[HPEMU48_SD_PATH_CAPACITY];
    char *separator;
    char *component;
    char *savePointer = NULL;
    int directoryFD;
    int result = hpemu48_sd_normalize_path(relativePath, normalized);

    if (result != HPEmu48SDResultOK) {
        return result;
    }
    if (!hpemu48_sd_is_mounted()) {
        return HPEmu48SDResultNoCard;
    }

    separator = strrchr(normalized, '/');
    if (separator == NULL) {
        snprintf(outLeaf, HPEMU48_SD_PATH_CAPACITY, "%s", normalized);
        directoryFD = dup(gSDCard.rootFD);
        if (directoryFD < 0) {
            return hpemu48_sd_result_from_errno(errno);
        }
        *outParentFD = directoryFD;
        return HPEmu48SDResultOK;
    }

    *separator = '\0';
    snprintf(outLeaf, HPEMU48_SD_PATH_CAPACITY, "%s", separator + 1);
    directoryFD = dup(gSDCard.rootFD);
    if (directoryFD < 0) {
        return hpemu48_sd_result_from_errno(errno);
    }

    for (component = strtok_r(normalized, "/", &savePointer);
         component != NULL;
         component = strtok_r(NULL, "/", &savePointer)) {
        int nextFD = openat(
            directoryFD,
            component,
            O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW
        );
        if (nextFD < 0 && createDirectories && errno == ENOENT) {
            if (mkdirat(directoryFD, component, 0755) != 0 && errno != EEXIST) {
                result = hpemu48_sd_result_from_errno(errno);
                close(directoryFD);
                return result;
            }
            nextFD = openat(
                directoryFD,
                component,
                O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW
            );
        }
        if (nextFD < 0) {
            result = hpemu48_sd_result_from_errno(errno);
            close(directoryFD);
            return result;
        }
        close(directoryFD);
        directoryFD = nextFD;
    }

    *outParentFD = directoryFD;
    return HPEmu48SDResultOK;
}

void hpemu48_sd_init(void)
{
    gSDCard.state = HPEmu48SDCardStateEjected;
    gSDCard.rootFD = -1;
    gSDCard.writeProtected = FALSE;
    memset(gSDCard.mountPath, 0, sizeof(gSDCard.mountPath));
    memset(gSDCard.preparedPath, 0, sizeof(gSDCard.preparedPath));
}

void hpemu48_sd_deinit(void)
{
    hpemu48_sd_unmount();
}

int hpemu48_sd_mount(const char *path)
{
    struct stat status;
    char resolvedPath[HPEMU48_SD_PATH_CAPACITY];
    int rootFD;

    if (path == NULL || path[0] == '\0' ||
        realpath(path, resolvedPath) == NULL) {
        return HPEmu48SDResultInvalidPath;
    }

    rootFD = open(
        resolvedPath,
        O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW
    );
    if (rootFD < 0 || fstat(rootFD, &status) != 0 || !S_ISDIR(status.st_mode)) {
        if (rootFD >= 0) {
            close(rootFD);
        }
        return HPEmu48SDResultInvalidPath;
    }

    hpemu48_sd_unmount();
    gSDCard.state = HPEmu48SDCardStateMounted;
    gSDCard.rootFD = rootFD;
    gSDCard.writeProtected =
        faccessat(rootFD, ".", W_OK, 0) != 0 ? TRUE : FALSE;
    snprintf(gSDCard.mountPath, sizeof(gSDCard.mountPath), "%s", resolvedPath);
    return HPEmu48SDResultOK;
}

void hpemu48_sd_unmount(void)
{
    if (gSDCard.rootFD >= 0) {
        close(gSDCard.rootFD);
    }
    hpemu48_sd_init();
}

BOOL hpemu48_sd_is_mounted(void)
{
    return gSDCard.state == HPEmu48SDCardStateMounted &&
        gSDCard.rootFD >= 0;
}

BOOL hpemu48_sd_is_write_protected(void)
{
    return hpemu48_sd_is_mounted() && gSDCard.writeProtected;
}

int hpemu48_sd_create_card_directory(const char *path)
{
    int directoryFD;
    int markerFD;

    if (path == NULL || path[0] == '\0' || mkdir(path, 0755) != 0) {
        return HPEmu48SDResultInvalidPath;
    }
    directoryFD = open(path, O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW);
    if (directoryFD < 0) {
        return hpemu48_sd_result_from_errno(errno);
    }
    markerFD = openat(
        directoryFD,
        HPEMU48_SD_MARKER,
        O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC | O_NOFOLLOW,
        0644
    );
    if (markerFD < 0) {
        close(directoryFD);
        return hpemu48_sd_result_from_errno(errno);
    }
    close(markerFD);
    close(directoryFD);
    return HPEmu48SDResultOK;
}

uint64_t hpemu48_sd_total_bytes(void)
{
    struct statvfs statistics;
    if (!hpemu48_sd_is_mounted() ||
        fstatvfs(gSDCard.rootFD, &statistics) != 0) {
        return 0;
    }
    return (uint64_t)statistics.f_blocks * statistics.f_frsize;
}

uint64_t hpemu48_sd_free_bytes(void)
{
    struct statvfs statistics;
    if (!hpemu48_sd_is_mounted() ||
        fstatvfs(gSDCard.rootFD, &statistics) != 0) {
        return 0;
    }
    return (uint64_t)statistics.f_bavail * statistics.f_frsize;
}

int hpemu48_sd_probe_path(const char *relativePath, BOOL *outIsDirectory)
{
    struct stat status;
    char leaf[HPEMU48_SD_PATH_CAPACITY];
    int parentFD;
    int result;

    if (outIsDirectory == NULL) {
        return HPEmu48SDResultInvalidPath;
    }
    result = hpemu48_sd_open_parent(
        relativePath, FALSE, &parentFD, leaf
    );
    if (result != HPEmu48SDResultOK) {
        return result;
    }
    if (fstatat(parentFD, leaf, &status, AT_SYMLINK_NOFOLLOW) != 0) {
        result = hpemu48_sd_result_from_errno(errno);
    } else if (S_ISDIR(status.st_mode)) {
        *outIsDirectory = TRUE;
        result = HPEmu48SDResultOK;
    } else if (S_ISREG(status.st_mode)) {
        *outIsDirectory = FALSE;
        result = HPEmu48SDResultOK;
    } else {
        result = HPEmu48SDResultInvalidPath;
    }
    close(parentFD);
    return result;
}

int hpemu48_sd_set_prepared_path(const char *relativePath)
{
    char normalized[HPEMU48_SD_PATH_CAPACITY];
    const int result = hpemu48_sd_normalize_path(relativePath, normalized);

    if (result != HPEmu48SDResultOK) {
        return result;
    }
    snprintf(
        gSDCard.preparedPath,
        sizeof(gSDCard.preparedPath),
        "%s",
        normalized
    );
    return HPEmu48SDResultOK;
}

const char *hpemu48_sd_prepared_path(void)
{
    return gSDCard.preparedPath;
}

static int hpemu48_sd_empty_directory(int directoryFD, BOOL preserveMarker)
{
    DIR *directory = fdopendir(dup(directoryFD));
    struct dirent *entry;

    if (directory == NULL) {
        return hpemu48_sd_result_from_errno(errno);
    }
    while ((entry = readdir(directory)) != NULL) {
        struct stat status;
        int result;

        if (strcmp(entry->d_name, ".") == 0 ||
            strcmp(entry->d_name, "..") == 0 ||
            (preserveMarker &&
             strcmp(entry->d_name, HPEMU48_SD_MARKER) == 0)) {
            continue;
        }
        if (fstatat(
                directoryFD,
                entry->d_name,
                &status,
                AT_SYMLINK_NOFOLLOW
            ) != 0) {
            result = hpemu48_sd_result_from_errno(errno);
            closedir(directory);
            return result;
        }
        if (S_ISDIR(status.st_mode)) {
            int childFD = openat(
                directoryFD,
                entry->d_name,
                O_RDONLY | O_DIRECTORY | O_CLOEXEC | O_NOFOLLOW
            );
            if (childFD < 0) {
                result = hpemu48_sd_result_from_errno(errno);
                closedir(directory);
                return result;
            }
            result = hpemu48_sd_empty_directory(childFD, FALSE);
            close(childFD);
            if (result != HPEmu48SDResultOK) {
                closedir(directory);
                return result;
            }
            if (unlinkat(directoryFD, entry->d_name, AT_REMOVEDIR) != 0) {
                result = hpemu48_sd_result_from_errno(errno);
                closedir(directory);
                return result;
            }
        } else if (unlinkat(directoryFD, entry->d_name, 0) != 0) {
            result = hpemu48_sd_result_from_errno(errno);
            closedir(directory);
            return result;
        }
    }
    closedir(directory);
    return HPEmu48SDResultOK;
}

int hpemu48_sd_format(void)
{
    struct stat markerStatus;

    if (!hpemu48_sd_is_mounted()) {
        return HPEmu48SDResultNoCard;
    }
    if (hpemu48_sd_is_write_protected()) {
        return HPEmu48SDResultReadOnly;
    }
    if (fstatat(
            gSDCard.rootFD,
            HPEMU48_SD_MARKER,
            &markerStatus,
            AT_SYMLINK_NOFOLLOW
        ) != 0 ||
        !S_ISREG(markerStatus.st_mode)) {
        return HPEmu48SDResultInvalidPath;
    }
    memset(gSDCard.preparedPath, 0, sizeof(gSDCard.preparedPath));
    return hpemu48_sd_empty_directory(gSDCard.rootFD, TRUE);
}

int hpemu48_sd_stat_file(const char *relativePath, uint64_t *outSize)
{
    struct stat status;
    char leaf[HPEMU48_SD_PATH_CAPACITY];
    int parentFD;
    int result;

    if (outSize == NULL) {
        return HPEmu48SDResultInvalidPath;
    }
    result = hpemu48_sd_open_parent(
        relativePath, FALSE, &parentFD, leaf
    );
    if (result != HPEmu48SDResultOK) {
        return result;
    }
    if (fstatat(parentFD, leaf, &status, AT_SYMLINK_NOFOLLOW) != 0) {
        result = hpemu48_sd_result_from_errno(errno);
    } else if (!S_ISREG(status.st_mode)) {
        result = HPEmu48SDResultInvalidPath;
    } else {
        *outSize = (uint64_t)status.st_size;
        result = HPEmu48SDResultOK;
    }
    close(parentFD);
    return result;
}

int hpemu48_sd_read_file(
    const char *relativePath,
    uint8_t **outBytes,
    size_t *outSize
)
{
    struct stat status;
    char leaf[HPEMU48_SD_PATH_CAPACITY];
    uint8_t *bytes;
    size_t offset = 0;
    int parentFD;
    int fileFD;
    int result;

    if (outBytes == NULL || outSize == NULL) {
        return HPEmu48SDResultInvalidPath;
    }
    *outBytes = NULL;
    *outSize = 0;
    result = hpemu48_sd_open_parent(
        relativePath, FALSE, &parentFD, leaf
    );
    if (result != HPEmu48SDResultOK) {
        return result;
    }
    fileFD = openat(parentFD, leaf, O_RDONLY | O_CLOEXEC | O_NOFOLLOW);
    close(parentFD);
    if (fileFD < 0) {
        return hpemu48_sd_result_from_errno(errno);
    }
    if (fstat(fileFD, &status) != 0 || !S_ISREG(status.st_mode) ||
        status.st_size < 0 || (uint64_t)status.st_size > SIZE_MAX) {
        close(fileFD);
        return HPEmu48SDResultIO;
    }

    bytes = malloc(status.st_size == 0 ? 1 : (size_t)status.st_size);
    if (bytes == NULL) {
        close(fileFD);
        return HPEmu48SDResultIO;
    }
    while (offset < (size_t)status.st_size) {
        const ssize_t count = read(
            fileFD, bytes + offset, (size_t)status.st_size - offset
        );
        if (count <= 0) {
            free(bytes);
            close(fileFD);
            return HPEmu48SDResultIO;
        }
        offset += (size_t)count;
    }
    close(fileFD);
    *outBytes = bytes;
    *outSize = (size_t)status.st_size;
    return HPEmu48SDResultOK;
}

int hpemu48_sd_write_file(
    const char *relativePath,
    const uint8_t *bytes,
    size_t size
)
{
    char leaf[HPEMU48_SD_PATH_CAPACITY];
    size_t offset = 0;
    int parentFD;
    int fileFD;
    int result;

    if ((bytes == NULL && size != 0) || hpemu48_sd_is_write_protected()) {
        return HPEmu48SDResultReadOnly;
    }
    result = hpemu48_sd_open_parent(
        relativePath, TRUE, &parentFD, leaf
    );
    if (result != HPEmu48SDResultOK) {
        return result;
    }
    fileFD = openat(
        parentFD,
        leaf,
        O_WRONLY | O_CREAT | O_TRUNC | O_CLOEXEC | O_NOFOLLOW,
        0644
    );
    close(parentFD);
    if (fileFD < 0) {
        return hpemu48_sd_result_from_errno(errno);
    }
    while (offset < size) {
        const ssize_t count = write(fileFD, bytes + offset, size - offset);
        if (count <= 0) {
            close(fileFD);
            return hpemu48_sd_result_from_errno(errno);
        }
        offset += (size_t)count;
    }
    if (close(fileFD) != 0) {
        return hpemu48_sd_result_from_errno(errno);
    }
    return HPEmu48SDResultOK;
}

int hpemu48_sd_delete_file(const char *relativePath)
{
    char leaf[HPEMU48_SD_PATH_CAPACITY];
    int parentFD;
    int result;

    if (hpemu48_sd_is_write_protected()) {
        return HPEmu48SDResultReadOnly;
    }
    result = hpemu48_sd_open_parent(
        relativePath, FALSE, &parentFD, leaf
    );
    if (result != HPEmu48SDResultOK) {
        return result;
    }
    if (unlinkat(parentFD, leaf, 0) != 0) {
        result = hpemu48_sd_result_from_errno(errno);
    } else {
        result = HPEmu48SDResultOK;
    }
    close(parentFD);
    return result;
}
