/*
 * Mac50g public C ABI for the GPL-covered Emu48 legacy-core integration.
 * This interface has no single mechanically copied upstream header.
 * SPDX-License-Identifier: GPL-2.0-or-later
 */

#ifndef HP_EMU48_LEGACY_CORE_H
#define HP_EMU48_LEGACY_CORE_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

enum { HPEmu48LegacyRegisterNibbleCount = 16 };
enum { HPEmu48LegacyStatusRegisterNibbleCount = 4 };
enum { HPEmu48LegacyReturnStackDepth = 8 };
enum { HPEmu48LegacyKeyboardRowCount = 9 };
enum { HPEmu48LegacyLCDWidth = 131 };
/* Maximum frame capacity. Use the active model's dimensions for the image. */
enum { HPEmu48LegacyLCDHeight = 80 };
enum { HPEmu48LegacyLCDPixelCount = HPEmu48LegacyLCDWidth * HPEmu48LegacyLCDHeight };
enum { HPEmu48LegacySystemFontGlyphCount = 256 };
enum { HPEmu48LegacySystemFontSlotWidth = 8 };
enum { HPEmu48LegacySystemFontVisibleWidth = 6 };
enum { HPEmu48LegacySystemFontRowCount = 8 };
enum {
    HPEmu48LegacySystemFontByteCount =
        HPEmu48LegacySystemFontGlyphCount * HPEmu48LegacySystemFontRowCount
};
enum { HPEmu48LegacyMiniFontGlyphCount = 256 };
enum { HPEmu48LegacyMiniFontWidth = 4 };
enum { HPEmu48LegacyMiniFontRowCount = 6 };
enum {
    HPEmu48LegacyMiniFontByteCount =
        HPEmu48LegacyMiniFontGlyphCount * HPEmu48LegacyMiniFontRowCount
};

typedef struct HPEmu48LegacyProbeState {
    uint32_t programCounter;
    uint32_t dataPointer0;
    uint32_t dataPointer1;
    uint32_t returnStackPointer;
    uint32_t returnStack[HPEmu48LegacyReturnStackDepth];
    uint8_t registerA[HPEmu48LegacyRegisterNibbleCount];
    uint8_t registerB[HPEmu48LegacyRegisterNibbleCount];
    uint8_t registerC[HPEmu48LegacyRegisterNibbleCount];
    uint8_t registerD[HPEmu48LegacyRegisterNibbleCount];
    uint8_t registerR0[HPEmu48LegacyRegisterNibbleCount];
    uint8_t registerR1[HPEmu48LegacyRegisterNibbleCount];
    uint8_t registerR2[HPEmu48LegacyRegisterNibbleCount];
    uint8_t registerR3[HPEmu48LegacyRegisterNibbleCount];
    uint8_t registerR4[HPEmu48LegacyRegisterNibbleCount];
    uint8_t statusRegister[HPEmu48LegacyStatusRegisterNibbleCount];
    uint8_t nibblePointer;
    uint8_t decimalMode;
    uint8_t carry;
    uint8_t hardwareStatus;
    uint16_t outputRegister;
    uint16_t inputRegister;
    uint8_t softwareInterrupt;
    uint8_t interruptEnabled;
    uint8_t keyboardInterruptEnabled;
    uint8_t keyboardInterruptPending;
    uint32_t romBankAddress;
    uint32_t ioBase;
    uint8_t ioConfigured;
    uint8_t port0BasePage;
    uint8_t port0SizeMask;
    uint8_t port0EndPage;
    uint8_t port0AddressConfigured;
    uint8_t port0SizeConfigured;
    uint8_t shutdown;
    uint8_t displayOn;
    uint8_t memoryReserved;
    uint32_t headerDisplayLines;
    uint32_t headerDisplayAddressPage;
    uint32_t headerDisplayOffset;
    uint64_t cycles;
} HPEmu48LegacyProbeState;

typedef enum HPEmu48LegacyStatus {
    HPEmu48LegacyStatusOK = 0,
    HPEmu48LegacyStatusInvalidArgument = 1,
    HPEmu48LegacyStatusOutOfMemory = 2,
    HPEmu48LegacyStatusROMNotLoaded = 3,
    HPEmu48LegacyStatusBufferTooSmall = 4,
    HPEmu48LegacyStatusMalformedObject = 5
} HPEmu48LegacyStatus;

/* Values match Emu48 KML Model. Q here denotes the HP 50g (Class 50) only. */
typedef enum HPEmu48LegacyModel {
    HPEmu48LegacyModel50g = 'Q',
    HPEmu48LegacyModel48GX = 'G',
    HPEmu48LegacyModel48SX = 'S',
    HPEmu48LegacyModel49G = 'X'
} HPEmu48LegacyModel;

