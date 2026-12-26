# Extracting HP 50g SYSTEM 6/7/8 and header MiniFont bitmaps

These notes document the locations, object layouts, ROM addressing, character mapping,
extraction interfaces, and LCD checks for the small `FONT6`, `FONT7`, and `FONT8` system
fonts and the Type 27 MiniFont in the HP 50g ROM 2.15 header. Use them to verify
deterministic glyph matching and display recognition. The large proportional or composite
fonts in the Equation Writer (EQW) are outside this investigation.

**Correction, 2026-10-11.** The code addresses in section 8 depend on bank state. Reset
bank 0 and resident bank 1 have different contents at `0x026FE`. A GOTO in the former
cannot establish object execution in the latter. The verified physical locations and
bitmap bytes are unchanged.

## 1. Findings

- `FONT6`, `FONT7`, and `FONT8` are independent Type 30 Font objects with prolog
  `DOEXT2=0x02BCC`.
- All three are in physical bank 3 of `rom.49g`. Use `Bank_FF=0x00006` for their
  high Saturn ROM window.
- Each table has 256 slots, indexed directly by codes `0...255` without another lookup.
- A slot contains 16 nibbles, or 8 row bytes, top to bottom. Bit 0 is the leftmost pixel.
- The stored slot is 8×8. Bits 6 and 7 are zero in every row, giving an effective width
  of 6 pixels. Heights are 6, 7, and 8 respectively. Unused bottom rows remain in storage.
- The tables are independent. Comparing FONT6/FONT7, FONT7/FONT8, and FONT6/FONT8 gives
  244, 227, and 248 differing character slots, respectively. Truncating FONT8 at runtime
  would give different results.
- `DOMINIFONT=0x026FE` tags a separate Type 27 MiniFont object. No register ABI has
  been established for passing a character code, font height, and LCD destination to
  that address as a FONT6/7/8 renderer. Code at that address depends on bank state.
- The LCD header uses this Type 27 MiniFont. Each of its 256 directly indexed slots holds
  6 nibbles forming a 4×6 glyph. Bit comparisons against a real header recovered
  `RAD XYZ HEX R= 'X'` and `{HOME}`.
- The bottom menu uses inverted Type 27 glyphs. Bit comparisons recovered
  `EDIT VIEW RCL STO► PURGE CLEAR`. Verify all six button borders before inverting only
  their interiors. Never search by inverting the whole display.

## 2. ROM identity and scope

The file offsets below apply only to the packed ROM used in this experiment.

```text
File    emu48/hp4950emurom/rom.49g
Size    2,097,152 bytes
SHA-256 b01c13e24a692f35e6087106d58ec205b4696d5b5e35d57f8f94015f8bb1f1ca
```

Expand each packed byte into the low nibble followed by the high nibble, giving
`0x400000` nibbles. `4950_215.bin` is an update image. `2.15.ROM` uses a different
size and wrapper too. Convert each container before reusing logical Saturn layouts
or deriving file offsets.

## 3. Q-model Saturn ROM mapping

### 3.1 Mapping formula

For a 20-bit Saturn `address` and bank-select address `Bank_FF`, use the following mapping.

```text
latch = (Bank_FF >> 1) & 0x3F

if address & 0x40000 != 0:
    bank = latch & 0x0F
else:
    bank = latch >> 4

offset = address & 0x3FFFF

expandedNibbleOffset =
    (bank * 0x40000 + offset) % expandedROMNibbleCount

packedByteOffset = expandedNibbleOffset >> 1
packedNibble     = expandedNibbleOffset & 1 ? high : low
```

`0x40000` is the ROM view bit. Each physical bank spans `0x40000` nibbles.
`hpemu48_rom_index` in `LegacyMemoryBus.c` implements the mapping. The public read-only
queries expose it directly.

```c
hpemu48_legacy_resolve_rom_address(...)
hpemu48_legacy_copy_rom_nibbles(...)
```

Both functions take an explicit bank-select address and preserve the running
emulator's `Chipset.Bank_FF`.

### 3.2 Font bank

All three Font objects use the same selection.

```text
Bank_FF = 0x00006
latch   = (0x00006 >> 1) & 0x3F = 3
```

The three addresses have the `0x40000` view bit set. This selects the low four bits of
`latch`, yielding physical bank 3. For example, FONT8 starts at `0x40D42`.

