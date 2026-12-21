/*
 * RPL system-memory helpers adapted from Emu48 Plus RPL.C and MOPS.C.
 * Copyright (C) 1995 Sebastien Carlier
 * The Win32 garbage-collection execution loop is intentionally not part of
 * this no-GC helper; Apple CREATETEMP calls the upstream routine with FALSE.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#include "LegacyRPL.h"
#include "Emu48LegacyCore.h"
#include "Legacy/Ops.h"

#include <stdint.h>
#include <stdio.h>

/* RPL.C: the ordinary GX and Q stacks share these two system pointers. */
#define HP_EMU48_GQ_DSKTOP   0x806F8
#define HP_EMU48_GQ_EDITLINE 0x806FD

/* Allocation and stack writes are Q-only. GX has a different AVMEM. */
#define HP_EMU48_Q_TEMPTOP 0x806EE
#define HP_EMU48_Q_RSKTOP  0x806F3
#define HP_EMU48_Q_AVMEM   0x80E9B

#define HP_EMU48_RPL_DOINT      0x02614
#define HP_EMU48_RPL_DOLNGREAL  0x0263A
#define HP_EMU48_RPL_DOLNGCMP   0x02660
#define HP_EMU48_RPL_DOMATRIX   0x02686
#define HP_EMU48_RPL_DOFLASHP   0x026AC
#define HP_EMU48_RPL_DOAPLET    0x026D5
#define HP_EMU48_RPL_DOMINIFONT 0x026FE
#define HP_EMU48_RPL_DOBINT     0x02911
#define HP_EMU48_RPL_DOREAL     0x02933
#define HP_EMU48_RPL_DOEREL     0x02955
#define HP_EMU48_RPL_DOCMP      0x02977
#define HP_EMU48_RPL_DOECMP     0x0299D
#define HP_EMU48_RPL_DOCHAR     0x029BF
#define HP_EMU48_RPL_DOARRY     0x029E8
#define HP_EMU48_RPL_DOLNKARRY  0x02A0A
#define HP_EMU48_RPL_DOCSTR     0x02A2C
#define HP_EMU48_RPL_DOHSTR     0x02A4E
#define HP_EMU48_RPL_DOLIST     0x02A74
#define HP_EMU48_RPL_DORRP      0x02A96
#define HP_EMU48_RPL_DOSYMB     0x02AB8
#define HP_EMU48_RPL_DOEXT      0x02ADA
#define HP_EMU48_RPL_DOTAG      0x02AFC
#define HP_EMU48_RPL_DOGROB     0x02B1E
#define HP_EMU48_RPL_DOLIB      0x02B40
#define HP_EMU48_RPL_DOBAK      0x02B62
#define HP_EMU48_RPL_DOEXT0     0x02B88
#define HP_EMU48_RPL_DOEXT1     0x02BAA
#define HP_EMU48_RPL_DOEXT2     0x02BCC
#define HP_EMU48_RPL_DOEXT3     0x02BEE
#define HP_EMU48_RPL_DOEXT4     0x02C10
#define HP_EMU48_RPL_DOCOL      0x02D9D
#define HP_EMU48_RPL_DOCODE     0x02DCC
#define HP_EMU48_RPL_DOIDNT     0x02E48
#define HP_EMU48_RPL_DOLAM      0x02E6D
#define HP_EMU48_RPL_DOROMP     0x02E92
#define HP_EMU48_RPL_SEMI       0x0312B

enum { HPEmu48RPLMaximumNestingDepth = 256 };
#define HP_EMU48_RPL_MAX_OBJECT_NIBBLES 0x100000

static DWORD hpemu48_rpl_pack_nibbles(const BYTE *nibbles, size_t count)
{
    DWORD value = 0;
    for (size_t index = 0; index < count; ++index) {
        value |= (DWORD)nibbles[index] << (index * 4);
    }
    return value;
}

static BOOL hpemu48_rpl_add_size(size_t left, size_t right, size_t *result)
{
    if (result == NULL || right > SIZE_MAX - left) {
        return FALSE;
    }
    *result = left + right;
    return TRUE;
}