typedef struct HPEmu48LegacyModelInfo {
    HPEmu48LegacyModel model;
    uint32_t packedROMBytes;
    uint16_t lcdWidth;
    uint16_t lcdHeight;
    uint16_t cyclesPerSample; /* cycles per 1/16384 second */
    uint16_t port0KiB;
    uint16_t port1KiB;
    uint16_t port2KiB; /* internal RAM only, zero for an external slot */
    uint8_t calculatorClass;
    uint8_t initialCardsStatus;
    uint8_t hasFlash;
    uint8_t hasSD;
    uint8_t canLoad;
} HPEmu48LegacyModelInfo;

/* Immutable process-lifetime records. Unknown model or no loaded ROM -> NULL. */
const HPEmu48LegacyModelInfo *hpemu48_legacy_model_info(HPEmu48LegacyModel model);
const HPEmu48LegacyModelInfo *hpemu48_legacy_current_model_info(void);

typedef enum HPEmu48LegacyModule {
    HPEmu48LegacyModulePort0 = 0,
    HPEmu48LegacyModuleBankSelect = 1,
    HPEmu48LegacyModulePort1 = 2,
    HPEmu48LegacyModulePort2 = 3
} HPEmu48LegacyModule;

typedef struct HPEmu48LegacyStepResult {
    uint64_t cycleDelta;
    uint32_t programCounter;
    uint32_t nextProgramCounter;
    uint8_t opcodePrefix;
    uint8_t shutdown;
    uint8_t reserved[2];
} HPEmu48LegacyStepResult;

typedef struct HPEmu48LegacyIdleResult {
    uint64_t deviceCycleDelta;
    uint32_t programCounter;
    uint8_t woke;
    uint8_t interruptTaken;
    uint8_t shutdown;
    uint8_t reserved;
} HPEmu48LegacyIdleResult;

typedef struct HPEmu48LegacyPeripheralState {
    uint16_t outputRegister;
    uint16_t inputRegister;
    uint8_t keyboardRows[HPEmu48LegacyKeyboardRowCount];
    uint8_t keyboardPadding;
    uint16_t onKeyMask;
    uint32_t keyboardScanStartCycles;
    uint32_t timer2Cycles;
    uint64_t droppedAudioEdges;
    uint8_t softwareInterrupt;
    uint8_t shutdownWake;
    uint8_t interruptEnabled;
    uint8_t keyboardInterruptEnabled;
    uint8_t keyboardInterruptPending;
    uint8_t reserved[3];
} HPEmu48LegacyPeripheralState;

typedef struct HPEmu48LegacyAudioEdge {
    uint64_t cycles;
    uint16_t previousOutput;
    uint16_t nextOutput;
    uint8_t previousLevel;
    uint8_t nextLevel;
    uint8_t reserved[2];
} HPEmu48LegacyAudioEdge;

typedef struct HPEmu48LegacyTone {
    uint32_t frequency;
    uint32_t durationMilliseconds;
} HPEmu48LegacyTone;

typedef enum HPEmu48LegacyPrinterDecodeStatus {
    HPEmu48LegacyPrinterDecodeStatusValid = 0,
    HPEmu48LegacyPrinterDecodeStatusCorrected = 1,
    HPEmu48LegacyPrinterDecodeStatusError = 2
} HPEmu48LegacyPrinterDecodeStatus;

typedef struct HPEmu48LegacyPrinterByte {
    uint64_t cycles;
    uint8_t value;
    uint8_t decodeStatus;
    uint8_t missedBitCount;
    uint8_t reserved[5];
} HPEmu48LegacyPrinterByte;

typedef struct HPEmu48LegacyPrinterTransportState {
    uint64_t droppedByteCount;
    uint32_t halfBitData;
    uint32_t queuedByteCount;
    uint8_t frameHalfBitCount;
    uint8_t frameStarted;
    uint8_t ledControl;
    uint8_t ledBuffer;
    uint8_t ledServiceRequest;
    uint8_t softwareInterrupt;
    uint8_t reserved[2];
} HPEmu48LegacyPrinterTransportState;

typedef struct HPEmu48LegacySerialByte {
    uint64_t cycles;
    uint8_t value;
    uint8_t reserved[7];
} HPEmu48LegacySerialByte;

typedef struct HPEmu48LegacySerialTransportState {
    uint64_t droppedByteCount;
    uint32_t queuedByteCount;
    uint8_t ioControl;
    uint8_t receiveStatus;
    uint8_t transmitStatus;
    uint8_t softwareInterrupt;
    uint8_t reserved[8];
} HPEmu48LegacySerialTransportState;