```text
bank                    = 3
offset                  = 0x00D42
expandedNibbleOffset    = 3 * 0x40000 + 0x00D42
                         = 0x0C0D42
packedByteOffset        = 0x0C0D42 >> 1
                         = 0x0606A1
packedNibble            = low
```

## 4. Exact FONT6/7/8 locations

| Command | Object | Saturn object | Saturn glyphs | Expanded object | Expanded glyphs | Packed object | Packed glyphs |
|---|---|---:|---:|---:|---:|---:|---:|
| `FONT8` | `SYSTEM 8` | `0x40D42` | `0x40D64` | `0x0C0D42` | `0x0C0D64` | `0x0606A1 low` | `0x0606B2 low` |
| `FONT7` | `SYSTEM 7` | `0x41D73` | `0x41D95` | `0x0C1D73` | `0x0C1D95` | `0x060EB9 high` | `0x060ECA high` |
| `FONT6` | `SYSTEM 6` | `0x42DA4` | `0x42DC6` | `0x0C2DA4` | `0x0C2DC6` | `0x0616D2 low` | `0x0616E3 low` |

The Saturn glyph address starts at character slot 0. For character `code` the slot starts here.

```text
glyphSaturnAddress(code) = glyphBase + code * 16
```

## 5. Type 30 Font object layout

All three tables share the same layout. Only height, name, and the 4096-nibble bitmap payload differ.

```text
Nibble offset     Length     Contents
+0x00             5          prolog = 0x02BCC (DOEXT2)
+0x05             5          size = 0x0101D
+0x0A             2          height = 6 / 7 / 8
+0x0C             2          identifier = 0
+0x0E             2          nameLength = 8
+0x10             16         "SYSTEM 6" / "SYSTEM 7" / "SYSTEM 8"
+0x20             2          repeatedNameLength = 8
+0x22             4096       256 fixed 16-nibble slots
```

The size field counts from its own start.

```text
0x0101D = 5 + 2 + 2 + 2 + 16 + 2 + 4096
Total size = 5-nibble prolog + 0x0101D = 0x01022 nibbles
```

Extraction checks the prolog, size, height, identifier, name, and repeated name length.
Any mismatch returns `HPEmu48LegacyStatusMalformedObject`, preventing accidental
generation of bogus fonts from the wrong ROM or address.

## 6. Decoding one slot

Each slot contains 16 consecutive nibbles.

```text
nibble 0,1   -> row 0
nibble 2,3   -> row 1
...
nibble 14,15 -> row 7
```

Combine each pair into a row and read the pixels in this order.

```text
rowByte = nibble0 | (nibble1 << 4)
pixel(x) = (rowByte >> x) & 1
x = 0 is the leftmost pixel
```

The FONT8 glyph for `A` (code `0x41`) illustrates this layout.

```text
Rows    0E 11 11 1F 11 11 11 00

.###..
#...#.
#...#.
#####.
#...#.
#...#.
#...#.
......
```

Match the 6 active pixels of each 8-bit row. Bits 6 and 7 have no effect on spacing.

## 7. Character mapping

The code directly indexes a slot. Its meaning depends on HP's character set. ASCII or
ISO-8859-1 alone cannot decode the full range.

### 7.1 Ranges

- `0x00...0x1B` are control characters. Most use the default placeholder glyph.
- `0x1C` is the insert cursor `◄`.
- `0x1D` is the overwrite cursor `█`.
- `0x1E` and `0x1F` mark left and right truncation.
- `0x20...0x7E` cover printable ASCII.
- `0x7F` is the shaded box `▒`.
- `0x80...0xA0` are HP calculator extensions.
- `0xA1...0xFF` largely follow ISO-8859-1 with a few HP-specific meanings.

### 7.2 HP extensions

| Code | Symbol | Code | Symbol | Code | Symbol |
|---:|---|---:|---|---:|---|
| `80` | `∠` | `8B` | `≠` | `96` | `λ` |
| `81` | `x̅` | `8C` | `α` | `97` | `ρ` |
| `82` | `∇` | `8D` | `→` | `98` | `σ` |
| `83` | `√` | `8E` | `←` | `99` | `τ` |
| `84` | `∫` | `8F` | `↓` | `9A` | `ω` |
| `85` | `Σ` | `90` | `↑` | `9B` | `Δ` |
| `86` | `►` | `91` | `γ` | `9C` | `Π` |
| `87` | `π` | `92` | `δ` | `9D` | `Ω` |
| `88` | `∂` | `93` | `ε` | `9E` | `■` |
| `89` | `≤` | `94` | `η` | `9F` | `∞` |
| `8A` | `≥` | `95` | `θ` | `A0` | `€` |