static HPEmu48LegacyStatus hpemu48_rpl_object_size_impl(
    const BYTE *object,
    size_t available,
    size_t nestingDepth,
    size_t *objectSize
)
{
    if (objectSize == NULL || object == NULL || available < 5 ||
        nestingDepth > HPEmu48RPLMaximumNestingDepth) {
        return HPEmu48LegacyStatusMalformedObject;
    }

    const DWORD prolog = hpemu48_rpl_pack_nibbles(object, 5);
    size_t length = 0;
    switch (prolog) {
    case HP_EMU48_RPL_DOFLASHP: length = 12; break;
    case HP_EMU48_RPL_DOBINT:   length = 10; break;
    case HP_EMU48_RPL_DOREAL:   length = 21; break;
    case HP_EMU48_RPL_DOEREL:   length = 26; break;
    case HP_EMU48_RPL_DOCMP:    length = 37; break;
    case HP_EMU48_RPL_DOECMP:   length = 47; break;
    case HP_EMU48_RPL_DOCHAR:   length = 7; break;
    case HP_EMU48_RPL_DOROMP:   length = 11; break;

    case HP_EMU48_RPL_DOMATRIX:
    case HP_EMU48_RPL_DOLIST:
    case HP_EMU48_RPL_DOSYMB:
    case HP_EMU48_RPL_DOEXT:
    case HP_EMU48_RPL_DOCOL: {
        size_t cursor = 5;
        for (;;) {
            size_t childSize = 0;
            if (cursor > available) {
                return HPEmu48LegacyStatusMalformedObject;
            }
            const HPEmu48LegacyStatus status = hpemu48_rpl_object_size_impl(
                object + cursor,
                available - cursor,
                nestingDepth + 1,
                &childSize
            );
            if (status != HPEmu48LegacyStatusOK) {
                return status;
            }
            if (childSize == 0) {
                if (!hpemu48_rpl_add_size(cursor, 5, &length)) {
                    return HPEmu48LegacyStatusMalformedObject;
                }
                break;
            }
            if (!hpemu48_rpl_add_size(cursor, childSize, &cursor)) {
                return HPEmu48LegacyStatusMalformedObject;
            }
        }
        break;
    }

    case HP_EMU48_RPL_SEMI:
        *objectSize = 0;
        return HPEmu48LegacyStatusOK;

    case HP_EMU48_RPL_DOIDNT:
    case HP_EMU48_RPL_DOLAM:
    case HP_EMU48_RPL_DOTAG: {
        if (available < 7) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        const size_t nameLength =
            (size_t)hpemu48_rpl_pack_nibbles(object + 5, 2);
        size_t childOffset = 0;
        if (nameLength > SIZE_MAX / 2 ||
            !hpemu48_rpl_add_size(7, nameLength * 2, &childOffset) ||
            childOffset > available) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        size_t childSize = 0;
        const HPEmu48LegacyStatus status = hpemu48_rpl_object_size_impl(
            object + childOffset,
            available - childOffset,
            nestingDepth + 1,
            &childSize
        );
        if (status != HPEmu48LegacyStatusOK ||
            !hpemu48_rpl_add_size(childOffset, childSize, &length)) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        break;
    }

    case HP_EMU48_RPL_DORRP: {
        if (available < 13) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        const size_t firstOffset =
            (size_t)hpemu48_rpl_pack_nibbles(object + 8, 5);
        if (firstOffset == 0) {
            length = 13;
            break;
        }
        size_t cursor = 0;
        if (!hpemu48_rpl_add_size(8, firstOffset, &cursor) ||
            cursor > available || available - cursor < 2) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        const size_t nameLength =
            (size_t)hpemu48_rpl_pack_nibbles(object + cursor, 2);
        size_t entryPrefix = 0;
        if (nameLength > (SIZE_MAX - 4) / 2 ||
            !hpemu48_rpl_add_size(nameLength * 2, 4, &entryPrefix) ||
            !hpemu48_rpl_add_size(cursor, entryPrefix, &cursor) ||
            cursor > available) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        size_t childSize = 0;
        const HPEmu48LegacyStatus status = hpemu48_rpl_object_size_impl(
            object + cursor,
            available - cursor,
            nestingDepth + 1,
            &childSize
        );
        if (status != HPEmu48LegacyStatusOK ||
            !hpemu48_rpl_add_size(cursor, childSize, &length)) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        break;
    }

    case HP_EMU48_RPL_DOEXT1:
        length = 15;
        break;

    case HP_EMU48_RPL_DOINT:
    case HP_EMU48_RPL_DOAPLET:
    case HP_EMU48_RPL_DOMINIFONT:
    case HP_EMU48_RPL_DOARRY:
    case HP_EMU48_RPL_DOLNKARRY:
    case HP_EMU48_RPL_DOCSTR:
    case HP_EMU48_RPL_DOHSTR:
    case HP_EMU48_RPL_DOGROB:
    case HP_EMU48_RPL_DOLIB:
    case HP_EMU48_RPL_DOBAK:
    case HP_EMU48_RPL_DOEXT0:
    case HP_EMU48_RPL_DOEXT2:
    case HP_EMU48_RPL_DOEXT3:
    case HP_EMU48_RPL_DOEXT4:
    case HP_EMU48_RPL_DOCODE: {
        if (available < 10) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        const size_t payloadLength =
            (size_t)hpemu48_rpl_pack_nibbles(object + 5, 5);
        if (!hpemu48_rpl_add_size(5, payloadLength, &length)) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        break;
    }

    case HP_EMU48_RPL_DOLNGREAL:
    case HP_EMU48_RPL_DOLNGCMP: {
        const size_t fieldCount =
            prolog == HP_EMU48_RPL_DOLNGREAL ? 2 : 4;
        size_t cursor = 5;
        for (size_t index = 0; index < fieldCount; ++index) {
            if (cursor > available || available - cursor < 5) {
                return HPEmu48LegacyStatusMalformedObject;
            }
            const size_t fieldLength =
                (size_t)hpemu48_rpl_pack_nibbles(object + cursor, 5);
            if (!hpemu48_rpl_add_size(cursor, fieldLength, &cursor)) {
                return HPEmu48LegacyStatusMalformedObject;
            }
        }
        length = cursor;
        break;
    }

    default:
        length = 5;
        break;
    }

    if (length > available) {
        return HPEmu48LegacyStatusMalformedObject;
    }
    *objectSize = length;
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_rpl_object_size(
    const uint8_t *nibbles,
    size_t count,
    size_t *objectNibbleCount
)
{
    if (objectNibbleCount == NULL || nibbles == NULL || count == 0) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    *objectNibbleCount = 0;
    for (size_t index = 0; index < count; ++index) {
        if (nibbles[index] > 0x0F) {
            return HPEmu48LegacyStatusInvalidArgument;
        }
    }
    return hpemu48_rpl_object_size_impl(
        nibbles,
        count,
        0,
        objectNibbleCount
    );
}

static DWORD hpemu48_rpl_core_add(DWORD base, size_t offset)
{
    return (DWORD)((base + offset) & 0xFFFFF);
}

static DWORD hpemu48_rpl_core_pack(DWORD address, size_t count)
{
    BYTE nibbles[5];
    Npeek(nibbles, address, (UINT)count);
    return hpemu48_rpl_pack_nibbles(nibbles, count);
}

/*
 * Walk one object in core memory (via Npeek) and report its nibble count,
 * mirroring hpemu48_rpl_object_size_impl for addresses instead of a caller
 * buffer. A hard nibble bound plus the nesting limit keeps corrupt stack
 * pointers from running away.
 */
static HPEmu48LegacyStatus hpemu48_rpl_core_object_size(
    DWORD address,
    size_t nestingDepth,
    size_t *objectSize
)
{
    if (objectSize == NULL || nestingDepth > HPEmu48RPLMaximumNestingDepth) {
        return HPEmu48LegacyStatusMalformedObject;
    }

    const DWORD prolog = hpemu48_rpl_core_pack(address, 5);
    /* RPL_SkipOb: on GX, HP49-only prologs are single five-nibble words. */
    if (cCurrentRomType == 'G') {
        switch (prolog) {
        case HP_EMU48_RPL_DOINT:
        case HP_EMU48_RPL_DOLNGREAL:
        case HP_EMU48_RPL_DOLNGCMP:
        case HP_EMU48_RPL_DOMATRIX:
        case HP_EMU48_RPL_DOFLASHP:
        case HP_EMU48_RPL_DOAPLET:
        case HP_EMU48_RPL_DOMINIFONT:
            *objectSize = 5;
            return HPEmu48LegacyStatusOK;
        }
    }
    size_t length = 0;
    switch (prolog) {
    case HP_EMU48_RPL_DOFLASHP: length = 12; break;
    case HP_EMU48_RPL_DOBINT:   length = 10; break;
    case HP_EMU48_RPL_DOREAL:   length = 21; break;
    case HP_EMU48_RPL_DOEREL:   length = 26; break;
    case HP_EMU48_RPL_DOCMP:    length = 37; break;
    case HP_EMU48_RPL_DOECMP:   length = 47; break;
    case HP_EMU48_RPL_DOCHAR:   length = 7; break;
    case HP_EMU48_RPL_DOROMP:   length = 11; break;

    case HP_EMU48_RPL_DOMATRIX:
    case HP_EMU48_RPL_DOLIST:
    case HP_EMU48_RPL_DOSYMB:
    case HP_EMU48_RPL_DOEXT:
    case HP_EMU48_RPL_DOCOL: {
        size_t cursor = 5;
        for (;;) {
            size_t childSize = 0;
            if (cursor > HP_EMU48_RPL_MAX_OBJECT_NIBBLES) {
                return HPEmu48LegacyStatusMalformedObject;
            }
            const HPEmu48LegacyStatus status = hpemu48_rpl_core_object_size(
                hpemu48_rpl_core_add(address, cursor),
                nestingDepth + 1,
                &childSize
            );
            if (status != HPEmu48LegacyStatusOK) {
                return status;
            }
            if (childSize == 0) {
                if (!hpemu48_rpl_add_size(cursor, 5, &length)) {
                    return HPEmu48LegacyStatusMalformedObject;
                }
                break;
            }
            if (!hpemu48_rpl_add_size(cursor, childSize, &cursor)) {
                return HPEmu48LegacyStatusMalformedObject;
            }
        }
        break;
    }

    case HP_EMU48_RPL_SEMI:
        *objectSize = 0;
        return HPEmu48LegacyStatusOK;

    case HP_EMU48_RPL_DOIDNT:
    case HP_EMU48_RPL_DOLAM:
    case HP_EMU48_RPL_DOTAG: {
        const size_t nameLength = (size_t)hpemu48_rpl_core_pack(
            hpemu48_rpl_core_add(address, 5), 2);
        size_t childOffset = 0;
        if (nameLength > SIZE_MAX / 2 ||
            !hpemu48_rpl_add_size(7, nameLength * 2, &childOffset)) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        size_t childSize = 0;
        const HPEmu48LegacyStatus status = hpemu48_rpl_core_object_size(
            hpemu48_rpl_core_add(address, childOffset),
            nestingDepth + 1,
            &childSize
        );
        if (status != HPEmu48LegacyStatusOK ||
            !hpemu48_rpl_add_size(childOffset, childSize, &length)) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        break;
    }

    case HP_EMU48_RPL_DORRP: {
        const size_t firstOffset = (size_t)hpemu48_rpl_core_pack(
            hpemu48_rpl_core_add(address, 8), 5);
        if (firstOffset == 0) {
            length = 13;
            break;
        }
        size_t cursor = 0;
        if (!hpemu48_rpl_add_size(8, firstOffset, &cursor)) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        const size_t nameLength = (size_t)hpemu48_rpl_core_pack(
            hpemu48_rpl_core_add(address, cursor), 2);
        size_t entryPrefix = 0;
        if (nameLength > (SIZE_MAX - 4) / 2 ||
            !hpemu48_rpl_add_size(nameLength * 2, 4, &entryPrefix) ||
            !hpemu48_rpl_add_size(cursor, entryPrefix, &cursor)) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        size_t childSize = 0;
        const HPEmu48LegacyStatus status = hpemu48_rpl_core_object_size(
            hpemu48_rpl_core_add(address, cursor),
            nestingDepth + 1,
            &childSize
        );
        if (status != HPEmu48LegacyStatusOK ||
            !hpemu48_rpl_add_size(cursor, childSize, &length)) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        break;
    }

    case HP_EMU48_RPL_DOEXT1:
        length = 15;
        break;

    case HP_EMU48_RPL_DOINT:
    case HP_EMU48_RPL_DOAPLET:
    case HP_EMU48_RPL_DOMINIFONT:
    case HP_EMU48_RPL_DOARRY:
    case HP_EMU48_RPL_DOLNKARRY:
    case HP_EMU48_RPL_DOCSTR:
    case HP_EMU48_RPL_DOHSTR:
    case HP_EMU48_RPL_DOGROB:
    case HP_EMU48_RPL_DOLIB:
    case HP_EMU48_RPL_DOBAK:
    case HP_EMU48_RPL_DOEXT0:
    case HP_EMU48_RPL_DOEXT2:
    case HP_EMU48_RPL_DOEXT3:
    case HP_EMU48_RPL_DOEXT4:
    case HP_EMU48_RPL_DOCODE: {
        const size_t payloadLength = (size_t)hpemu48_rpl_core_pack(
            hpemu48_rpl_core_add(address, 5), 5);
        if (!hpemu48_rpl_add_size(5, payloadLength, &length)) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        break;
    }

    case HP_EMU48_RPL_DOLNGREAL:
    case HP_EMU48_RPL_DOLNGCMP: {
        const size_t fieldCount =
            prolog == HP_EMU48_RPL_DOLNGREAL ? 2 : 4;
        size_t cursor = 5;
        for (size_t index = 0; index < fieldCount; ++index) {
            const size_t fieldLength = (size_t)hpemu48_rpl_core_pack(
                hpemu48_rpl_core_add(address, cursor), 5);
            if (!hpemu48_rpl_add_size(cursor, fieldLength, &cursor)) {
                return HPEmu48LegacyStatusMalformedObject;
            }
        }
        length = cursor;
        break;
    }

    default:
        length = 5;
        break;
    }

    if (length > HP_EMU48_RPL_MAX_OBJECT_NIBBLES) {
        return HPEmu48LegacyStatusMalformedObject;
    }
    *objectSize = length;
    return HPEmu48LegacyStatusOK;
}

static DWORD hpemu48_rpl_read5(DWORD address);

HPEmu48LegacyStatus hpemu48_legacy_rpl_depth(uint32_t *depth)
{
    if (depth == NULL) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    if (!hpemu48_legacy_is_rom_loaded()) {
        return HPEmu48LegacyStatusROMNotLoaded;
    }

    if (cCurrentRomType != 'G' && cCurrentRomType != 'Q') {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    const DWORD editLine = hpemu48_rpl_read5(HP_EMU48_GQ_EDITLINE);
    const DWORD dataStackTop = hpemu48_rpl_read5(HP_EMU48_GQ_DSKTOP);
    if (editLine < dataStackTop || (editLine - dataStackTop) < 5) {
        return HPEmu48LegacyStatusMalformedObject;
    }

    *depth = (editLine - dataStackTop) / 5 - 1;
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_rpl_pick(
    uint32_t level,
    uint8_t *buffer,
    size_t capacity,
    size_t *written
)
{
    if (buffer == NULL || written == NULL || level == 0) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    uint32_t depth = 0;
    HPEmu48LegacyStatus status = hpemu48_legacy_rpl_depth(&depth);
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }
    if (level > depth) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    const DWORD dataStackTop = hpemu48_rpl_read5(HP_EMU48_GQ_DSKTOP);
    const DWORD entryAddress = hpemu48_rpl_core_add(
        dataStackTop, (size_t)(level - 1) * 5);
    const DWORD objectAddress = hpemu48_rpl_read5(entryAddress);

    size_t objectSize = 0;
    status = hpemu48_rpl_core_object_size(objectAddress, 0, &objectSize);
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }
    if (objectSize > capacity) {
        *written = objectSize;
        return HPEmu48LegacyStatusBufferTooSmall;
    }

    Npeek(buffer, objectAddress, (UINT)objectSize);
    *written = objectSize;
    return HPEmu48LegacyStatusOK;
}

/*
 * Object-to-text decoding ported from Emu48 Plus STACK.C (RPL_GetZInt,
 * RPL_GetBcd, RPL_GetComplex and the DOCSTR branch of OnStackCopy). Only the
 * ASCII/ANSI path is kept; the Win32 clipboard machinery is not part of this
 * read-only helper. The decimal point is fixed to '.' (the fnRadix flag is not
 * consulted here).
 */

static HPEmu48LegacyStatus hpemu48_rpl_get_zint(
    const uint8_t *num,
    size_t intLen,
    char *out,
    size_t capacity,
    size_t *written
)
{
    size_t i = 0;

    if (num == NULL || out == NULL || written == NULL || capacity == 0) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    out[0] = '\0';

    if (intLen > 1) {
        --intLen;
        if (num[intLen] != 0 && num[intLen] != 9) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        if (num[intLen] == 9) {
            if (i + 1 >= capacity) {
                return HPEmu48LegacyStatusBufferTooSmall;
            }
            out[i++] = '-';
        }
    }

    if (intLen >= capacity - i) {
        return HPEmu48LegacyStatusBufferTooSmall;
    }

    size_t pos = i;
    while (intLen-- > 0) {
        if (num[intLen] > 9) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        out[pos++] = (char)('0' + num[intLen]);
    }
    out[pos] = '\0';
    *written = pos;
    return HPEmu48LegacyStatusOK;
}

static HPEmu48LegacyStatus hpemu48_rpl_get_bcd(
    const uint8_t *num,
    int mantLen,
    int expLen,
    char dec,
    char *out,
    size_t capacity,
    size_t *written
)
{
    int i = 0;
    int v;
    long lExp = 0;
    uint8_t byNib = 0;
    int bPflag = 0;
    int bExpflag = 0;
    const uint8_t *p;

    if (num == NULL || out == NULL || written == NULL || capacity == 0) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    p = num;
    for (v = 1; expLen--; v *= 10) {
        lExp += (long)*p++ * (long)v;
    }
    if (lExp > v / 2) {
        lExp -= v;
    }
    lExp -= mantLen - 1;

    for (v = mantLen - 1; v >= 0 || bPflag; v--) {
        if (v >= 0) {
            byNib = *p++;
        } else {
            byNib = 0;
        }

        if (!i) {
            if (byNib == 0 && lExp && v > 0) {
                lExp++;
                continue;
            }
            bExpflag = (v + lExp >= mantLen) || (lExp < -mantLen);
            bPflag = !bExpflag && (v < -lExp);
        }

        if ((bExpflag && v == 0) || (!lExp && i)) {
            if ((size_t)i >= capacity) {
                return HPEmu48LegacyStatusBufferTooSmall;
            }
            out[i++] = dec;
            if (v < 0) {
                if ((size_t)i >= capacity) {
                    return HPEmu48LegacyStatusBufferTooSmall;
                }
                out[i++] = '0';
            }
            bPflag = 0;
        }

        if (v >= 0 || bPflag) {
            if (byNib > 9) {
                return HPEmu48LegacyStatusMalformedObject;
            }
            if ((size_t)i >= capacity) {
                return HPEmu48LegacyStatusBufferTooSmall;
            }
            out[i++] = (char)('0' + byNib);
        }

        lExp++;
    }

    if (*p == 9) {
        if ((size_t)i >= capacity) {
            return HPEmu48LegacyStatusBufferTooSmall;
        }
        out[i++] = '-';
    }

    if ((size_t)i >= capacity) {
        return HPEmu48LegacyStatusBufferTooSmall;
    }
    out[i] = '\0';

    for (v = 0; v < i / 2; v++) {
        const char c = out[v];
        out[v] = out[i - v - 1];
        out[i - v - 1] = c;
    }

    if (bExpflag) {
        if ((size_t)i + 5 >= capacity) {
            return HPEmu48LegacyStatusBufferTooSmall;
        }
        i += snprintf(&out[i], capacity - (size_t)i, "E%ld", lExp - 1);
    }
    *written = (size_t)i;
    return HPEmu48LegacyStatusOK;
}

static HPEmu48LegacyStatus hpemu48_rpl_get_complex(
    const uint8_t *num,
    int mantLen,
    int expLen,
    char dec,
    char *out,
    size_t capacity,
    size_t *written
)
{
    const char sep = (dec == '.') ? ',' : ';';
    size_t pos = 0;
    size_t remaining;
    size_t nLen;
    HPEmu48LegacyStatus status;

    if (num == NULL || out == NULL || written == NULL) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    if (capacity < 5) {
        return HPEmu48LegacyStatusBufferTooSmall;
    }

    remaining = capacity - 4;
    out[pos++] = '(';

    status = hpemu48_rpl_get_bcd(num, mantLen, expLen, dec, &out[pos], remaining, &nLen);
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }
    if (nLen > remaining) {
        return HPEmu48LegacyStatusBufferTooSmall;
    }
    pos += nLen;
    remaining -= nLen;

    if (pos + 1 >= capacity) {
        return HPEmu48LegacyStatusBufferTooSmall;
    }
    out[pos++] = sep;

    status = hpemu48_rpl_get_bcd(&num[16], mantLen, expLen, dec, &out[pos], capacity - pos, &nLen);
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }
    pos += nLen;

    if (pos + 1 >= capacity) {
        return HPEmu48LegacyStatusBufferTooSmall;
    }
    out[pos++] = ')';
    out[pos] = '\0';
    *written = pos;
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_rpl_decode_object(
    const uint8_t *nibbles,
    size_t count,
    char *text,
    size_t capacity,
    HPEmu48LegacyRPLObjectType *type
)
{
    size_t written = 0;
    size_t i;
    DWORD lengthField;
    HPEmu48LegacyStatus status;

    if (nibbles == NULL || text == NULL || type == NULL || capacity == 0) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    *type = HPEmu48LegacyRPLObjectTypeUnsupported;
    text[0] = '\0';

    if (count < 5) {
        return HPEmu48LegacyStatusInvalidArgument;
    }
    for (i = 0; i < count; ++i) {
        if (nibbles[i] > 0x0F) {
            return HPEmu48LegacyStatusInvalidArgument;
        }
    }

    const DWORD prolog = hpemu48_rpl_pack_nibbles(nibbles, 5);

    switch (prolog) {
    case HP_EMU48_RPL_DOINT: {
        if (count < 10) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        lengthField = hpemu48_rpl_pack_nibbles(nibbles + 5, 5);
        if (lengthField < 5) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        const size_t intLen = (size_t)(lengthField - 5);
        if (intLen == 0 || 10 + intLen > count) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        status = hpemu48_rpl_get_zint(nibbles + 10, intLen, text, capacity, &written);
        if (status != HPEmu48LegacyStatusOK) {
            return status;
        }
        *type = HPEmu48LegacyRPLObjectTypeInteger;
        return HPEmu48LegacyStatusOK;
    }

    case HP_EMU48_RPL_DOREAL: {
        if (count < 21) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        status = hpemu48_rpl_get_bcd(nibbles + 5, 12, 3, '.', text, capacity, &written);
        if (status != HPEmu48LegacyStatusOK) {
            return status;
        }
        *type = HPEmu48LegacyRPLObjectTypeReal;
        return HPEmu48LegacyStatusOK;
    }

    case HP_EMU48_RPL_DOCMP: {
        if (count < 37) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        status = hpemu48_rpl_get_complex(nibbles + 5, 12, 3, '.', text, capacity, &written);
        if (status != HPEmu48LegacyStatusOK) {
            return status;
        }
        *type = HPEmu48LegacyRPLObjectTypeComplex;
        return HPEmu48LegacyStatusOK;
    }

    case HP_EMU48_RPL_DOCSTR: {
        size_t pos = 0;
        if (count < 10) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        lengthField = hpemu48_rpl_pack_nibbles(nibbles + 5, 5);
        if (lengthField < 5) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        const size_t charCount = (size_t)(lengthField - 5) / 2;
        if (10 + charCount * 2 > count) {
            return HPEmu48LegacyStatusMalformedObject;
        }
        for (i = 0; i < charCount; ++i) {
            const uint8_t byte = (uint8_t)(
                nibbles[10 + i * 2] | (uint8_t)(nibbles[10 + i * 2 + 1] << 4)
            );
            const char c = (byte >= 0x20 && byte <= 0x7E) ? (char)byte : '?';
            if (pos + 1 >= capacity) {
                return HPEmu48LegacyStatusBufferTooSmall;
            }
            text[pos++] = c;
        }
        text[pos] = '\0';
        *type = HPEmu48LegacyRPLObjectTypeString;
        return HPEmu48LegacyStatusOK;
    }

    default:
        /* Recognised-but-unsupported class: keep Unsupported + empty text. */
        return HPEmu48LegacyStatusOK;
    }
}

