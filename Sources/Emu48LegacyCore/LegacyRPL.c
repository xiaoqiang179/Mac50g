/*
 * RPL system-memory helpers adapted from Emu48 Plus RPL.C and MOPS.C.
 * Copyright (C) 1995 Sebastien Carlier
 * The Win32 garbage-collection execution loop is intentionally not part of
 * this no-GC helper; Apple CREATETEMP calls the upstream routine with FALSE.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#include "LegacyRPL.h"
#include "Legacy/Ops.h"

#define HP_EMU48_Q_TEMPTOP 0x806EE
#define HP_EMU48_Q_RSKTOP  0x806F3
#define HP_EMU48_Q_DSKTOP  0x806F8
#define HP_EMU48_Q_AVMEM   0x80E9B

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
    const DWORD dataStackTop = hpemu48_rpl_read5(HP_EMU48_Q_DSKTOP);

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
