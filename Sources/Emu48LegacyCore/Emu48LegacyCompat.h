/*
 * Platform compatibility declarations for mechanically imported Emu48 code;
 * types and selected declarations are adapted from EMU48.H and Win32 headers.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#ifndef HP_EMU48_LEGACY_COMPAT_H
#define HP_EMU48_LEGACY_COMPAT_H

#include <assert.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

typedef uint8_t BYTE;
typedef uint16_t WORD;
typedef uint32_t DWORD;
typedef uint32_t UINT;
typedef int32_t INT;
typedef int16_t SHORT;
typedef uint64_t ULONGLONG;
typedef int BOOL;
typedef void VOID;
typedef void *LPVOID;
typedef const void *LPCVOID;
typedef BYTE *LPBYTE;

#define TRUE 1
#define FALSE 0
#define _ASSERT(value) assert(value)
#define ARRAYSIZEOF(value) (sizeof(value) / sizeof((value)[0]))

#include "Legacy/Types.h"

extern CHIPSET Chipset;
extern BOOL bInterrupt;
extern BYTE cCurrentRomType;
extern UINT nCurrentClass;
extern LPBYTE RMap[256];
extern DWORD dwT2Cycles;

enum MMUMAP { M_IO, M_ROM, M_RAM, M_P1, M_P2, M_BS, M_D0 };

void Npeek(BYTE *destination, DWORD address, UINT count);
void Nread(BYTE *destination, DWORD address, UINT count);
void Nwrite(BYTE *source, DWORD address, UINT count);
BOOL hpemu48_port0_write(const BYTE *source, DWORD nibbleOffset, UINT count);
void IOBit(DWORD address, BYTE bit, BOOL set);
void Config(void);
void Uncnfg(void);
void Reset(void);
void C_Eq_Id(void);
void RomSwitch(DWORD address);
BYTE ReadT1(void);
DWORD ReadT2(void);
void SoundOut(CHIPSET *chipset, WORD output);
void SoundBeep(DWORD frequency, DWORD duration);
void ScanKeyboard(BOOL active, BOOL reset);
void UpdateKdnBit(void);
enum MMUMAP MapData(DWORD address);
BOOL hpemu48_legacy_service_pending_interrupt(void);

#endif