static DWORD hpemu48_rpl_read5(DWORD address)
{
    BYTE nibbles[5];
    Npeek(nibbles, address, ARRAYSIZEOF(nibbles));
    return Npack(nibbles, ARRAYSIZEOF(nibbles));
}

static VOID hpemu48_rpl_write5(DWORD address, DWORD value)
{
    BYTE nibbles[5];
    Nunpack(nibbles, value, ARRAYSIZEOF(nibbles));
    Nwrite(nibbles, address, ARRAYSIZEOF(nibbles));
}

static VOID hpemu48_rpl_move_up(DWORD sourceEnd, DWORD destinationEnd, DWORD count)
{
    BYTE data[16];

    while (count > 0) {
        DWORD chunk = ARRAYSIZEOF(data);
        if (count < chunk) {
            chunk = count;
        }
        sourceEnd = (sourceEnd - chunk) & 0xFFFFF;
        destinationEnd = (destinationEnd - chunk) & 0xFFFFF;
        Npeek(data, sourceEnd, chunk);
        Nwrite(data, destinationEnd, chunk);
        count -= chunk;
    }
}

DWORD hpemu48_rpl_create_temp_without_gc(DWORD objectSize)
{
    if (cCurrentRomType != 'Q') {
        return 0;
    }

    const DWORD allocationSize = objectSize + 6;
    const DWORD returnStackTop = hpemu48_rpl_read5(HP_EMU48_Q_RSKTOP);
    const DWORD dataStackTop = hpemu48_rpl_read5(HP_EMU48_GQ_DSKTOP);

    if (returnStackTop + allocationSize > dataStackTop) {
        return 0;
    }

    const DWORD tempTop = hpemu48_rpl_read5(HP_EMU48_Q_TEMPTOP);
    if (tempTop > returnStackTop) {
        return 0;
    }

    hpemu48_rpl_write5(HP_EMU48_Q_TEMPTOP, tempTop + allocationSize);
    hpemu48_rpl_write5(HP_EMU48_Q_RSKTOP, returnStackTop + allocationSize);
    hpemu48_rpl_write5(
        HP_EMU48_Q_AVMEM,
        (dataStackTop - returnStackTop - allocationSize) / 5
    );
    hpemu48_rpl_move_up(
        returnStackTop,
        returnStackTop + allocationSize,
        returnStackTop - tempTop
    );
    hpemu48_rpl_write5(tempTop + allocationSize - 5, allocationSize);
    return tempTop + 1;
}

