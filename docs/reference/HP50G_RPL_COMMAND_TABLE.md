# Extracting the HP 50g RPL command address table

These notes cover algebraic objects in HP 50g ROM 2.15, the location and layout of the
command table, addresses identified on a running ROM, and repeatable collection methods.
The goal is to reconstruct the actual formula from an RPL object. Inferences are marked
separately from direct observations.

**Correction, 2026-10-11.** The old alignment paired one record's name with the next
command. A CPU address also needs bank translation before use as a physical nibble
offset. Static checks now cover 85 complete metadata records and the library name index.
See [`HP50G_ROM_REVERSE_ENGINEERING.md`](../emulator/HP50G_ROM_REVERSE_ENGINEERING.md).
The list of 58 built-ins below records historical key-entry coverage only.

## 1. Findings

- A `DOSYMB` algebraic object uses **RPN postfix order**. Operands precede commands,
  and `SEMI` terminates the object. The command itself is a **5-nibble Saturn ROM address**.
- The nibble stream from `read_stack` stores the least significant hexadecimal digit first.
- The ROM contains 85 fixed-size symbolic metadata records starting at physical nibble
  `0x17DC3A`, with a stride of **32 nibbles**. The command address starts at offset
  **0**, arity at **5**, and name at **18**.
- Calculator experiments identified **58 built-ins** (59 records because `NEG` has two
  indices) and **6 library commands**.
- A library command outside this table uses `DOROMP` (`0x02E92`), then a 3-nibble
  library number and a 3-nibble command number.
- For algebraic objects the host's `read_stack` returns `objectType=unsupported`
  without `text`. The agent decodes `nibblesBase64` deterministically into a linear
  formula and LaTeX. Section 10 lists the implementation files.

## 2. ROM identity and scope

```text
File    emu48/hp4950emurom/rom.49g (local, read-only, excluded from Git)
Size    2,097,152 bytes
SHA-256 b01c13e24a692f35e6087106d58ec205b4696d5b5e35d57f8f94015f8bb1f1ca
Model   HP 50g (Saturn `Q` type)
```

Each packed ROM byte at index `i` holds nibble `2i` in its low half and `2i+1` in its
high half. Physical nibble offsets refer to this expanded sequence. The byte offset is
`nibble / 2`, with even nibbles in the low half. Command entry points and constants use
**CPU/RPL addresses**. Apply bank mapping first. For this sample, the resident low window
in bank 1 maps to physical offset `0x40000 + CPU address`.

## 3. Nibble layout of algebraic objects

### 3.1 Digit order

The implementation of `hpemu48_rpl_pack_nibbles` in `Sources/Emu48LegacyCore/LegacyRPL.c`
establishes the order.

```c
for (size_t index = 0; index < count; ++index)
    value |= (DWORD)nibbles[index] << (index * 4);
```

**`nibbles[0]` is the least significant digit.** The stream `8 B A 2 0` decodes to
`0x02AB8`. Reading it as `0x8BA20` would reverse the digit order.

### 3.2 Prolog constants

The following values from Emu48 Plus `RPL.C` agree with both
`Sources/Emu48LegacyCore/LegacyRPL.c` and observed stack objects.

| Prolog | Value | Meaning |
|---|---|---|
| `DOINT` | `0x02614` | Exact integer |
| `DOBINT` | `0x02911` | System binary |
| `DOREAL` | `0x02933` | Real |
| `DOCMP` | `0x02977` | Complex |
| `DOCSTR` | `0x02A2C` | String |
| `DOLIST` | `0x02A74` | List |
| `DOSYMB` | `0x02AB8` | **Algebraic object** |
| `DOEXT` | `0x02ADA` | Unit |
| `DOCOL` | `0x02D9D` | Program |
| `DOIDNT` | `0x02E48` | Global name |
| `DOLAM` | `0x02E6D` | Local name |
| `DOROMP` | `0x02E92` | **XLIB Library name** |
| `SEMI` | `0x0312B` | Terminator |

The fallback in `RPL_ObjectSize` for unknown prologs is `default: l = 5`. It handles a
5-nibble command or secondary object, providing direct evidence for bare command addresses.

### 3.3 Captured objects

These calculator objects were read with `read_stack` and decoded. `X` is a variable
name and `2` is a constant.

```text
'X^2'  →  DOSYMB(0x02AB8) │ DOIDNT "X" │ 0x273C2 │ 0x3A097 │ SEMI(0x0312B)
'X+2'  →  DOSYMB          │ DOIDNT "X" │ 0x273C2 │ 0x39B58 │ SEMI
'X-2'  →  DOSYMB          │ DOIDNT "X" │ 0x273C2 │ 0x39CFC │ SEMI
```

