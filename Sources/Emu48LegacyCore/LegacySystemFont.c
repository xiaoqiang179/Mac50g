/*
 * HP 50g ROM 2.15 system-font extraction. The font object layout follows
 * the Q-series Type 30 object format; all addresses were verified against
 * the packed rom.49g image through LegacyMemoryBus's bank mapper.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#include "Emu48LegacyCompat.h"
#include "Emu48LegacyCore.h"

#include <string.h>

enum {
    HPEmu48SystemFontProlog = 0x02BCC,
    HPEmu48SystemFontObjectLength = 0x0101D,
    HPEmu48SystemFontBankSelectAddress = 0x00006,
    HPEmu48SystemFontHeaderNibbleCount = 0x22,
    HPEmu48SystemFontGlyphNibbleCount = 16,
    HPEmu48SystemFontNameLength = 8
};

enum {
    HPEmu48MiniFontProlog = 0x026FE,
    HPEmu48MiniFontObjectLength = 0x00607,
    HPEmu48MiniFontBankSelectAddress = 0x00006,
    HPEmu48MiniFontObjectAddress = 0x40731,
    HPEmu48MiniFontHeaderNibbleCount = 12,
    HPEmu48MiniFontIdentifier = 0
};

typedef struct HPEmu48SystemFontLocation {
    BYTE height;
    DWORD objectAddress;
} HPEmu48SystemFontLocation;

static const HPEmu48SystemFontLocation gSystemFontLocations[] = {
    { 6, 0x42DA4 },
    { 7, 0x41D73 },
    { 8, 0x40D42 }
};

static DWORD hpemu48_pack_font_nibbles(const BYTE *nibbles, size_t count) {
    DWORD value = 0;
    for (size_t index = 0; index < count; ++index) {
        value |= (DWORD)nibbles[index] << (index * 4);
    }
    return value;
}

static const HPEmu48SystemFontLocation *hpemu48_system_font_location(
    BYTE height
) {
    for (size_t index = 0;
         index < sizeof(gSystemFontLocations) / sizeof(gSystemFontLocations[0]);
         ++index) {
        if (gSystemFontLocations[index].height == height) {
            return &gSystemFontLocations[index];
        }
    }
    return NULL;
}

static BOOL hpemu48_system_font_header_is_valid(
    const BYTE *header,
    BYTE height
) {
    static const char expectedName[] = "SYSTEM 0";
    if (hpemu48_pack_font_nibbles(header, 5) != HPEmu48SystemFontProlog ||
        hpemu48_pack_font_nibbles(header + 5, 5) !=
            HPEmu48SystemFontObjectLength ||
        hpemu48_pack_font_nibbles(header + 10, 2) != height ||
        hpemu48_pack_font_nibbles(header + 12, 2) != 0 ||
        hpemu48_pack_font_nibbles(header + 14, 2) !=
            HPEmu48SystemFontNameLength ||
        hpemu48_pack_font_nibbles(header + 32, 2) !=
            HPEmu48SystemFontNameLength) {
        return FALSE;
    }
    for (size_t index = 0; index < HPEmu48SystemFontNameLength; ++index) {
        BYTE expected = (BYTE)expectedName[index];
        if (index == HPEmu48SystemFontNameLength - 1) {
            expected = (BYTE)('0' + height);
        }
        if (hpemu48_pack_font_nibbles(header + 16 + index * 2, 2) !=
            expected) {
            return FALSE;
        }
    }
    return TRUE;
}

HPEmu48LegacyStatus hpemu48_legacy_extract_hp50g_system_font(
    uint8_t height,
    uint8_t *rowBytes,
    size_t capacity,
    HPEmu48LegacySystemFontInfo *info
) {
    const HPEmu48SystemFontLocation *location =
        hpemu48_system_font_location(height);
    if (location == NULL || rowBytes == NULL || info == NULL) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    if (capacity < HPEmu48LegacySystemFontByteCount) {
        return HPEmu48LegacyStatusBufferTooSmall;
    }

    BYTE header[HPEmu48SystemFontHeaderNibbleCount];
    HPEmu48LegacyStatus status = hpemu48_legacy_copy_rom_nibbles(
        HPEmu48SystemFontBankSelectAddress,
        location->objectAddress,
        header,
        sizeof(header)
    );
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }
    if (!hpemu48_system_font_header_is_valid(header, height)) {
        return HPEmu48LegacyStatusMalformedObject;
    }

    const DWORD glyphAddress =
        location->objectAddress + HPEmu48SystemFontHeaderNibbleCount;
    BYTE glyphNibbles[HPEmu48SystemFontGlyphNibbleCount];
    for (size_t code = 0; code < HPEmu48LegacySystemFontGlyphCount; ++code) {
        status = hpemu48_legacy_copy_rom_nibbles(
            HPEmu48SystemFontBankSelectAddress,
            glyphAddress + (DWORD)(code * HPEmu48SystemFontGlyphNibbleCount),
            glyphNibbles,
            sizeof(glyphNibbles)
        );
        if (status != HPEmu48LegacyStatusOK) {
            return status;
        }
        for (size_t row = 0; row < HPEmu48LegacySystemFontRowCount; ++row) {
            rowBytes[code * HPEmu48LegacySystemFontRowCount + row] =
                (BYTE)(glyphNibbles[row * 2] |
                    (glyphNibbles[row * 2 + 1] << 4));
        }
    }

    HPEmu48LegacyROMAddress objectLocation;
    HPEmu48LegacyROMAddress glyphLocation;
    status = hpemu48_legacy_resolve_rom_address(
        HPEmu48SystemFontBankSelectAddress,
        location->objectAddress,
        &objectLocation
    );
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }
    status = hpemu48_legacy_resolve_rom_address(
        HPEmu48SystemFontBankSelectAddress,
        glyphAddress,
        &glyphLocation
    );
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }

    memset(info, 0, sizeof(*info));
    info->bankSelectAddress = HPEmu48SystemFontBankSelectAddress;
    info->objectSaturnAddress = location->objectAddress;
    info->glyphSaturnAddress = glyphAddress;
    info->objectExpandedNibbleOffset = objectLocation.expandedNibbleOffset;
    info->objectPackedByteOffset = objectLocation.packedByteOffset;
    info->glyphExpandedNibbleOffset = glyphLocation.expandedNibbleOffset;
    info->glyphPackedByteOffset = glyphLocation.packedByteOffset;
    info->physicalBank = objectLocation.physicalBank;
    info->objectPackedHighNibble = objectLocation.packedHighNibble;
    info->glyphPackedHighNibble = glyphLocation.packedHighNibble;
    info->height = height;
    info->width = HPEmu48LegacySystemFontVisibleWidth;
    info->slotWidth = HPEmu48LegacySystemFontSlotWidth;
    info->rowCount = HPEmu48LegacySystemFontRowCount;
    info->identifier = 0;
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_extract_hp50g_minifont(
    uint8_t *rowBytes,
    size_t capacity,
    HPEmu48LegacySystemFontInfo *info
) {
    if (rowBytes == NULL || info == NULL) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    if (capacity < HPEmu48LegacyMiniFontByteCount) {
        return HPEmu48LegacyStatusBufferTooSmall;
    }

    BYTE header[HPEmu48MiniFontHeaderNibbleCount];
    HPEmu48LegacyStatus status = hpemu48_legacy_copy_rom_nibbles(
        HPEmu48MiniFontBankSelectAddress,
        HPEmu48MiniFontObjectAddress,
        header,
        sizeof(header)
    );
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }
    if (hpemu48_pack_font_nibbles(header, 5) != HPEmu48MiniFontProlog ||
        hpemu48_pack_font_nibbles(header + 5, 5) !=
            HPEmu48MiniFontObjectLength ||
        hpemu48_pack_font_nibbles(header + 10, 2) !=
            HPEmu48MiniFontIdentifier) {
        return HPEmu48LegacyStatusMalformedObject;
    }

    const DWORD glyphAddress =
        HPEmu48MiniFontObjectAddress + HPEmu48MiniFontHeaderNibbleCount;
    status = hpemu48_legacy_copy_rom_nibbles(
        HPEmu48MiniFontBankSelectAddress,
        glyphAddress,
        rowBytes,
        HPEmu48LegacyMiniFontByteCount
    );
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }
    for (size_t index = 0; index < HPEmu48LegacyMiniFontByteCount; ++index) {
        rowBytes[index] &= 0x0F;
    }

    HPEmu48LegacyROMAddress objectLocation;
    HPEmu48LegacyROMAddress glyphLocation;
    status = hpemu48_legacy_resolve_rom_address(
        HPEmu48MiniFontBankSelectAddress,
        HPEmu48MiniFontObjectAddress,
        &objectLocation
    );
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }
    status = hpemu48_legacy_resolve_rom_address(
        HPEmu48MiniFontBankSelectAddress,
        glyphAddress,
        &glyphLocation
    );
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }

    memset(info, 0, sizeof(*info));
    info->bankSelectAddress = HPEmu48MiniFontBankSelectAddress;
    info->objectSaturnAddress = HPEmu48MiniFontObjectAddress;
    info->glyphSaturnAddress = glyphAddress;
    info->objectExpandedNibbleOffset = objectLocation.expandedNibbleOffset;
    info->objectPackedByteOffset = objectLocation.packedByteOffset;
    info->glyphExpandedNibbleOffset = glyphLocation.expandedNibbleOffset;
    info->glyphPackedByteOffset = glyphLocation.packedByteOffset;
    info->physicalBank = objectLocation.physicalBank;
    info->objectPackedHighNibble = objectLocation.packedHighNibble;
    info->glyphPackedHighNibble = glyphLocation.packedHighNibble;
    info->height = HPEmu48LegacyMiniFontRowCount;
    info->width = HPEmu48LegacyMiniFontWidth;
    info->slotWidth = HPEmu48LegacyMiniFontWidth;
    info->rowCount = HPEmu48LegacyMiniFontRowCount;
    info->identifier = HPEmu48MiniFontIdentifier;
    return HPEmu48LegacyStatusOK;
}