typedef struct HPEmu48LegacyNetByte {
    uint64_t cycles;
    uint8_t value;
    uint8_t reserved[7];
} HPEmu48LegacyNetByte;

typedef struct HPEmu48LegacyNetTransportState {
    uint64_t droppedByteCount;
    uint32_t queuedByteCount;
    uint8_t reserved[4];
} HPEmu48LegacyNetTransportState;

typedef struct HPEmu48LegacyTimerState {
    uint64_t cycles;
    uint64_t timer1PhaseMilliCycles;
    uint32_t timer2;
    uint32_t timer2CycleRemainder;
    uint8_t timer1;
    uint8_t timer1Control;
    uint8_t timer2Control;
    uint8_t running;
    uint8_t serviceRequest1;
    uint8_t serviceRequest2;
    uint8_t softwareInterrupt;
    uint8_t shutdownWake;
    uint16_t crc;
    uint8_t reserved[2];
} HPEmu48LegacyTimerState;

typedef struct HPEmu48LegacyWallClock {
    uint32_t year;
    uint8_t month;
    uint8_t day;
    uint8_t hour;
    uint8_t minute;
    uint8_t second;
    uint16_t millisecond;
} HPEmu48LegacyWallClock;

typedef struct HPEmu48LegacyDisplayState {
    uint32_t headerAddress;
    uint32_t headerOffset;
    uint32_t mainAddress;
    uint32_t menuAddress;
    int32_t lineStride;
    uint8_t bitOffset;
    uint8_t contrast;
    uint8_t displayOn;
    uint8_t headerLines;
    uint8_t mainLines;
    uint8_t menuLines;
    uint8_t annunciators;
    uint8_t reserved;
} HPEmu48LegacyDisplayState;

typedef struct HPEmu48LegacyROMAddress {
    uint32_t bankSelectAddress;
    uint32_t saturnAddress;
    size_t expandedNibbleOffset;
    size_t packedByteOffset;
    uint8_t physicalBank;
    uint8_t packedHighNibble;
    uint8_t reserved[6];
} HPEmu48LegacyROMAddress;

typedef struct HPEmu48LegacySystemFontInfo {
    uint32_t bankSelectAddress;
    uint32_t objectSaturnAddress;
    uint32_t glyphSaturnAddress;
    size_t objectExpandedNibbleOffset;
    size_t objectPackedByteOffset;
    size_t glyphExpandedNibbleOffset;
    size_t glyphPackedByteOffset;
    uint8_t physicalBank;
    uint8_t objectPackedHighNibble;
    uint8_t glyphPackedHighNibble;
    uint8_t height;
    uint8_t width;
    uint8_t slotWidth;
    uint8_t rowCount;
    uint8_t identifier;
} HPEmu48LegacySystemFontInfo;

