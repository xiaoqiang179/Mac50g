// SPDX-License-Identifier: GPL-2.0-or-later
/*
 *   apple.c
 *
 *   This file is part of Emu48
 *
 *   Copyright (C) 2005 CdB for HP
 *   Copyright (C) 2006 Christoph Gießelink
 *
 *   The BUSCC command decoding and command semantics in this file are
 *   mechanically adapted from Emu48's e48sp67plus APPLE.C.
 */
#include "../Emu48LegacyCompat.h"
#include "../LegacyFlash.h"
#include "../LegacyNet.h"
#include "../LegacyRPL.h"
#include "../LegacySDCard.h"
#include "Opcodes.h"
#include "Apple.h"
#include "IO.h"
#include "Ops.h"

#include <stdlib.h>

#define w Chipset
#define SCREENHEIGHT 80

extern UINT nCurrentClass;

static LPBYTE const ppAppleRegister[] = { w.A, w.B, w.C, w.D };

static QWORD DecodeAppleRegister64(LPBYTE registerValue, BYTE field)
{
    const QWORD value = Npack64(registerValue, 16);

    switch (field) {
    case 0:
        return (value >> (w.P * 4)) & 0xF;
    case 1:
        if (w.P == 15) {
            return value;
        }
        return value & ~((QWORD)~0 << ((w.P + 1) * 4));
    case 2:
        return (value >> 8) & 0xF;
    case 3:
        return value & 0xFFF;
    case 4:
        return (value >> 60) & 0xF;
    case 5:
        return (value >> 12) & 0x0000FFFFFFFFFFFFULL;
    case 6:
        return value & 0xFF;
    case 7:
        return value;
    case 15:
        return value & 0xFFFFF;
    default:
        /* Emu48 maps the unimplemented F1-F7 masks to the full W field. */
        return value;
    }
}

static VOID EncodeAppleRegister64(QWORD value, LPBYTE registerValue, BYTE field)
{
    if (field > 7 && field < 15) {
        /* Emu48 maps the unimplemented F1-F7 masks to the full W field. */
        field = 7;
    }
    Nunpack64(registerValue + F_s[field], value, F_l[field]);
}

static QWORD AppleRegisterOperand1(LPBYTE I)
{
    return DecodeAppleRegister64(ppAppleRegister[I[5] & 3], I[6]);
}

static QWORD AppleRegisterOperand2(LPBYTE I)
{
    return DecodeAppleRegister64(ppAppleRegister[I[5] >> 2], I[6]);
}

static VOID WriteAppleRegister(QWORD value, LPBYTE I)
{
    EncodeAppleRegister64(value, ppAppleRegister[I[5] & 3], I[6]);
}

static QWORD ShiftAppleRegisterLeft(QWORD value, QWORD count)
{
    return count < 64 ? value << count : 0;
}

static QWORD ShiftAppleRegisterRight(QWORD value, QWORD count)
{
    return count < 64 ? value >> count : 0;
}

static VOID AppleSDPortTag(VOID)
{
    BYTE encodedLength[2];
    BYTE encodedCharacter[2];
    DWORD portNumber;
    DWORD length;

    Npeek(encodedLength, w.d1, ARRAYSIZEOF(encodedLength));
    length = Npack(encodedLength, ARRAYSIZEOF(encodedLength));
    if (length == 0) {
        w.carry = TRUE;
        return;
    }
    Npeek(encodedCharacter, (w.d1 + 2) & 0xFFFFF,
          ARRAYSIZEOF(encodedCharacter));
    switch (Npack(encodedCharacter, ARRAYSIZEOF(encodedCharacter))) {
    case 'H':
        portNumber = 0;
        break;
    case '0':
    case 'R':
        portNumber = 1;
        break;
    case '1':
    case 'E':
        portNumber = 2;
        break;
    case '2':
    case 'F':
        portNumber = 3;
        break;
    case '3':
    case 'S':
        portNumber = 4;
        break;
    default:
        w.carry = TRUE;
        return;
    }

    Nunpack(w.A, portNumber, 5);
    w.d1 = (w.d1 + (length + 1) * 2) & 0xFFFFF;
    w.carry = FALSE;
}

static DWORD AppleSDObjectPrologue(DWORD address)
{
    BYTE encoded[5];
    Npeek(encoded, address, ARRAYSIZEOF(encoded));
    return Npack(encoded, ARRAYSIZEOF(encoded));
}