The third field stays at `0x273C2`, the constant `2`. The fourth field changes with the
operator. These samples show postfix order and a command address at the operator position.
The constant `1` at `0x273B6` lies next to `2`, suggesting a small integer table.

Multi-argument commands also use postfix order.

```text
∫(1,2,X,X)  →  DOSYMB │ 1 │ 2 │ 'X' │ 'X' │ 0x3D47E │ SEMI
∂X(X)       →  DOSYMB │ 'X' │ 'X' │ 0x3D258 │ SEMI
Σ(X,X,1,2)  →  DOSYMB │ 'X' │ X │ 1 │ '2' │ 0x3D503 │ SEMI
```

Operands of `∫`, `Σ`, and `∂` can themselves be wrapped in a `DOSYMB`. Decode nested
algebraic objects recursively instead of assuming a bare name.

### 3.4 Small integer constants in ROM

Algebraic objects refer to small integers via bare 5-nibble addresses of constant objects
in ROM. The following addresses came from `'X^N'` for N = 0…9.

| N | Constant address | N | Constant address |
|---:|---|---:|---|
| 0 | `0x273AB` | 5 | `0x273E6` |
| 1 | `0x273B6` | 6 | `0x273F2` |
| 2 | `0x273C2` | 7 | `0x273FE` |
| 3 | `0x273CE` | 8 | `0x2740A` |
| 4 | `0x273DA` | 9 | `0x27416` |

For N = 1…9, the address is `0x273B6 + (N-1) × 12` with a stride of 12 nibbles.
The separate constant `0` lives at `0x273AB`.

These are CPU addresses. On 2026-10-11 each physical object in bank 1 was checked.
Zero has a single-nibble BCD payload `[0]`. Values 1…9 have `[N,0]`.
Allow zero without the usual digit-plus-sign minimum.

**These addresses are outside the command table.** Check for constants first. Treating
one as an unknown command can prevent reconstruction of the entire formula.

### 3.5 BCD layout of exact integers (`DOINT`)

The following payloads were observed for `12`, `345`, and `1000`.

```text
12   → prolog │ length 8  │ [2,1,0]
345  → prolog │ length 9  │ [5,4,3,0]
1000 → prolog │ length 10 │ [0,0,0,1,0]
```

The layout is `prolog(5) + length(5) + BCD payload`.

- Total size is `5 + length` nibbles.
- Digits begin with the least significant. The final nibble holds the sign
  (`0` for positive, nonzero for negative in the samples).
- For `12` the payload `[2,1,0]` gives digits `2` and `1` followed by sign `0`.

## 4. Command entry table

### 4.1 Location

All 59 identified addresses fall in one fixed-width table.

```text
Start of contiguous records   physical nibble 0x17DC3A, 85 records
Division record               physical nibble 0x17DCFA (file 0x0BEE7D, low)
Stride                        32 nibbles (16 bytes)
Command address               offset 0, 5 nibbles, little-endian
Arity                         offset 5, 1 nibble
Checked                       59/59 matches
```

The old formula `0x17DCE0+26+32*index` still reads the same command field, so the
historical list needs no shift. It cannot identify the start of a whole record.
`0x17DCE0+12` refers to `=` while `+26` already gives the address of `/`.

### 4.2 Fields

| Offset | Length | Interpretation |
| --- | --- | --- |
| 0 | 5 nibbles | Saturn CPU/RPL command address |
| 5 | 1 nibble | **Arity** (observed 1, 2, 3, 4) |
| 6, 11 | 5 nibbles each | Field address plus signed 20-bit displacement to one of two handler families |
| 16 | 2 nibbles | Name length, up to 5 characters |
| 18 | 10 nibbles | Five-character name, padded with spaces |
| 28 | 4 nibbles | Tail field with unknown meaning |

Cross-checks gave arity 4 for `∫` and `Σ` and 2 for `∂`, matching their measured
arguments. `MAX`, `MIN`, `RND`, `TRNC`, `COMB`, and `PERM` each required 2 arguments.
The unary functions had arity 1, and comparisons and arithmetic had arity 2.

**Correction, 2026-10-11.** The `0xF9xxx` and `0xFAxxx` fields fit relative handler
addresses. For each field, 47 records lead to a common physical entry point,
`0x1773E8` and `0x178B3F` respectively. Names are inline. The specific roles of the
handlers and the tail field remain unverified.