void hpemu48_legacy_probe_reset(void);
void hpemu48_legacy_eval_opcode(uint8_t *instructionWindow);
void hpemu48_legacy_probe_copy_state(HPEmu48LegacyProbeState *state);
/* Explicit model loading validates packed size before replacing any state. */
HPEmu48LegacyStatus hpemu48_legacy_load_packed_rom_for_model(
    HPEmu48LegacyModel model,
    const uint8_t *bytes,
    size_t byteCount
);
/* Original 50g loader, also used with short synthetic ROMs in tests. */
HPEmu48LegacyStatus hpemu48_legacy_load_packed_rom(
    const uint8_t *bytes,
    size_t byteCount
);
void hpemu48_legacy_unload_rom(void);
uint8_t hpemu48_legacy_is_rom_loaded(void);
size_t hpemu48_legacy_storage_snapshot_size(void);
HPEmu48LegacyStatus hpemu48_legacy_copy_storage_snapshot(
    uint8_t *destination,
    size_t capacity,
    size_t *written
);
HPEmu48LegacyStatus hpemu48_legacy_restore_storage_snapshot(
    const uint8_t *source,
    size_t count
);
HPEmu48LegacyStatus hpemu48_legacy_step(HPEmu48LegacyStepResult *result);
HPEmu48LegacyStatus hpemu48_legacy_idle(
    uint64_t deviceCycleDelta,
    HPEmu48LegacyIdleResult *result
);
HPEmu48LegacyStatus hpemu48_legacy_keyboard_set_key(
    uint8_t row,
    uint16_t inputMask,
    uint8_t pressed
);
void hpemu48_legacy_keyboard_set_on_key(uint8_t pressed);
void hpemu48_legacy_copy_peripheral_state(
    HPEmu48LegacyPeripheralState *state
);
size_t hpemu48_legacy_drain_audio_edges(
    HPEmu48LegacyAudioEdge *edges,
    size_t capacity
);
size_t hpemu48_legacy_drain_tones(
    HPEmu48LegacyTone *tones,
    size_t capacity
);
size_t hpemu48_legacy_drain_printer_bytes(
    HPEmu48LegacyPrinterByte *bytes,
    size_t capacity
);
void hpemu48_legacy_copy_printer_transport_state(
    HPEmu48LegacyPrinterTransportState *state
);
size_t hpemu48_legacy_drain_serial_bytes(
    HPEmu48LegacySerialByte *bytes,
    size_t capacity
);
void hpemu48_legacy_copy_serial_transport_state(
    HPEmu48LegacySerialTransportState *state
);
size_t hpemu48_legacy_drain_net_bytes(
    HPEmu48LegacyNetByte *bytes,
    size_t capacity
);
void hpemu48_legacy_copy_net_transport_state(
    HPEmu48LegacyNetTransportState *state
);
void hpemu48_legacy_copy_timer_state(HPEmu48LegacyTimerState *state);
HPEmu48LegacyStatus hpemu48_legacy_rtc_write_time(
    const HPEmu48LegacyWallClock *clock
);
HPEmu48LegacyStatus hpemu48_legacy_copy_lcd_frame(
    uint8_t *pixels,
    size_t capacity,
    HPEmu48LegacyDisplayState *state
);
void hpemu48_legacy_probe_advance_cycles(uint64_t cycleDelta);
void hpemu48_legacy_probe_set_shutdown(uint8_t shutdown);
HPEmu48LegacyStatus hpemu48_legacy_probe_read_io(
    uint8_t offset,
    uint8_t *nibbles,
    size_t count,
    uint8_t update
);
HPEmu48LegacyStatus hpemu48_legacy_probe_write_io(
    uint8_t offset,
    const uint8_t *nibbles,
    size_t count
);
HPEmu48LegacyStatus hpemu48_legacy_probe_configure_module(
    HPEmu48LegacyModule module,
    uint8_t basePage,
    uint8_t sizeMask
);
HPEmu48LegacyStatus hpemu48_legacy_probe_set_cards_status(uint8_t status);
HPEmu48LegacyStatus hpemu48_legacy_probe_peek_memory(
    uint32_t address,
    uint8_t *nibbles,
    size_t count
);
HPEmu48LegacyStatus hpemu48_legacy_probe_read_memory(
    uint32_t address,
    uint8_t *nibbles,
    size_t count
);
HPEmu48LegacyStatus hpemu48_legacy_probe_write_memory(
    uint32_t address,
    const uint8_t *nibbles,
    size_t count
);

/*
 * Resolve a Saturn ROM-view address without changing Bank_FF.
 * GX uses the current DA19 setting and ignores bankSelectAddress.
 * `bankSelectAddress` is the value written through RomSwitch; packed ROM
 * bytes expand low nibble first, then high nibble.
 */
HPEmu48LegacyStatus hpemu48_legacy_resolve_rom_address(
    uint32_t bankSelectAddress,
    uint32_t saturnAddress,
    HPEmu48LegacyROMAddress *resolved
);

/* Copy unpacked ROM nibbles through the same ROM mapping used by Npeek. */
HPEmu48LegacyStatus hpemu48_legacy_copy_rom_nibbles(
    uint32_t bankSelectAddress,
    uint32_t saturnAddress,
    uint8_t *nibbles,
    size_t count
);

/*
 * Extract HP 50g ROM 2.15's SYSTEM 6/7/8 font into 256 consecutive
 * eight-row glyphs. Each byte is one row; bit 0 is the leftmost pixel.
 */
HPEmu48LegacyStatus hpemu48_legacy_extract_hp50g_system_font(
    uint8_t height,
    uint8_t *rowBytes,
    size_t capacity,
    HPEmu48LegacySystemFontInfo *info
);

/*
 * Extract HP 50g ROM 2.15's Type 27 4x6 MiniFont into 256 consecutive
 * six-row glyphs. Each byte holds one ROM nibble; bit 0 is the leftmost
 * pixel. This is the font used by the LCD header/status rows.
 */
HPEmu48LegacyStatus hpemu48_legacy_extract_hp50g_minifont(
    uint8_t *rowBytes,
    size_t capacity,
    HPEmu48LegacySystemFontInfo *info
);

/*
 * Validate one unpacked Q-series RPL object and report its nibble count.
 * Input nibbles must each be in 0...15. Trailing nibbles are permitted;
 * objectNibbleCount reports only the first complete object.
 */