static BOOL AppleSDReadPathText(
    DWORD address,
    char output[257],
    DWORD *consumed
)
{
    BYTE encodedLength[5];
    DWORD length;
    DWORD dataAddress;
    DWORD prologue = AppleSDObjectPrologue(address);

    if (prologue == 0x2E48) {
        Npeek(encodedLength, (address + 5) & 0xFFFFF, 2);
        length = Npack(encodedLength, 2);
        dataAddress = (address + 7) & 0xFFFFF;
        *consumed = 7 + length * 2;
    } else if (prologue == 0x2A2C) {
        Npeek(encodedLength, (address + 5) & 0xFFFFF, 5);
        length = Npack(encodedLength, 5);
        length = length >= 5 ? (length - 5) / 2 : 0;
        if (length > 256) {
            length = 256;
        }
        dataAddress = (address + 10) & 0xFFFFF;
        *consumed = 10 + length * 2;
    } else {
        return FALSE;
    }

    for (DWORD index = 0; index < length; ++index) {
        BYTE encodedCharacter[2];
        Npeek(
            encodedCharacter,
            (dataAddress + index * 2) & 0xFFFFF,
            ARRAYSIZEOF(encodedCharacter)
        );
        output[index] = (char)Npack(
            encodedCharacter, ARRAYSIZEOF(encodedCharacter)
        );
    }
    output[length] = '\0';
    return length != 0;
}

static VOID AppleSDPreparePath(VOID)
{
    char path[HPEMU48_SD_PATH_CAPACITY];
    DWORD address = w.d1;
    DWORD consumed = 0;
    size_t pathLength = 0;
    BOOL isList = FALSE;

    path[0] = '\0';
    w.carry = TRUE;
    if (!hpemu48_sd_is_mounted()) {
        return;
    }

    if (AppleSDObjectPrologue(address) == 0x2A74) {
        isList = TRUE;
        address = (address + 5) & 0xFFFFF;
        consumed += 5;
    }

    for (;;) {
        char component[257];
        DWORD componentConsumed = 0;
        DWORD nextPrologue;
        BOOL isDirectory = FALSE;

        if (AppleSDObjectPrologue(address) == 0x2E6D) {
            if ((w.HST & 0x02) != 0) {
                w.carry = FALSE;
            }
            break;
        }
        if (AppleSDObjectPrologue(address) == 0x312B) {
            break;
        }
        if (!AppleSDReadPathText(
                address, component, &componentConsumed)) {
            break;
        }

        if (pathLength != 0) {
            if (pathLength + 1 >= sizeof(path)) {
                break;
            }
            path[pathLength++] = '/';
        }
        const size_t componentLength = strlen(component);
        if (componentLength >= sizeof(path) - pathLength) {
            break;
        }
        memcpy(path + pathLength, component, componentLength + 1);
        pathLength += componentLength;
        address = (address + componentConsumed) & 0xFFFFF;
        consumed += componentConsumed;

        if (hpemu48_sd_probe_path(path, &isDirectory) !=
            HPEmu48SDResultOK) {
            break;
        }
        nextPrologue = AppleSDObjectPrologue(address);

        if (!isList) {
            if (!isDirectory &&
                hpemu48_sd_set_prepared_path(path) == HPEmu48SDResultOK) {
                w.carry = FALSE;
            }
            break;
        }
        if (!isDirectory) {
            if (nextPrologue == 0x312B &&
                hpemu48_sd_set_prepared_path(path) == HPEmu48SDResultOK) {
                w.carry = FALSE;
            }
            break;
        }
        if (nextPrologue == 0x312B) {
            break;
        }
    }

    w.d1 = (w.d1 + consumed) & 0xFFFFF;
}