### 4.3 Table order and address order

Command addresses are **nonmonotonic**. `AND`, `OR`, and `XOR` occur at #8, #9, and #10,
while `NOT` occurs at #60. Collect each identity separately. Address proximity alone
cannot identify a command.

## 5. Identified commands

### 5.1 Built-ins (58 commands, 59 records)

| Index | Address | Arity | Command |
|---:|---|---:|---|
| -5 | `0x3ABFD` | 1 | `FACT` |
| -1 | `0x398B9` | 2 | `=` |
| 0 | `0x39F49` | 2 | `/` |
| 1 | `0x3A097` | 2 | `^` |
| 2 | `0x3A9B7` | 1 | `EXP` |
| 8 | `0x3CA07` | 2 | `AND` |
| 9 | `0x3CA8D` | 2 | `OR` |
| 10 | `0x3CB7A` | 2 | `XOR` |
| 11 | `0x3D258` | 2 | `PARTIAL` (∂) |
| 12 | `0x39B58` | 2 | `+` |
| 13 | `0x39CFC` | 2 | `-` |
| 14 | `0x39DE8` | 2 | `*` |
| 16 | `0x3CD21` | 2 | `!=` |
| 17 | `0x3CE42` | 2 | `<` |
| 18 | `0x3CEE1` | 2 | `>` |
| 19 | `0x3CF80` | 2 | `<=` |
| 20 | `0x3D01F` | 2 | `>=` |
| 21 / 22 | `0x39976` | 1 | `NEG` (two records at the same address) |
| 24 | `0x39A07` | 1 | `ABS` |
| 25 | `0x3D47E` | 4 | `INTEGRAL` (∫) |
| 26 | `0x3A442` | 1 | `SQRT` |
| 27 | `0x3D503` | 4 | `SIGMA` (Σ) |
| 30 | `0x3A57C` | 1 | `SIN` |
| 31 | `0x3A5D0` | 1 | `COS` |
| 32 | `0x3A624` | 1 | `TAN` |
| 33 | `0x3A756` | 1 | `ASIN` |
| 34 | `0x3A7DC` | 1 | `ACOS` |
| 35 | `0x3A844` | 1 | `ATAN` |
| 36 | `0x3A678` | 1 | `SINH` |
| 37 | `0x3A6C2` | 1 | `COSH` |
| 38 | `0x3A70C` | 1 | `TANH` |
| 39 | `0x3A88E` | 1 | `ASINH` |
| 40 | `0x3A8D8` | 1 | `ACOSH` |
| 41 | `0x3A94F` | 1 | `ATANH` |
| 42 | `0x3A4EF` | 1 | `SQ` |
| 43 | `0x3AA73` | 1 | `LOG` |
| 44 | `0x3AAE5` | 1 | `ALOG` (same as `10^X`) |
| 45 | `0x3AA01` | 1 | `LN` |
| 46 | `0x3A32B` | 1 | `INV` (same as `1/X`) |
| 47 | `0x3AC3D` | 1 | `IP` |
| 48 | `0x3AC87` | 1 | `FP` |
| 49 | `0x3AD65` | 1 | `XPON` |
| 50 | `0x3AB6F` | 1 | `EXPM` |
| 52 | `0x3A3EE` | 1 | `SIGN` |
| 53 | `0x3AD1B` | 1 | `CEIL` |
| 54 | `0x3ACD1` | 1 | `FLOOR` |
| 55 | `0x3B02E` | 1 | `MANT` |
| 56 | `0x3A390` | 1 | `ARG` |
| 57 | `0x39A6C` | 1 | `CONJ` |
| 58 | `0x3B819` | 1 | `RE` |
| 59 | `0x3B87E` | 1 | `IM` |
| 60 | `0x3CB13` | 1 | `NOT` |
| 65 | `0x3AE2B` | 2 | `MIN` |
| 66 | `0x3ADA5` | 2 | `MAX` |
| 67 | `0x3B477` | 2 | `PERM` |
| 68 | `0x3B423` | 2 | `COMB` |
| 69 | `0x3AEB1` | 2 | `RND` |
| 72 | `0x3AF3E` | 2 | `TRNC` |

**Aliases.** `ALOG` = `10^X`, `INV` = `1/X`. Entries #21 and #22 both point to `NEG`.

### 5.2 Library commands (`DOROMP`, 6 entries)

Each 11-nibble object contains `DOROMP` (`0x02E92`), a 3-nibble library number,
and a 3-nibble command number. **These addresses are outside the table above.**

