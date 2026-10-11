#include "pch.h"

static BYTE rom[0x200000];
static DWORD base;

BYTE GetMemNib(DWORD *p) {
    if (*p >= 0x40000) {
        fputs("Local disassembly crossed a physical bank boundary\n", stderr);
        exit(5);
    }
    DWORD physical = base + *p;
    BYTE byte = rom[physical >> 1];
    *p = (*p + 1) & 0xFFFFF;
    return (byte >> ((physical & 1) * 4)) & 15;
}

LPCTSTR RplGetName(DWORD p) {
    (void)p;
    return NULL;
}

DWORD disassemble(DWORD p, LPTSTR out);

static DWORD argument(const char *text, int radix, DWORD maximum) {
    char *end;
    errno = 0;
    unsigned long value = strtoul(text, &end, radix);
    if (errno != 0 || end == text || *end != '\0' || value > maximum) {
        fputs("Invalid numeric argument\n", stderr);
        exit(2);
    }
    return (DWORD)value;
}

int main(int argc, char **argv) {
    if (argc < 4 || argc > 5) {
        fputs("Usage: disasm ROM localHexPC decimalCount [physicalHexBankBase]\n", stderr);
        return 2;
    }
    DWORD pc = argument(argv[2], 16, 0x3FFFF);
    DWORD count = argument(argv[3], 10, 10000);
    base = argc == 5 ? argument(argv[4], 16, 0x3C0000) : 0;
    if ((base & 0x3FFFF) != 0 || count == 0) {
        fputs("Expected an aligned bank base and a positive count\n", stderr);
        return 2;
    }
    FILE *input = fopen(argv[1], "rb");
    if (input == NULL) return 3;
    size_t size = fread(rom, 1, sizeof rom, input);
    int extra = fgetc(input);
    int failed = ferror(input);
    fclose(input);
    if (failed || size != sizeof rom || extra != EOF) {
        fputs("Expected exactly 2 MiB of packed ROM\n", stderr);
        return 4;
    }
    for (DWORD i = 0; i < count; ++i) {
        char text[1024] = {0};
        DWORD next = disassemble(pc, text);
        printf("%06X ", base + pc);
        DWORD cursor = pc;
        while (cursor != next) printf("%X", GetMemNib(&cursor));
        printf("  %s\n", text);
        pc = next;
    }
    return 0;
}