static BOOL AppleSDBuildStorePath(
    DWORD address,
    char path[HPEMU48_SD_PATH_CAPACITY]
)
{
    BOOL isList = FALSE;
    size_t pathLength = 0;

    path[0] = '\0';
    if (AppleSDObjectPrologue(address) == 0x2A74) {
        isList = TRUE;
        address = (address + 5) & 0xFFFFF;
    }

    for (;;) {
        char component[257];
        DWORD componentConsumed = 0;
        DWORD nextPrologue;
        BOOL isDirectory = FALSE;
        int probeResult;

        if (!AppleSDReadPathText(
                address, component, &componentConsumed)) {
            return FALSE;
        }
        if (pathLength != 0) {
            if (pathLength + 1 >= HPEMU48_SD_PATH_CAPACITY) {
                return FALSE;
            }
            path[pathLength++] = '/';
        }
        const size_t componentLength = strlen(component);
        if (componentLength >= HPEMU48_SD_PATH_CAPACITY - pathLength) {
            return FALSE;
        }
        memcpy(path + pathLength, component, componentLength + 1);
        pathLength += componentLength;
        address = (address + componentConsumed) & 0xFFFFF;

        if (!isList) {
            return hpemu48_sd_set_prepared_path(path) ==
                HPEmu48SDResultOK;
        }

        nextPrologue = AppleSDObjectPrologue(address);
        probeResult = hpemu48_sd_probe_path(path, &isDirectory);
        if (nextPrologue == 0x312B) {
            if (probeResult == HPEmu48SDResultOK && isDirectory) {
                return FALSE;
            }
            return (probeResult == HPEmu48SDResultOK ||
                    probeResult == HPEmu48SDResultNotFound) &&
                hpemu48_sd_set_prepared_path(path) ==
                    HPEmu48SDResultOK;
        }
        if (probeResult != HPEmu48SDResultOK || !isDirectory) {
            return FALSE;
        }
    }
}

static VOID AppleSDWriteResult(LPBYTE reg, int result)
{
    Nunpack(reg, (DWORD)result, 8);
}

static VOID AppleSDAccessRead(VOID)
{
    uint8_t *bytes = NULL;
    size_t size = 0;
    DWORD objectSize;
    DWORD objectAddress;
    BYTE encoded[5];

    if (hpemu48_sd_read_file(
            hpemu48_sd_prepared_path(), &bytes, &size) !=
        HPEmu48SDResultOK) {
        return;
    }
    if (size > (0xFFFFF - 10) / 2) {
        free(bytes);
        return;
    }

    objectSize = (DWORD)(size * 2 + 10);
    objectAddress = hpemu48_rpl_create_temp_without_gc(objectSize);
    if (objectAddress == 0) {
        free(bytes);
        return;
    }

    Nunpack(encoded, 0x2A2C, ARRAYSIZEOF(encoded));
    Nwrite(encoded, objectAddress, ARRAYSIZEOF(encoded));
    Nunpack(encoded, (DWORD)(size * 2 + 5), ARRAYSIZEOF(encoded));
    Nwrite(encoded, objectAddress + 5, ARRAYSIZEOF(encoded));
    for (size_t index = 0; index < size; ++index) {
        BYTE nibbles[2] = {
            bytes[index] & 0x0F,
            (bytes[index] >> 4) & 0x0F
        };
        Nwrite(nibbles, objectAddress + 10 + (DWORD)index * 2, 2);
    }
    free(bytes);
    Nunpack(w.R0, objectAddress, 5);
    w.carry = FALSE;
}

static VOID AppleSDAccessStore(VOID)
{
    static const uint8_t header[] = {
        'H', 'P', 'H', 'P', '4', '9', '-', 'X'
    };
    char path[HPEMU48_SD_PATH_CAPACITY];
    const DWORD nameAddress = Npack(w.R0, 5);
    const DWORD dataAddress = Npack(w.R1, 5);
    const DWORD nibbleCount = Npack(w.B, 5);
    const size_t dataSize = (nibbleCount + 1) / 2;
    const size_t fileSize = sizeof(header) + dataSize;
    uint8_t *fileBytes;
    int result;

    if (!hpemu48_sd_is_mounted()) {
        AppleSDWriteResult(w.B, HPEmu48SDResultNoCard);
        return;
    }
    if (!AppleSDBuildStorePath(nameAddress, path)) {
        AppleSDWriteResult(w.B, HPEmu48SDResultInvalidPath);
        return;
    }
    fileBytes = malloc(fileSize);
    if (fileBytes == NULL) {
        AppleSDWriteResult(w.B, HPEmu48SDResultIO);
        return;
    }
    memcpy(fileBytes, header, sizeof(header));
    for (DWORD index = 0; index < nibbleCount; index += 2) {
        BYTE nibbles[2] = { 0, 0 };
        const DWORD count = nibbleCount - index >= 2 ? 2 : 1;
        Npeek(nibbles, dataAddress + index, count);
        fileBytes[sizeof(header) + index / 2] =
            (uint8_t)(nibbles[0] | (nibbles[1] << 4));
    }
    result = hpemu48_sd_write_file(path, fileBytes, fileSize);
    free(fileBytes);
    AppleSDWriteResult(w.B, result);
}