/*
 * Allocate objectSize nibbles of system temp memory and copy one unpacked RPL
 * object into it. The caller must have validated space first when it also needs
 * a stack entry. Returns the object's base address (tempTop + 1), matching
 * Emu48 Plus CreateTemp.
 */
static HPEmu48LegacyStatus hpemu48_rpl_allocate_object(
    const uint8_t *nibbles,
    size_t count,
    DWORD *objectAddress
)
{
    if (nibbles == NULL || objectAddress == NULL) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    size_t objectSize = 0;
    HPEmu48LegacyStatus status = hpemu48_legacy_rpl_object_size(
        nibbles, count, &objectSize);
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }
    if (objectSize == 0 || objectSize > HP_EMU48_RPL_MAX_OBJECT_NIBBLES) {
        return HPEmu48LegacyStatusMalformedObject;
    }

    const DWORD address = hpemu48_rpl_create_temp_without_gc((DWORD)objectSize);
    if (address == 0) {
        return HPEmu48LegacyStatusOutOfMemory;
    }
    Nwrite((BYTE *)nibbles, address, (UINT)objectSize);
    *objectAddress = address;
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_rpl_push(
    uint32_t level,
    const uint8_t *nibbles,
    size_t count
)
{
    if (level == 0 || nibbles == NULL || count == 0) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    uint32_t depth = 0;
    HPEmu48LegacyStatus status = hpemu48_legacy_rpl_depth(&depth);
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }
    if (cCurrentRomType != 'Q' || level > depth + 1) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    size_t objectSize = 0;
    status = hpemu48_legacy_rpl_object_size(nibbles, count, &objectSize);
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }
    if (objectSize == 0 || objectSize > HP_EMU48_RPL_MAX_OBJECT_NIBBLES) {
        return HPEmu48LegacyStatusMalformedObject;
    }

    /*
     * Reserve the new 5-nibble stack entry as well as the object allocation, so
     * a successful CreateTemp always leaves AVMEM > 0 for the push below. This
     * is stricter than RPL_Push alone because the host buffer copy happens
     * before the stack write and must not leave a half-applied operation.
     */
    const DWORD returnStackTop = hpemu48_rpl_read5(HP_EMU48_Q_RSKTOP);
    const DWORD dataStackTop = hpemu48_rpl_read5(HP_EMU48_GQ_DSKTOP);
    const DWORD allocationSize = (DWORD)objectSize + 6;
    if (returnStackTop + allocationSize + 5 > dataStackTop) {
        return HPEmu48LegacyStatusOutOfMemory;
    }
    if (hpemu48_rpl_read5(HP_EMU48_Q_AVMEM) == 0) {
        return HPEmu48LegacyStatusOutOfMemory;
    }

    DWORD objectAddress = 0;
    status = hpemu48_rpl_allocate_object(nibbles, count, &objectAddress);
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }

    DWORD stackTop = hpemu48_rpl_read5(HP_EMU48_GQ_DSKTOP) - 5;
    hpemu48_rpl_write5(HP_EMU48_GQ_DSKTOP, stackTop);
    for (uint32_t index = 1; index < level; ++index) {
        hpemu48_rpl_write5(stackTop, hpemu48_rpl_read5(stackTop + 5));
        stackTop += 5;
    }
    hpemu48_rpl_write5(stackTop, objectAddress);
    hpemu48_rpl_write5(
        HP_EMU48_Q_AVMEM,
        hpemu48_rpl_read5(HP_EMU48_Q_AVMEM) - 1
    );
    return HPEmu48LegacyStatusOK;
}

HPEmu48LegacyStatus hpemu48_legacy_rpl_replace(
    uint32_t level,
    const uint8_t *nibbles,
    size_t count
)
{
    if (level == 0 || nibbles == NULL || count == 0) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    uint32_t depth = 0;
    HPEmu48LegacyStatus status = hpemu48_legacy_rpl_depth(&depth);
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }
    if (cCurrentRomType != 'Q' || level > depth) {
        return HPEmu48LegacyStatusInvalidArgument;
    }

    DWORD objectAddress = 0;
    status = hpemu48_rpl_allocate_object(nibbles, count, &objectAddress);
    if (status != HPEmu48LegacyStatusOK) {
        return status;
    }

    const DWORD dataStackTop = hpemu48_rpl_read5(HP_EMU48_GQ_DSKTOP);
    hpemu48_rpl_write5(
        dataStackTop + (level - 1) * 5,
        objectAddress
    );
    return HPEmu48LegacyStatusOK;
}