| Library | Command number | Command |
|---|---|---|
| `0x314` | `0x028` | `QUOT` |
| `0x314` | `0x02A` | `REMAINDER` |
| `0x314` | `0x02C` | `GCD` |
| `0x314` | `0x02D` | `LCM` |
| `0x0DE` | `0x004` | `PSI` |
| `0x0DE` | `0x007` | `GAMMA` |

Observed encoding of a library call

```text
GCD(X,2)  →  ... 2 9 E 2 0 │ 4 1 3 │ C 2 0 │ ...     DOROMP + lib=0x314 + cmd=0x02C
```

The Size column in the Advanced User's Reference (AUR) independently agrees with the
classification in section 8. Each of the 6 library commands uses `5.5` bytes. The built-ins
in section 5.1 each use `2.5` bytes.

### 5.3 Symbolic constants and fixed arity (2026-12-16)

- For `∫(0,1,X^4*(1-X)^4/(1+X^2),'X')`, the running ROM returned an algebraic object
  representing `-(7·π−22)/7`. Its bare address `0x39AC7` refers to `π` outside the 85
  metadata records. `tools/packages/shared/src/rpl-object.ts` lists it in
  `RPL_ROM_SYMBOL_CONSTANTS` and renders it as `\pi` in LaTeX.
- Within algebraic objects, `+`, `*`, `AND`, `OR`, and `XOR` consume two operands from
  the stack, as specified by the entry table. A variable-arity decoder would consume
  unrelated lower nodes. The integrand above has `/` immediately after `+`. Absorbing
  the numerator into `+` leaves just one of the two operands needed by `/`.
- Negative integer constants `-1` through `-9` start at `0x2739F` and descend in steps
  of 12 nibbles. Their `DOINT` objects in ROM bank 1 contain a digit and sign nibble
  `9`. A measured limit of `-1/6` used `0x2739F` for `-1`.
- `DOMATRIX` (`0x02686`) is a sequence terminated by `SEMI`. Scalars form a vector.
  A sequence of row containers forms a matrix. The decoder recovers both `formula`
  and LaTeX for integer vectors and matrices.

## 6. Collection methods

The following four methods worked in the experiments, in order of reliability.

1. **Construct and compare.** Use the calculator keys to form an algebraic object
   containing the operator. Fetch nibbles with `read_stack` and compare with a baseline
   object to locate the command field. This works for operators with direct key entry,
   including arithmetic, comparisons, and trigonometry.
2. **Type a function name with ALPHA.** In algebraic entry, type the name one letter
   at a time, construct `NAME(X)` or `NAME(X,2)`, and extract its address. Supply every
   argument the arity requires for the object to reach the stack. See the ALPHA column
   in [`HP50G_KEY_FUNCTIONS.md`](HP50G_KEY_FUNCTIONS.md).
3. **Navigate the menu.** Follow the path in AUR Appendix I and choose the command in
   the corresponding CHOOSE list. This works for infix operators that ALPHA cannot enter.
4. **Slide a window.** Move a 5-nibble window one position at a time across the
   `read_stack` result. Match entry addresses directly. This avoids depending on a
   structural parser that might lose its place in a complex object. It can also locate
   `DOROMP` library commands.

## 7. Observations during collection

1. **Dismiss syntax errors with `F6` (OK).** The `on` key cannot dismiss
   `! Invalid Syntax` after invalid algebraic input. An uncleared dialog caused all 10
   cases in one early batch to fail. Before each case check for `F6: OK`, `Invalid`,
   or `Syntax` and press `F6` if present. Continue only from `{HOME}` with no `ALG`
   in the header, outside algebraic entry.
2. **Scroll CHOOSE lists with the arrow keys.** When flag 117 does not select SOFT menus,
   a modal list appears. Digits move the highlight. Confirm with `F6` (OK), scroll with
   up and down, and remember that `NXT` has no effect in a CHOOSE dialog.
3. **Insert infix operators from menus.** The manual lists `MOD`, `AND`, `OR`, and `XOR`
   as infix operators, as in `y MOD x` or `1 AND 1`. Typing them with ALPHA joins them
   to an adjacent operand as a name.
4. **Supply both arguments.** With only one argument, `TRNC(x,y)`, `PSI(x,y)`, and
   `GCD(a,b)` do not reach the stack.
5. **Recover the formula from the object.** The display uses large rotated glyphs for
   algebraic objects. In the experiment `read_display_text` returned `X` and missed the
   superscript `2`. The display raises the exponent and draws no `^` character.