Three other mappings deserve special attention.

```text
0xAD -> −  negative
0xB5 -> μ  mu
0xDF -> β  beta
```

The `characters` array in `assets/hp50g-system-fonts-2.15.json` contains all 256
Unicode or control-character descriptions. The index and `code` both equal the ROM
slot number. The source is Appendix J, “ASCII Character Codes and Translations,” in the
local read-only `reference/hp50g-advanced-users-reference-en.pdf`.

## 8. Interpreting `DOMINIFONT`

### 8.1 Distinguishing the object tag from a renderer

`LegacyRPL.c` defines the following constant.

```c
#define HP_EMU48_RPL_DOMINIFONT 0x026FE
```

Both switch branches use the prolog to size an object with a length field. Neither
jumps to `0x026FE` to draw text. Upstream `DISRPL.C` decompiles a
`MINIFONT <hexstream>` object without blitting to the LCD.

Disassembling `0x026FE` in **reset bank 0** with upstream `DISASM.C` yielded this
first instruction.

```text
026FE  GOTO -0059F [0215F]
```

This result applies only to reset bank 0. A second check on 2026-10-11 mapped CPU
`0x026FE` in resident low-window bank 1 to physical `0x0426FE`. The instructions
were `D=D-1 A; HS=0 0; GOC 02716; D1-=5; DAT1=A A`, followed at `0x0270C` by
`A=DAT0 A; D0+=5; PC=(A)`, consistent with an RPL push and continuation. An object
tag alone cannot establish a drawing function at the corresponding code address.

The proposed rendering register contract remains unverified in all four respects.

```text
Character code input register        unknown
FONT6/7/8 height input register       unknown
LCD destination address register     unknown
Glyph pointer or bitmap output       unknown
```

There is no evidence for setting PC to `0x026FE` and passing these arguments to extract
glyphs. Static extraction suffices. The private evaluator calling convention remains
incomplete.

### 8.2 File location of `DOMINIFONT`

At reset, `Bank_FF=0` maps `0x026FE` to physical bank 0 of the low ROM window.

```text
Saturn address           0x026FE
Expanded nibble offset   0x0026FE
Packed file offset       0x00137F low
```

In resident bank 1, the same CPU address maps to physical nibble `0x0426FE`, packed
`0x02137F low`. The two locations have distinct contents. See the
[ROM analysis](../emulator/HP50G_ROM_REVERSE_ENGINEERING.md).

### 8.3 A separate Type 27 MiniFont object

The ROM also contains a 4×6 MiniFont object with the `DOMINIFONT` prolog.

```text
Bank_FF                  0x00006
Physical bank            3
Saturn object address    0x40731
Expanded object offset   0x0C0731
Packed object offset     0x060398 high
Size field               0x00607
```

This object has a different layout from `SYSTEM 6/7/8`. Its payload holds 256 glyphs
of 4×6 pixels, 6 nibbles each. The header takes 12 nibbles (prolog 5 + size 5 + ID 2),
so the glyphs start at Saturn `0x4073D`, expanded `0x0C073D`, packed `0x06039E high`.
Slot `code` starts at `0x4073D + code * 6`. Each nibble is one row from top to bottom,
with bit 0 on the left. The character mapping is shared with SYSTEM codes 0...255.

Bitwise matches in the real LCD header's aligned 4-pixel slots establish that the header
uses this font. The private RPL evaluator state for `DOMINIFONT` does not establish
a SYSTEM Font drawing ABI.

## 9. Extraction and data formats

### 9.1 C ABI

The core exposes these interfaces.

```c
HPEmu48LegacyStatus hpemu48_legacy_extract_hp50g_system_font(
    uint8_t height,
    uint8_t *rowBytes,
    size_t capacity,
    HPEmu48LegacySystemFontInfo *info
);

HPEmu48LegacyStatus hpemu48_legacy_extract_hp50g_minifont(
    uint8_t *rowBytes,
    size_t capacity,
    HPEmu48LegacySystemFontInfo *info
);
```