static VOID AppleSDAccessSD(VOID)
{
    uint64_t size = 0;
    int result;

    w.carry = TRUE;
    switch (w.P) {
    case 3:
        AppleSDAccessRead();
        break;
    case 5:
        result = hpemu48_sd_stat_file(
            hpemu48_sd_prepared_path(), &size
        );
        AppleSDWriteResult(
            w.A,
            result == HPEmu48SDResultOK ? (int)(uint32_t)size : result
        );
        break;
    case 8:
        AppleSDWriteResult(
            w.A,
            hpemu48_sd_is_mounted()
                ? (int)(uint32_t)hpemu48_sd_free_bytes()
                : HPEmu48SDResultNoCard
        );
        break;
    case 9:
        AppleSDAccessStore();
        break;
    case 12:
        result = hpemu48_sd_delete_file(hpemu48_sd_prepared_path());
        AppleSDWriteResult(w.B, result);
        break;
    default:
        break;
    }
    w.P = 0;
    PCHANGED;
}

/* BEEP2: preserve the native patch's timing and return semantics. */
VOID o80B50(CHIPSET *chipset)
{
    BYTE systemFlags;
    DWORD frequency = Npack(chipset->D, 5);
    const DWORD duration = Npack(chipset->C, 5);

    Nread(&systemFlags, 0x80F0F, 1);
    chipset->carry = TRUE;
    if ((systemFlags & 0x08) == 0 && frequency != 0) {
        if (frequency > 4400) {
            frequency = 4400;
        }
        SoundBeep(frequency, duration);
        chipset->cycles += duration * 4000;
        chipset->P = 0;
        chipset->intk = TRUE;
        chipset->carry = FALSE;
    }
    chipset->pc = rstkpop();
}

/* RPL2 / LOOP2: normal RPL loop while preserving carry. */
VOID o80B00(VOID)
{
    BYTE target[5];

    Nread(w.A, w.d0, 5);
    w.d0 = (w.d0 + 5) & 0xFFFFF;
    Nread(target, Npack(w.A, 5), 5);
    w.pc = Npack(target, 5);
}

/* FALSE +5: push A on the RPL data stack and continue the RPL loop. */
VOID o80B30(VOID)
{
    Ndec(w.D, 5, 0);
    if (w.carry) {
        w.pc = 0x03A9B;
    }
    w.d1 -= 5;
    Nwrite(w.A, w.d1, 5);
    o80B00();
}

/* DOFALSE: construct the Q false object and execute FALSE. */
VOID o80B40(VOID)
{
    w.P = 0;
    PCHANGED;
    Nunpack(w.C, 0x03AC0, 5);
    memcpy(w.A, w.C, 5);
    o80B30();
}

/* MOVEDOWN: copy toward increasing addresses in bounded chunks. */
VOID o80B60(VOID)
{
    BYTE data[16];
    DWORD remaining;

    for (remaining = Npack(w.C, 5); remaining > 0;) {
        DWORD count = ARRAYSIZEOF(data);
        if (remaining < count) {
            count = remaining;
        }
        Npeek(data, w.d0, count);
        Nwrite(data, w.d1, count);
        w.d0 = (w.d0 + count) & 0xFFFFF;
        w.d1 = (w.d1 + count) & 0xFFFFF;
        remaining -= count;
    }
    w.P = 0;
    PCHANGED;
    w.carry = FALSE;
}

/* MOVEUP: copy toward decreasing addresses in bounded chunks. */
VOID o80B70(VOID)
{
    BYTE data[16];
    DWORD remaining;

    for (remaining = Npack(w.C, 5); remaining > 0;) {
        DWORD count = ARRAYSIZEOF(data);
        if (remaining < count) {
            count = remaining;
        }
        w.d0 = (w.d0 - count) & 0xFFFFF;
        w.d1 = (w.d1 - count) & 0xFFFFF;
        Npeek(data, w.d0, count);
        Nwrite(data, w.d1, count);
        remaining -= count;
    }
    w.P = 0;
    PCHANGED;
    w.carry = FALSE;
}

/* CREATETEMP: allocate a temporary RPL object without garbage collection. */
VOID o80B80(VOID)
{
    DWORD size = Npack(w.C, 5);
    const DWORD address = hpemu48_rpl_create_temp_without_gc(size);

    if (address != 0) {
        w.d0 = address;
        w.d1 = (address + size) & 0xFFFFF;
        w.carry = FALSE;
    } else {
        w.carry = TRUE;
    }

    size += 6;
    Nunpack(w.B, size, 5);
    Nunpack(w.C, size, 5);
}

