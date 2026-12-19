// SPDX-License-Identifier: GPL-2.0-or-later
// 每题独立运行。只从标准输入读取已校验的 ROM，不加载应用状态。
#include "Emu48LegacyCore.h"
#include "HP82240Core.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int asleep;
static HP82240Printer *printer;

static void check(int status) {
    if (status != 0) {
        fprintf(stderr, "C ABI 返回错误 %d\n", status);
        exit(2);
    }
}

static void run(int64_t budget) {
    while (budget > 0) {
        if (asleep) {
            HPEmu48LegacyIdleResult result;
            check(hpemu48_legacy_idle(budget > 10000 ? 10000 : budget, &result));
            budget -= (int64_t)result.deviceCycleDelta;
            asleep = result.shutdown;
        } else {
            HPEmu48LegacyStepResult result;
            check(hpemu48_legacy_step(&result));
            budget -= (int64_t)result.cycleDelta;
            asleep = result.shutdown;
        }
    }
}

static void key(int row, unsigned mask, int pressed) {
    if (row == -1) {
        hpemu48_legacy_keyboard_set_on_key(pressed);
    } else {
        check(hpemu48_legacy_keyboard_set_key(row, mask, pressed));
    }
    // v1.1 的 Q 机型键间等待，以周期计，按下约 60 ms，释放约 300 ms。
    run(pressed ? 362742 : 1813709);
}

static void paper(void) {
    HPEmu48LegacyPrinterByte ir[1024];
    HPEmu48LegacySerialByte serial[1024];
    size_t n = hpemu48_legacy_drain_printer_bytes(ir, 1024);
    size_t m = hpemu48_legacy_drain_serial_bytes(serial, 1024);
    if (n && m) {
        fprintf(stderr, "不支持同时使用两路打印输入\n");
        exit(2);
    }
    if (n + m) {
        uint8_t raw[1024];
        for (size_t i = 0; i < n; i++) raw[i] = ir[i].value;
        for (size_t i = 0; i < m; i++) raw[i] = serial[i].value;
        size_t accepted;
        check(hp82240_printer_write_bytes(printer, raw, n + m, &accepted));
        if (accepted != n + m) {
            fprintf(stderr, "打印数据未写完\n");
            exit(2);
        }
    }
    HP82240PrinterState state;
    check(hp82240_printer_copy_state(printer, &state));
    printf(" _");
    if (state.rawByteCount) {
        uint8_t columns[HP82240PaperWidth * 64];
        size_t count;
        check(hp82240_printer_copy_line_columns(
            printer, 0, state.paperLineCount, columns, sizeof columns, &count));
        for (size_t i = 0; i < count; i++) printf("%02x", columns[i]);
    }
}

// 每次采样输出一行，依次为空闲标志、LCD 像素、纸带列和按层排列的原始对象。
static void dump(void) {
    for (int i = 0; i < 250 && !asleep; i++) run(100000);
    uint8_t pixels[HPEmu48LegacyLCDPixelCount];
    HPEmu48LegacyDisplayState state;
    check(hpemu48_legacy_copy_lcd_frame(pixels, sizeof pixels, &state));
    printf("%d ", asleep);
    for (size_t i = 0; i < sizeof pixels; i++) putchar(pixels[i] ? '1' : '0');
    paper();

    uint32_t depth;
    if (hpemu48_legacy_rpl_depth(&depth) || depth > 32) {
        puts(" ?");
        return;
    }
    for (uint32_t i = 1; i <= depth; i++) {
        uint8_t raw[65536];
        size_t count;
        if (hpemu48_legacy_rpl_pick(i, raw, sizeof raw, &count)) {
            puts(" ?");
            return;
        }
        putchar(' ');
        for (size_t j = 0; j < count; j++) printf("%x", raw[j]);
    }
    putchar('\n');
}

int main(int argc, char **argv) {
    static uint8_t rom[2097152];
    if (fread(rom, 1, sizeof rom, stdin) != sizeof rom || fgetc(stdin) != EOF) {
        fprintf(stderr, "ROM 输入长度错误\n");
        return 1;
    }
    check(hpemu48_legacy_load_packed_rom(rom, sizeof rom));
    printer = hp82240_printer_create();
    check(hp82240_printer_set_power(printer, 1));
    run(20000000);
    for (int i = 1; i < argc; i++) {
        const char *arg = argv[i];
        int row;
        unsigned mask;
        if (!strcmp(arg, "?")) {
            run(5000000);
            dump();
            run(1209200);
            dump();
        } else if (!strcmp(arg, "~3500")) {
            run(6046 * 3500);
        } else if (arg[0] && strchr("=+-", arg[0]) && sscanf(arg + 1, "%d:%x", &row, &mask) == 2) {
            if (arg[0] != '-') key(row, mask, 1);
            if (arg[0] != '+') key(row, mask, 0);
        } else {
            fprintf(stderr, "无法识别按键参数 %s\n", arg);
            return 1;
        }
    }
    hp82240_printer_destroy(printer);
    hpemu48_legacy_unload_rom();
    return 0;
}