Valid `height` values are 6, 7, and 8. On success the following guarantees hold.

- `rowBytes` receives `256 * 8 = 2048` bytes.
- `rowBytes[code * 8 + row]` gives the row byte for the requested glyph.
- `info` identifies the bank, Saturn address, expanded and packed offsets, and nibble half.
- The function reads the ROM without changing the active bank, CPU, MMU, LCD, or RPL stack.

A successful `hpemu48_legacy_extract_hp50g_minifont` exports `256 * 6 = 1536` bytes.
The low 4 bits of `rowBytes[code * 6 + row]` hold one Type 27 row. The `info` result
locates the MiniFont object and its bitmaps as described above.

### 9.2 SwiftPM extractor

Regenerate the JSON and Swift data from the ROM with this command.

```bash
swift run HP50gFontExtractor \
  emu48/hp4950emurom/rom.49g \
  assets/hp50g-system-fonts-2.15.json \
  Sources/Mac50gHost/HP50gSystemFontData.swift
```

The JSON records the ROM filename, packed size, SHA-256, bitmap layout, bit order, prolog,
object length, and 256 character mappings. It includes location metadata and 256
`glyphRowsHex` strings for each FONT6/7/8 table and for the Type 27 MiniFont.

For a SYSTEM font, `glyphRowsHex[code]` contains 16 hexadecimal digits representing
8 row bytes from top to bottom. For example, the following value encodes one glyph.

```json
"0E11111F11111100"
```

For MiniFont, `glyphRowsHex[code]` contains 12 hex digits for 6 bytes with 4 active low
bits each. The glyph `A` (`0x41`) is `020507050500`.

## 10. Pixel comparisons against the running ROM

The following procedure used the actual LCD pixels. It made no inference from Vision
OCR, program counters, LCD hashes, or visually estimated coordinates.

1. Send JSON-RPC `press_keys` through the actual keyboard matrix and worker.
2. Obtain the full 131×80 binary frame through a side-effect-free `read_display`.
3. Crop complete 6×8 slots at positions produced by known input.
4. Convert the crops into row bytes with bit 0 on the left, matching the ROM layout.
5. Compare each pixel with the extracted FONT8 slot.

| Glyph | Code | Extracted FONT8 rows | LCD crop origin | Result |
|---|---:|---|---:|---|
| `7` | `0x37` | `1F10080402020200` | `(0,16)` | All 48 active pixels match |
| `A` | `0x41` | `0E11111F11111100` | `(0,64)` | All 48 active pixels match |
| `→` | `0x8D` | `0004081F08040000` | `(0,64)` | All 48 active pixels match |
| `0` | `0x30` | `0E11191513110E00` | `(12,64)` | All 48 active pixels match |

The corresponding bitmaps follow.

```text
7       A       →       0

#####.  .###..  ......  .###..
....#.  #...#.  ..#...  #...#.
...#..  #...#.  ...#..  #..##.
..#...  #####.  #####.  #.#.#.
.#....  #...#.  ...#..  ##..#.
.#....  #...#.  ..#...  #...#.
.#....  #...#.  ......  .###..
......  ......  ......  ......
```

The FONT8 row bytes for `π` were also established.

```text
00 00 1F 0A 0A 0A 0A 00
```

One real `π` was covered by the edit cursor. Another sat at the far right of the
display with its sixth blank column outside the frame. Neither provided a complete
6×8 crop. The four complete slots above exceeded the minimum of three real glyphs.

### 10.1 Type 27 header verification

The same 131×80 LCD dump held two 4×6 header rows at y=2 and y=8. Splitting at
4-pixel boundaries gave exact matches for every nonempty slot in the Type 27 table.

```text
y=2: x=0 R, 4 A, 8 D, 16 X, 20 Y, 24 Z, 32 H, 36 E, 40 X,
     x=48 R, 52 =, 60 ', 64 X, 68 '
y=8: x=0 {, 4 H, 8 O, 12 M, 16 E, 20 }
```

The line at x=44 separates status fields. Slots x=12, 28, and 56 are spaces. Reconstruction gives the following text.

```text
RAD XYZ HEX R= 'X'
{HOME}
```