/* RCKBp: preserve Emu48's ROM-check timing and return semantics. */
VOID o80B90(CHIPSET *chipset)
{
    const DWORD frequencyControl = chipset->C[1];
    const DWORD durationControl = chipset->C[0];
    const DWORD cpuFrequency = ((27 + 1) * 524288) >> 2;
    const DWORD divider = frequencyControl * 180 + 367;
    DWORD frequency = cpuFrequency / divider;
    const DWORD duration =
        divider * (256 - 16 * durationControl) * 1000 / 2 / cpuFrequency;

    if (frequency > 4400) {
        frequency = 4400;
    }
    SoundBeep(frequency, duration);
    chipset->cycles += duration * 4000;
    chipset->P = 0;
    chipset->carry = FALSE;
    chipset->pc = rstkpop();
}

/* Write bytes into flash (BUSCC 0x42), ported from Emu48 o80B24(). The source
 * nibbles are copied directly into the flash array, bypassing the WSM, and both
 * D0/D1 advance by the clamped nibble count. */
VOID o80B24(VOID)
{
    DWORD nibbleCount = Npack(w.C, 5) * 2;
    const DWORD linearAddress = hpemu48_legacy_flash_linear_address(w.d1);
    const size_t romSize = hpemu48_legacy_flash_nibble_count();

    if (linearAddress < romSize &&
        nibbleCount > romSize - linearAddress) {
        nibbleCount = (DWORD)(romSize - linearAddress);
    }

    LPBYTE buffer = (LPBYTE)malloc(nibbleCount);
    if (buffer != NULL) {
        Npeek(buffer, w.d0, nibbleCount);
        hpemu48_legacy_flash_write_array_nibbles(
            linearAddress, buffer, nibbleCount
        );
        free(buffer);
    }

    w.d0 += nibbleCount;
    w.d1 += nibbleCount;
    w.carry = FALSE;
}

/* OUTBYT (BUSCC 0x56), ported from Emu48 o80B65(). Sets the Transmitting
 * annunciator, sends the low byte of A to the host network queue, and resets
 * the nibble pointer. */
VOID o80B65(VOID)
{
    /* LA6 Transmitting annunciator. Emu48 routes this through WriteIO(); the
     * current core derives annunciators lazily from IORam, so the write is
     * direct. */
    Chipset.IORam[ANNCTRL + 1] |= 0x02;

    hpemu48_legacy_net_transmit((BYTE)Npack(w.A, 2));

    w.P = 0;
    PCHANGED;
    w.carry = FALSE;
}

/* Configure the Q I/O page and 256KB Port 0 RAM like the native patch. */
VOID o80B04(VOID)
{
    const DWORD savedC = Npack(w.C, 5);

    Reset();
    Nunpack(w.C, 0x00100, 5);
    Config();
    Nunpack(w.C, 0x80000, 5);
    Config();
    Config();
    Nunpack(w.C, savedC, 5);
    w.P = 0;
    PCHANGED;
}