## 8. AUR Appendix I, Command Menu-Path Table

Appendix I of `reference/hp50g-advanced-users-reference-en.pdf` lists 818 commands
(808 visible in CAT). Columns include Command, Type, Library, Size, Keys (menu path),
menu number, and version.

- **Size** identifies addressing. `2.5` bytes means a direct 5-nibble address. `5.5`
  bytes means a `DOROMP` library command. The 85 symbolic records here cover a specialized
  subset. Size alone cannot establish that a direct command appears in this table.
- **Keys** gives paths such as `PRG TEST NXT` for `AND`, `MTH REAL` or `ARITH MODUL`
  for `MOD`, `ARITH POLY NXT` for `GCD`/`LCM`, and `MTH NXT SPECIAL` for `PSI`/`GAMMA`.
- In the Keys legend, `key 95.1` means row 9, column 5. `.1` means unshifted and `.2`
  means left shift. `/` separates alternatives, and `[]` marks optional steps.
- Appendix I describes SOFT menus. For CHOOSE lists use the arrow-key procedure in
  section 7, item 2.

The extracted User's Guide text in `.build/skill-work/ug/*.txt` also describes calling
forms. For instance, `03-real-numbers.txt` identifies `MOD` as infix and `TRNC(x,y)`
and `PSI(x,y)` as binary functions.

## 9. Coverage and remaining questions

- Static analysis recovered ROM labels for about 19 previously unknown entries. The
  decoder table reflects the historical 58 built-ins. A label in the ROM analysis alone
  does not establish product support.
- The roles of the two relative handlers, the meaning of the final 4 nibbles, the runtime
  consumers of the 85 records, and the meaning of the terminator still require tracing.
- Static extraction found 215 library names. All 214 reverse index entries agreed.
  Other library formats, unnamed slots, and CRCs remain unverified. This is a partial catalog.
- The calling forms or existence of `ERF` and `DTAG` remain undetermined.
- The host's `HPEmu48LegacyRPLObjectType` still has no algebraic case. For these objects,
  `read_stack` returns `objectType=unsupported`. The agent decodes `nibblesBase64`.
  If the core gains this capability, let the host take precedence.
- **Coverage update, 2026-12-26.** At the time of the original experiments there was
  insufficient evidence for `DOBINT`, `DOREAL`, or `DOCMP`, lists, programs, and units.
  The current shared decoder handles real and complex BCD values and `decodeStackObject`
  can read lists. Inside a formula the parser still rejects lists, programs, and units.
  Do not infer support for system binary values or unrecognized commands.

## 10. References and implementation

- `emu48/e48sp67plus/emu 48 plus source/RPL.C` defines the prologs and
  `RPL_ObjectSize`, including `default: l = 5` and the `DOSYMB` branch.
- `emu48/e48sp67plus/emu 48 plus source/DISRPL.C` contains `DoSymb`, which emits a
  token stream without reconstructing the formula, and the `ObjDecode` table.
- `Sources/Emu48LegacyCore/LegacyRPL.c` defines `hpemu48_rpl_pack_nibbles` for digit
  order, `hpemu48_legacy_rpl_pick` for `read_stack`, and prolog constants.
- `Sources/Emu48LegacyCore/include/Emu48LegacyCore.h` declares `hpemu48_legacy_rpl_pick`,
  `hpemu48_legacy_rpl_decode_object`, and `HPEmu48LegacyRPLObjectType`.
- `Sources/Mac50g/CalculatorControlService.swift` defines the `read_stack` JSON-RPC fields.
- `reference/hp50g-advanced-users-reference-en.pdf` contains the Command Menu-Path Table
  in Appendix I and the character code table in Appendix J.
- [Font extraction](HP50G_SYSTEM_FONT_EXTRACTION.md) covers nibble packing. The
  [keyboard tables](HP50G_KEY_FUNCTIONS.md) show all 51 keys and their ALPHA letters.
- [Shared decoder](../../tools/packages/shared/src/rpl-object.ts) implements the prologs,
  entry addresses, ROM constants, and library tables in sections 3–5. It exports
  `decodeRPLObject` and `decodeStackNibbles`.
- [Decoder tests](../../tools/packages/shared/test/rpl-object.test.ts) exercise the
  captured nibbles, including binary, unary, and nested operands, constants, truncated
  objects, and addresses outside the table.
- [Formula enrichment](../../tools/packages/mac50g-agent/src/stack-formula.ts) adds
  `formula` and `latex` to `read_stack` tool results for the model and defers to the
  host when the host has already decoded the object.