`HP50gGlyphMatcherTests` retains the original pixel crop independently of the font table.

### 10.2 Inverted Type 27 menu verification

The menu spans y=73...79. Six 21-pixel buttons start at x=0, 22, 44, 66, 88, and 110
with one blank column between buttons. Solid borders run along y=73 and y=79.
Text occupies y=74...78. After verifying each complete border, invert y=74...79
within that button. Row 79 becomes the blank sixth row shared by the Type 27 capitals.
All 25 nonempty slots matched the ROM table bit for bit.

```text
x=3,7,11,15:          EDIT
x=25,29,33,37:        VIEW
x=49,53,57:           RCL
x=69,73,77,81:        STO►
x=89,93,97,101,105:   PURGE
x=111,115,119,123,127:CLEAR
```

Reconstruction yielded `EDIT VIEW RCL STO► PURGE CLEAR`. The tests preserve the actual
inverted LCD pixels. Another case requires rejection when the top border is missing,
even with inverted glyphs inside, to avoid treating ordinary dark rectangles as menus.
Evidence covers the standard six buttons and the tested uppercase and symbol slots.
Other menu styles and characters with descenders in row six remain unverified.

Full temporary frames stayed in `/tmp`. No runtime state, logs, or ROMs were committed.

## 11. Automated checks and consistency

`LegacySystemFontTests` uses a synthetic four-bank packed ROM to check the following.

- Q-model `Bank_FF` selection and packed low/high nibble addressing.
- Explicit ROM copies that preserve active `Bank_FF`.
- Full 256×8 exports for FONT6/7/8 and 256×6 exports for the Type 27 MiniFont.
- Corrupt objects, invalid heights, inadequate buffers, and missing ROMs.
- Rejection of damaged prolog, height, or name fields.

At the time of extraction, 363 XCTest and 30 Swift Testing cases passed with zero
failures. Running the generator again reproduced the workspace JSON byte for byte.
`codegraph sync .` and `git diff --check` were run.

## 12. Using the results

For deterministic readback, load the JSON or call the C ABI after loading the ROM.

1. Use Type 27 4×6 for header rows 0...13. Check menu borders before local inversion
   and Type 27 matching. Use FONT8 6×8 in the main area.
2. Choose FONT6/7/8 candidates using display state or line height. Keep the tables distinct.
3. Handle cursor overlap, inverted menus, right-edge clipping, and spacing separately.
4. Use `characters[code]` for Unicode and keep structured names for control characters.
5. Reserve Vision OCR for cases where glyph segmentation fails.

[Glyph matching](../../Sources/Mac50gHost/HP50gGlyphMatcher.swift) feeds `read_display_text`
with FONT8, Type 27 status lines, and locally inverted labels in verified six-key menus.
Entries 0172–0174, 0187, and 0191–0192 document integration and inverse-video regressions.
The following cases need separate checks.

- Nonstandard menus and Type 27 glyphs with a nonblank sixth row clipped by the five-row interior.
- Region-specific FONT6/7 selection based on display state.
- A complete LCD crop of `π` away from edges and the cursor.
- Offset mapping in other ROM containers.
- Private Type 27 MiniFont RPL evaluator state, independent of extraction and header matching.
- Large proportional or composite EQW fonts.

## 13. References and code

- `reference/hp50g-advanced-users-reference-en.pdf` covers character codes in Appendix J
  and documents the FONT6/7/8 commands.
- `reference/satrun/asmtut.pdf` covers Saturn assembly and object formats.
- `emu48/e48sp67plus/emu 48 plus source/DISASM.C` provides the Saturn disassembler used here.
- `emu48/e48sp67plus/emu 48 plus source/DISRPL.C` provides the MiniFont decompilation reference.
- `Sources/Emu48LegacyCore/LegacyMemoryBus.c` unpacks ROMs and maps Q banks.
- `Sources/Emu48LegacyCore/LegacySystemFont.c` verifies and extracts SYSTEM 6/7/8 and Type 27.
- `Sources/HP50gFontExtractor/main.swift` generates JSON and Swift data.
- `Tests/Emu48LegacyCoreTests/LegacySystemFontTests.swift` tests mapping and extraction.
- `assets/hp50g-system-fonts-2.15.json` contains all four fonts and the character mapping.
