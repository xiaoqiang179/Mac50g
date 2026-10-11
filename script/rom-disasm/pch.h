#ifndef MAC50G_OFFLINE_DISASM_PCH_H
#define MAC50G_OFFLINE_DISASM_PCH_H
#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>
typedef uint8_t BYTE;
typedef uint32_t DWORD;
typedef int BOOL;
typedef char TCHAR;
typedef const char *LPCTSTR;
typedef char *LPTSTR;
#define _T(x) x
#define FALSE 0
#define TRUE 1
#define HP_MNEMONICS FALSE
#define CLASS_MNEMONICS TRUE
#define wsprintf sprintf
#define lstrlen strlen
BYTE GetMemNib(DWORD *p);
LPCTSTR RplGetName(DWORD p);
#endif
