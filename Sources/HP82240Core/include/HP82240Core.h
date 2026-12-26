/*
 * Headless HP82240B protocol and raster core.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#ifndef HP_82240_CORE_H
#define HP_82240_CORE_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

enum {
    HP82240PaperWidth = 166,
    HP82240PixelsPerLine = 8,
    HP82240MaximumLineCount = 32768
};

typedef enum HP82240Status {
    HP82240StatusOK = 0,
    HP82240StatusInvalidArgument = 1,
    HP82240StatusBufferTooSmall = 2,
    HP82240StatusOutOfMemory = 3
} HP82240Status;

typedef struct HP82240Printer HP82240Printer;

typedef struct HP82240PrinterState {
    uint64_t generation;
    uint64_t rawByteCount;
    uint32_t paperLineCount;
    uint32_t currentLine;
    uint32_t dirtyStartLine;
    uint32_t dirtyLineCount;
    uint16_t currentColumn;
    uint16_t paperWidth;
    uint8_t poweredOn;
    uint8_t expanded;
    uint8_t underlined;
    uint8_t ecma94;
    uint8_t escapePending;
    uint8_t graphicsRemaining;
    uint8_t paperOut;
    uint8_t reserved[5];
} HP82240PrinterState;

HP82240Printer *hp82240_printer_create(void);
/* The caller owns the independent copy, including the unfinished protocol state. */
HP82240Printer *hp82240_printer_clone(const HP82240Printer *printer);
void hp82240_printer_destroy(HP82240Printer *printer);

HP82240Status hp82240_printer_set_power(
    HP82240Printer *printer,
    uint8_t poweredOn
);
HP82240Status hp82240_printer_reset(HP82240Printer *printer);
HP82240Status hp82240_printer_clear(HP82240Printer *printer);
HP82240Status hp82240_printer_advance(HP82240Printer *printer);

HP82240Status hp82240_printer_write_bytes(
    HP82240Printer *printer,
    const uint8_t *bytes,
    size_t count,
    size_t *acceptedCount
);

size_t hp82240_printer_raw_data_size(const HP82240Printer *printer);
HP82240Status hp82240_printer_copy_raw_data(
    const HP82240Printer *printer,
    uint8_t *bytes,
    size_t capacity,
    size_t *requiredCount
);
HP82240Status hp82240_printer_replace_raw_data(
    HP82240Printer *printer,
    const uint8_t *bytes,
    size_t count
);

HP82240Status hp82240_printer_copy_state(
    const HP82240Printer *printer,
    HP82240PrinterState *state
);

/*
 * Copies one byte per paper column. Bit 0 is the top pixel and bit 7 is the
 * bottom pixel of an eight-pixel printer line.
 */
HP82240Status hp82240_printer_copy_line_columns(
    const HP82240Printer *printer,
    uint32_t startLine,
    uint32_t lineCount,
    uint8_t *columns,
    size_t capacity,
    size_t *requiredCount
);

#ifdef __cplusplus
}
#endif

#endif