HPEmu48LegacyStatus hpemu48_legacy_rpl_object_size(
    const uint8_t *nibbles,
    size_t count,
    size_t *objectNibbleCount
);

/*
 * Report the 50g or standard 48GX RPL data-stack depth (0 when empty).
 * The GX stack is read-only. Push and replace are available only on the 50g.
 * Returns ROMNotLoaded before a ROM is loaded and MalformedObject when the
 * system stack pointers are inconsistent.
 */
HPEmu48LegacyStatus hpemu48_legacy_rpl_depth(uint32_t *depth);

/*
 * Copy the unpacked RPL object at 1-based stack level `level` into `buffer`.
 * Sets *written to the required nibble count; returns BufferTooSmall without
 * modifying `buffer` when capacity is insufficient, and InvalidArgument for
 * a zero or out-of-range level.
 */
HPEmu48LegacyStatus hpemu48_legacy_rpl_pick(
    uint32_t level,
    uint8_t *buffer,
    size_t capacity,
    size_t *written
);

/*
 * Push a copy of the unpacked RPL object in `nibbles` onto the Q-series data
 * stack at 1-based `level` (level 1 = top; at most depth + 1). The object is
 * validated with hpemu48_legacy_rpl_object_size, copied into freshly allocated
 * system memory, and the data-stack pointers/AVMEM are updated like Emu48 Plus
 * RPL_Push. No garbage collection is attempted; returns OutOfMemory when the
 * system temp area cannot hold the object plus the new stack entry. On any
 * failure the stack, AVMEM and temp pointers are left unchanged.
 */
HPEmu48LegacyStatus hpemu48_legacy_rpl_push(
    uint32_t level,
    const uint8_t *nibbles,
    size_t count
);

/*
 * Replace the object pointer at 1-based `level` (1...depth) with a copy of the
 * unpacked RPL object in `nibbles`. The previous object is left for the
 * calculator's own collector, matching Emu48 Plus RPL_Replace. No garbage
 * collection is attempted. On any failure the stack and temp pointers are left
 * unchanged.
 */
HPEmu48LegacyStatus hpemu48_legacy_rpl_replace(
    uint32_t level,
    const uint8_t *nibbles,
    size_t count
);

typedef enum HPEmu48LegacyRPLObjectType {
    HPEmu48LegacyRPLObjectTypeUnsupported = 0,
    HPEmu48LegacyRPLObjectTypeInteger = 1,
    HPEmu48LegacyRPLObjectTypeReal = 2,
    HPEmu48LegacyRPLObjectTypeComplex = 3,
    HPEmu48LegacyRPLObjectTypeString = 4
} HPEmu48LegacyRPLObjectType;

/*
 * Decode the first complete unpacked RPL object in `nibbles` into a
 * human-readable NUL-terminated string. Integer/Real/Complex use a fixed '.'
 * decimal point; String bytes in 0x20..0x7E are copied as-is and other bytes
 * become '?'. Recognised-but-unsupported object classes return OK with *type
 * set to Unsupported and an empty string. Returns InvalidArgument for
 * NULL/empty input or a nibble above 15, MalformedObject for truncated or
 * corrupt objects, and BufferTooSmall when `capacity` is insufficient (text is
 * still NUL-terminated up to capacity-1).
 */
HPEmu48LegacyStatus hpemu48_legacy_rpl_decode_object(
    const uint8_t *nibbles,
    size_t count,
    char *text,
    size_t capacity,
    HPEmu48LegacyRPLObjectType *type
);

/* ── SD card directory management ─────────────────────── */

/*
 * Mount an existing host directory as the virtual SD card. Only one
 * directory may be mounted at a time.
 */
HPEmu48LegacyStatus hpemu48_legacy_sd_mount(const char *path);

/* Unmount the currently mounted SD card directory (idempotent). */
HPEmu48LegacyStatus hpemu48_legacy_sd_unmount(void);

/* Returns non-zero when a card directory is mounted. */
uint8_t hpemu48_legacy_sd_is_mounted(void);

/*
 * Query the containing host volume's capacity.
 * Returns HPEmu48LegacyStatusOK on success, InvalidArgument if either
 * pointer is NULL, or ROMNotLoaded if no directory is mounted.
 */
HPEmu48LegacyStatus hpemu48_legacy_sd_get_info(
    uint64_t *outTotalBytes,
    uint64_t *outTotalSectors
);

/*
 * Create a dedicated virtual-card directory at `path`. The directory must
 * not already exist.
 */
HPEmu48LegacyStatus hpemu48_legacy_sd_create_directory(const char *path);

#ifdef __cplusplus
}
#endif

#endif