VOID o80BExt(LPBYTE I)
{
    w.pc += 2;
    switch (I[3] + (I[4] << 4))
    {
    case 0x00:
        o80B00();
        break;
    case 0x03:
        o80B30();
        break;
    case 0x04:
        o80B40();
        break;
    case 0x05:
        o80B50(&w);
        PCHANGED;
        break;
    case 0x06:
        o80B60();
        break;
    case 0x07:
        o80B70();
        break;
    case 0x08:
        o80B80();
        break;
    case 0x09:
        o80B90(&w);
        PCHANGED;
        break;
    case 0x0A:
    case 0x0B:
        break;
    case 0x10: {
        BOOL shutdown = TRUE;
        if ((w.IORam[TIMER1_CTRL] & WKE) != 0 && (ReadT1() & 0x08) != 0) {
            w.IORam[TIMER1_CTRL] &= (BYTE)~WKE;
            shutdown = FALSE;
        }
        if ((w.IORam[TIMER2_CTRL] & WKE) != 0 &&
            (ReadT2() & 0x80000000U) != 0) {
            w.IORam[TIMER2_CTRL] &= (BYTE)~WKE;
            shutdown = FALSE;
        }
        if (w.in == 0 && shutdown) {
            w.Shutdn = TRUE;
            bInterrupt = TRUE;
        }
        break;
    }
    case 0x11:
        w.pc += 2;
        break;
    case 0x12:
    case 0x13:
    case 0x14:
    case 0x15:
    case 0x17:
        break;
    case 0x28:
        w.HST |= I[5];
        w.pc += 1;
        break;
    case 0x29:
        w.A[4] = w.A[3] = w.A[2] = w.A[0] = 0;
        w.A[1] = cCurrentRomType == 'Q' ? 5 : 4;
        break;
    case 0x2A:
        w.A[4] = w.A[3] = w.A[2] = 0;
        w.A[1] = 8;
        w.A[0] = 3;
        break;
    case 0x2B:
        w.carry = cCurrentRomType == '2';
        break;
    case 0x2C:
        w.carry = cCurrentRomType == 'Q';
        break;
    case 0x2D:
        /* Saturnator / SD-capable hardware present */
        w.carry = TRUE;
        break;
    case 0x2E:
        w.carry = nCurrentClass == 50;
        break;
    case 0x2F:
        /* SD card slot available (HP 50g always has one) */
        w.carry = TRUE;
        break;
    case 0x30:
        w.d0address = Npack(w.C, 5) >> 12;
        break;
    case 0x31:
        w.d0address = 0;
        break;
    case 0x32:
        break;
    case 0x33: {
        DWORD lines = (DWORD)(w.C[0] | (w.C[1] << 4));
        if (lines > SCREENHEIGHT) {
            lines = SCREENHEIGHT;
        }
        w.d0size = lines;
        break;
    }
    case 0x34:
        w.d0offset = Npack(w.C, 5) & 0x7FF;
        break;
    case 0x35:
        Nunpack(w.C, w.d0offset, 5);
        break;
    case 0x38:
        w.HST |= I[5];
        w.pc += 3;
        break;
    case 0x40:
        o80B04();
        break;
    case 0x42:
        o80B24();
        break;
    case 0x50:
    case 0x51:
        break;
    case 0x56:
        o80B65();
        break;
    case 0x57:
        w.D[0] = w.D[1] = 0;
        break;
    case 0x60:
        AppleSDAccessSD();
        break;
    case 0x61:
        AppleSDPortTag();
        break;
    case 0x62:
        AppleSDPreparePath();
        break;
    case 0x64:
        w.carry = hpemu48_sd_is_mounted();
        break;
    case 0x65:
        w.carry = hpemu48_sd_is_write_protected();
        break;
    case 0x66:
        {
            const int result = hpemu48_sd_format();
            AppleSDWriteResult(w.C, result);
            w.carry = result != HPEmu48SDResultOK;
        }
        break;
    case 0x7F:
        w.carry = TRUE;
        w.pc += 1;
        break;
    case 0x80:
        WriteAppleRegister(AppleRegisterOperand2(I), I);
        w.pc += 2;
        break;
    case 0x81:
        WriteAppleRegister(AppleRegisterOperand1(I) + AppleRegisterOperand2(I), I);
        w.pc += 2;
        break;
    case 0x82:
        WriteAppleRegister(AppleRegisterOperand1(I) - AppleRegisterOperand2(I), I);
        w.pc += 2;
        break;
    case 0x83:
        WriteAppleRegister(AppleRegisterOperand1(I) * AppleRegisterOperand2(I), I);
        w.pc += 2;
        break;
    case 0x84: {
        const QWORD divisor = AppleRegisterOperand2(I);
        if (divisor != 0) {
            WriteAppleRegister(AppleRegisterOperand1(I) / divisor, I);
        }
        w.pc += 2;
        break;
    }
    case 0x85: {
        const QWORD divisor = AppleRegisterOperand2(I);
        if (divisor != 0) {
            WriteAppleRegister(AppleRegisterOperand1(I) % divisor, I);
        }
        w.pc += 2;
        break;
    }
    case 0x86:
        WriteAppleRegister(~AppleRegisterOperand2(I), I);
        w.pc += 2;
        break;
    case 0x87:
        WriteAppleRegister((QWORD)0 - AppleRegisterOperand2(I), I);
        w.pc += 2;
        break;
    case 0x88:
        WriteAppleRegister(
            ShiftAppleRegisterLeft(AppleRegisterOperand1(I), AppleRegisterOperand2(I)),
            I
        );
        w.pc += 2;
        break;
    case 0x89:
        WriteAppleRegister(
            ShiftAppleRegisterRight(AppleRegisterOperand1(I), AppleRegisterOperand2(I)),
            I
        );
        w.pc += 2;
        break;
    case 0x8A:
        WriteAppleRegister(AppleRegisterOperand1(I) ^ AppleRegisterOperand2(I), I);
        w.pc += 2;
        break;
    case 0x90:
    case 0xEE:
    case 0xEF:
    case 0xFF:
        break;
    default:
        w.pc -= 2;
    }
}
