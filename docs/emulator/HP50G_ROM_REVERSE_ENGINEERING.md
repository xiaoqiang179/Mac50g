# Reverse engineering the HP 50g emulator ROM 2.15

Investigation date 2026-10-11. The only target was `emu48/hp4950emurom/rom.49g`.

## 1. Findings and evidence limits

Direct inspection of the target file verified packed nibble encoding, 16 physical banks, boot
instructions, resident RPL objects, 85 symbol metadata records, 17 library objects, and 215 library
command names. All 214 reverse name index entries and 27 nonzero name-length buckets cross-checked
successfully.

Two corrections matter most.

- Command addresses such as `0x39B58` are Saturn CPU addresses. In this sample the corresponding
  object resides at physical nibble `0x079B58` in bank 1. Interpret addresses together with the
  bank and MMU state.
- Using `0x17DCE0` as the record base in the old command table pairs the previous name with the
  next command. The correct `/` record begins at physical nibble `0x17DCFA` and contains its own name.

This investigation did not fully decompile the CAS, numerical algorithms, equation editor, or all
menu control flow. It also did not perform a full interactive acceptance test or verify the CRC.
Agreement between static structures alone cannot establish which paths executed.

The investigation used the reverse-engineer-anything skill. REA `inspect_firmware_regions` returned
`capability_unavailable` because the macOS environment did not meet the Linux/Binwalk requirement.
The call produced no successful REA Evidence ID. The labels `E01` through `E08` are **local to this
report** and have no corresponding REA server Evidence IDs. Work continued with read-only binary
parsing and the original Emu48 disassembler.

## 2. Sample identity and physical layout (E01)

| Item | Result |
|---|---|
| Packed file size | `0x200000`, 2,097,152 bytes |
| Unpacked size | `0x400000`, 4,194,304 nibbles |
| SHA-256 | `b01c13e24a692f35e6087106d58ec205b4696d5b5e35d57f8f94015f8bb1f1ca` |
| Local package description | `HP 49gII/49g+/50g ROM 2.15` for emulators |
| Version text in ROM | `2.15` at physical nibble `0x74102`, in `Revision #2.15` |
| Copyright text in ROM | `Copyright HP 2009` at physical nibble `0x74114` |

The low nibble of file byte `i` occupies position `2i` and the high nibble occupies `2i+1`.
Multi-nibble integers start with the least significant nibble. See the original `FILES.C:560–615`.
Strings can also start on a high nibble, so a byte-aligned `strings` scan misses some entries.

Each bank contains `0x40000` nibbles, or `0x20000` packed bytes.

| Bank | Packed start | Byte entropy (bits/byte) | `FF` bytes |
|---:|---:|---:|---:|
| 0 | `0x000000` | 4.45964 | 66,025 |
| 1 | `0x020000` | 7.42250 | 307 |
| 2 | `0x040000` | 7.52077 | 257 |
| 3 | `0x060000` | 7.32320 | 565 |
| 4 | `0x080000` | 7.27048 | 1,590 |
| 5 | `0x0A0000` | 7.36354 | 3,728 |
| 6 | `0x0C0000` | 7.50662 | 1,207 |
| 7 | `0x0E0000` | 6.99250 | 12,119 |
| 8 | `0x100000` | 6.06723 | 33,577 |
| 9–15 | `0x120000`–`0x1E0000` | 0.00067 each | 131,067 each |

The 1,036,844 `FF` bytes account for 49.4406% of the file. Banks 9–15 each contain
`F0 <bank number> 00 00 00` at relative byte offsets `0x100..0x104`. All remaining bytes are `FF`.
The pattern establishes the presence of regular markers. Their consumers and meaning remain unknown.
Entropy alone cannot identify encryption or compression.

The first instruction and object structures use Saturn format. Do not load the entire file as ARM
or apply ARM addresses from the separate `4950_215.bin` image. A full nibble-string search found
no `KINPOUPDATEIMAGE`. This result cannot rule out embedded ARM fragments.
The [SD BUSCC report](HP50G_SD_BUSCC_REVERSE_ENGINEERING.md) covers the hardware firmware.
Its findings apply to a different sample.

## 3. CPU addresses, physical nibbles, and file offsets (E02)

The mapping below follows the original `MOPS.C:313–338,398–410`. It applies when I/O, RAM, a port,
a display overlay, or a Flash status window does not take precedence over the current access.

```text
a = cpuAddress & 0xFFFFF
b = (Bank_FF >> 1) & 0x3F
bank = (a & 0x40000) ? (b & 0xF) : (b >> 4)
physicalNibble = bank * 0x40000 + (a & 0x3FFFF)
fileByte = physicalNibble >> 1
phase = physicalNibble & 1        # 0=low, 1=high
```

The low window can select banks 0–3. The high window can select banks 0–15.
CPU address bit 19 can still produce a mirror, so `0x80000` does not automatically refer to
the second MiB of ROM. See `MOPS.C:365–392` for the full priority order.

| Use | CPU address | Required physical bank | Physical nibble | Packed byte/phase |
|---|---:|---:|---:|---|
| First GOTO after reset | `0x00000` | 0 | `0x000000` | `0x000000 low` |
| RPL object for `+` | `0x39B58` | 1 | `0x079B58` | `0x03CDAC low` |
| Integer constant 2 | `0x273C2` | 1 | `0x0673C2` | `0x0339E1 low` |
| FONT8 object | `0x40D42` | 3 | `0x0C0D42` | `0x0606A1 low` |

Selecting bank 1 in the low window requires `Bank_FF & 0x60 == 0x20`, as with `0x20` or `0x21`.
The reset state is `Bank_FF=0`. The original `CpuReset` is in `MOPS.C:635–670`.

## 4. Boot and RAM trampoline (E03)

A partial offline disassembly using the original `DISASM.C` directly produced the following listing.

```text
CPU    nibbles  Instruction
00000  6E10     GOTO 0001F
0001F  8EA210   GOSUBL 0014F
0014F  80A      RESET
00152  20       P=0
00154  3400100  LC(5) #00100
0015B  805      CONFIG
0015E  3400008  LC(5) #80000
00165  805      CONFIG
00168  805      CONFIG
0016B  01       RTN                  # Return to 00025
```

The existing real-ROM integration test
`testRepositoryROMExecutesThroughInitialMemoryConfiguration` also ran during this investigation.
One test passed with no skips. It checks the PC, cycles, and configuration results for each of
these 10 steps. The totals were 89 cycles, I/O base `0x100`, and a 256 KiB P0 at `0x80000`.
This is **direct execution evidence** through initial memory configuration only. Full cold-boot
acceptance still requires separate evidence.

Bank 0 contains a later static bank-switching path at `0x00519..0x0054A`.

```text
LC(5) #7F000; C=R0.F P; C=C+C X; CSL X; D0=C; CONFIG
C=0 A; RSTK=C
LC(5) #10C41; D1=#82B46; DAT1=C A; CD1EX; PC=C
```

Writing `#10C41` to RAM produces the nibble stream `14C01`, which decodes as `DAT0=C B; RTN`.
Execution therefore transfers to RAM for the bank-switching write.
The following deduction is conditional. If `P=0` and `R0[0]=k`, then `D0=0x7F000+k*0x20`.
Under `MOPS.C:882–905` the two-nibble write latches `Bank_FF=k*0x20+1` and returns to CPU address 0.
For `k=1` this yields `0x21`. No dynamic trace captured the instant when the boot scan finally
selected `k=1`. Keep this deduction separate from the observed trace.

## 5. RPL execution model and objects (E04)

Reading the known arithmetic entries in bank 1 as BIN5 values gives the following data.

```text
CPU 39B58 (+): 02D9D 26305 331B1 3035F 38266 026AC ...
CPU 39CFC (-): 02D9D 26305 331B1 3036C 38266 026AC ...
CPU 39DE8 (*): 02D9D 26305 331B1 303A7 38266 026AC ...
CPU 39F49 (/): 02D9D 26305 331B1 303E9 331BB 102FB ...
CPU 3A57C:     02D9D 26300 33111 305DA 3311B 109D2 ...
```

All begin with `DOCOL=0x02D9D`, identifying threaded RPL program objects. The following BIN5
values are thread tokens. Treating them as consecutive Saturn opcodes would misinterpret the data.
The tokens alone do not reveal the complete addition or trigonometric algorithms.

CPU address `0x026FE` in bank 1 has different contents from the same address in bank 0.

```text
026FE D=D-1 A
02700 HS=0 0
02703 GOC 02716
02706 D1=D1-5
02709 DAT1=A A
0270C A=DAT0 A
0270F D0=D0+5
02712 PC=(A)
```

The listing shows a stack push and two levels of indirect dispatch. The sequence starting at
`0x0270C` matches RPL2 in the original `APPLE.C:125–134` and performs
`A=read5(D0); D0+=5; PC=read5(A)`. Q-model `81B1` also calls this accelerated path
(`OPCODES.C:2447–2454`). A prolog value alone cannot establish a public glyph-rendering ABI
at that address.

Constants 0–9 all reside in bank 1. The CPU address for 0 is `0x273AB` and for 1–9 it is
`0x273B6+(N-1)*12`. The investigation verified `DOINT=0x02614`, length, and BCD payload for
each constant. The payload for 0 is `[0]` and the payload for 1–9 is `[N,0]`.
The constant 0 has a special single-nibble payload. Requiring every integer object to contain at least
one digit plus a sign would exclude this valid zero.

## 6. Correct symbol metadata alignment (E05)

The contiguous region spans physical nibbles `0x17DC3A..0x17E6DA`, excluding the upper bound,
and contains 85 records. A zero-termination pattern follows. This identifies a structural boundary.
The runtime consumer remains untraced. Of these records, 80 have entries other than `FFFFF`,
with 79 unique entry points. The duplicate belongs to two unary minus signs.
The five `FFFFF` entries are `,`, `:`, `ADD`, `lim`, and `()`. They are invalid as command addresses.

The `/` record at `0x17DCFA` illustrates the layout.

| Relative offset | Length (nibbles) | Contents |
|---:|---:|---|
| 0 | 5 | CPU/RPL entry `0x39F49` |
| 5 | 1 | Arity `2` |
| 6 | 5 | Relative handler entry field |
| 11 | 5 | Second relative handler entry field |
| 16 | 2 | Name length `1` |
| 18 | 10 | Five-byte slot containing `/` padded with spaces |
| 28 | 4 | Raw flags/identifier, exact meaning unverified |

Both relative fields resolve as `fieldAddress + signed20(read5(fieldAddress))`.
For each field, 47 records converge on one physical address, `0x1773E8` and `0x178B3F` respectively.
The original disassembler decodes consecutive register and memory operations at both locations,
supporting the interpretation that they are machine-code handler entries. Their role in parsing,
layout, or other tasks is still unknown. Do not interpret a `0xF9xxx` value as an absolute name address.

The table identifies previously unknown entries. Each name is a stored ROM label.
Identical-looking labels alone cannot establish object identity.

| Old index | CPU entry | Arity | ROM label |
|---:|---:|---:|---|
| 3 | `0x3A278` | 2 | XROOT |
| 4 / 5 / 6 / 7 | `0x2D777 / 0x2D74F / 0x2D759 / 0x2D763` | 2 each | `_ / * / / / ^` |
| 15 | `0x3CBF6` | 2 | `==` |
| 23 | `0x39CD5` | 1 | Unary `+` |
| 28 | `0x3D605` | 3 | `\|` |
| 29 | `0x3DBCA` | 2 | RATIO |
| 51 | `0x3AB2F` | 1 | LNP1 |
| 61 | `0x395F3` | 3 | IFTE |
| 62 | `0x3D7AC` | 1 | APPLY |
| 63 | `0x3B362` | 2 | %CH |
| 64 / 70 | `0x3B06E / 0x3B0AE` | 1 each | D→R / R→D |
| 71 | `0x3B2DC` | 2 | %T |
| 73 | `0x3B251` | 2 | % |
| 74 | `0x3AFCB` | 2 | MOD |
| 75 | `0x3D6F6` | 1 | QUOTE |

At old index -6, `!` points to `0x3ABAF`. At -5, `FACT` points to `0x3ABFD`.
The two entries occupy different locations. Their evaluation differences remain unexamined.
The script can export all 85 original labels, fields, and resolved targets.

## 7. Library headers, name hashes, and link tables (E06)

The scan accepts only `DOLIB=0x02B40` candidates with internally resident `DOHSTR` hash/link
tables and consistent bounds. The 17 matches cannot establish that the ROM contains only
17 libraries. The scan does not cover external or indirect tables.

The library header begins at the object start. It contains a BIN5 prolog, BIN5 length,
BIN2 title length, and title characters. A nonempty title is followed by a repeated BIN2 title
length. Next come a BIN3 library number and four BIN5 fields for hash, message, link, and config.
The total length is `5+read5(start+5)`. For a nonzero field, add its unsigned offset to
**the address of the field itself**. A value of 0 means absent. The script checks the repeated title length
and hash/link object boundaries. It leaves message/config payloads unparsed and the trailing CRC
unverified.

The name hash object starts with prolog `DOHSTR=0x02A4E`, a BIN5 length, 16 BIN5 name-length buckets,
and 1 BIN5 reverse-index position. Name records follow, then the reverse name index array.
Each nonzero bucket points to the first name of its length at `field+read5(field)`.
Reverse array entries locate name records at `field-read5(field)`.

Each name record has the layout `length BIN2 + characters (2*length) + command number BIN3`.
The link table is also a length-prefixed DOHSTR with BIN5 slots. Slot N lies at `link+10+5*N`
and targets `slot+signed20(read5(slot))`. Every named target was verified to lie within its library.

| Library (hex) | Title | Physical start nibble | Names | Link slots |
|---|---|---:|---:|---:|
| E4 | Empty | `0x0C957D` | 0 | 82 |
| BF / BE / BD / BC / BB / BA / B9 | Empty | `0x1006B5`–`0x10463D` | 0 | 1 each |
| E7 | Empty | `0x12BCA4` | 0 | 48 |
| E0 | Empty | `0x12CFE9` | 0 | 88 |
| E8 | Empty | `0x12EAFD` | 0 | 49 |
| E1 | Empty | `0x130C76` | 0 | 12 |
| 314 | ERABLE | `0x181E70` | 142 | 1,444 |
| DE | CAS2 | `0x1C0C03` | 65 | 467 |
| E2 | EQLIB:Equation Data | `0x200212` | 0 | 106 |
| E3 | EQLIB:Equation Lib | `0x21C352` | 4 | 173 |
| E5 | PRTBL:Periodic Table | `0x221BB2` | 4 | 312 |

The **2,788 link slots include internal and unnamed entries**. Counting them as 2,788 user commands
would overstate the result. The 215 names correspond to 214 reverse index entries.
ERABLE’s `lim` and `LIMIT` share `314:005` at physical address `0x18206C`.
All 214 reverse entries and 27 nonzero length buckets passed validation. The meaning and targets
of some unnamed link slots remain unverified.

Static inspection now confirms six library commands that previously depended on key sampling.

| Name | Library:command (hex) | Physical entry nibble | First BIN5 |
|---|---|---:|---|
| QUOT | `314:028` | `0x182B11` | DOCOL |
| REMAINDER | `314:02A` | `0x182BAD` | DOCOL |
| GCD | `314:02C` | `0x182C49` | DOCOL |
| LCM | `314:02D` | `0x182CAF` | DOCOL |
| PSI | `0DE:004` | `0x1C0D1D` | DOCOL |
| GAMMA | `0DE:007` | `0x1C0DDC` | DOCOL |

The E3 name table also includes EQNLIB, MSOLVR2, SOLVEQN, and MINEHUNT.
E5 includes MOLWT, PERTBL, PTPROP, and PERINFO. The presence of names and entries cannot establish
execution during this investigation. The original `DoLib` at `DISRPL.C:916` only skips the library
by length or emits its hex. Direct structural cross-checks established the hash/link layout above.
The upstream implementation provides no complete library parser here.

## 8. BUSCC and fonts (E07)

The original `OPCODES.C:1240–1251` consumes the three nibbles of `80B` before `APPLE.C:379–472`
dispatches Q/2/P extensions. The selector is `I[3]+(I[4]<<4)`. A recognized extension normally
consumes 5 nibbles in total. An unknown selector falls back to 3. Exceptions include 6 for `28`,
8 for `38`, 6 for `7F`, and 7 for `80–8A`. Follow PC updates in each branch for exact lengths.

The original `DISASM.C:694–698` treats BUSCC as three nibbles and has no special case for Q-model
`81B1`. A linear pass over the entire ROM with this disassembler could misread extension arguments
and RPL tokens as instructions. A static `80Bxx` match supplies no evidence that the selector ran.

Reusable reference behavior includes RPL2 at `00`, pushing FALSE at `03/04`, memory moves at `06/07`,
temporary object allocation at `08`, OFF/WKE at `10`, screen 80/131 at `29/2A`, basic configuration
at `40`, direct Flash array writes at `42`, and 64-bit register operations at `80–8A`.
The original `60/61` SD handlers are empty. Their presence alone cannot establish full SD support.
The actual ARM handlers belong to a separate hardware firmware sample.

The investigation rechecked the MiniFont header at `0x0C0731` (prolog `026FE`, size `00607`)
and the headers, names, and heights of the three SYSTEM 8/7/6 objects. The FONT8 row bytes for A
are `0E 11 11 1F 11 11 11 00`. See the [font extraction notes](../reference/HP50G_SYSTEM_FONT_EXTRACTION.md)
for the glyph format and earlier real LCD checks. This investigation collected no new LCD frames.
Static font data alone cannot verify live display output.

## 9. Reproduction and remaining questions (E08)

The saved analyzer uses only the Python standard library. It reads the input without modification,
writes JSON to stdout, and checks the exact SHA-256 before using this sample’s fixed addresses.
Address values in the JSON are decimal integers. All represent physical nibbles except
`cpu_address` and `entry_cpu_address`.

```sh
python3 script/inspect_hp50g_rom.py emu48/hp4950emurom/rom.49g \
  > /tmp/mac50g-rom-analysis.json
```

The output includes bank summaries, library headers, all names, index and link targets, 85 metadata
records and relative entry statistics, constants, font headers, and string positions.
It explicitly marks `crc_verified=false`. The JSON is reproducible evidence. Keep ROMs, runtime
state, and full ROM dumps out of version control.

The partial disassembly used the original read-only `DISASM.C` (SHA-256
`fdef16e93975b626295a9333ace89c07202b9461232a25b72bd9ac166c9ab614`).
The compatibility stubs in `script/rom-disasm/` leave the reference sources unchanged.

```sh
mkdir -p /tmp/mac50g-rom-disasm-repro
cp 'emu48/e48sp67plus/emu 48 plus source/DISASM.C' \
  /tmp/mac50g-rom-disasm-repro/Disasm.c
clang -std=c11 -Wall -Wextra -Wno-unknown-pragmas -I script/rom-disasm \
  /tmp/mac50g-rom-disasm-repro/Disasm.c script/rom-disasm/main.c \
  -o /tmp/mac50g-rom-disasm-repro/disasm

# Initial configuration, bank 1 continuation, RAM trampoline, two shared entries
/tmp/mac50g-rom-disasm-repro/disasm emu48/hp4950emurom/rom.49g 14f 8
/tmp/mac50g-rom-disasm-repro/disasm emu48/hp4950emurom/rom.49g 26fe 8 40000
/tmp/mac50g-rom-disasm-repro/disasm emu48/hp4950emurom/rom.49g 519 13
/tmp/mac50g-rom-disasm-repro/disasm emu48/hp4950emurom/rom.49g 373e8 40 140000
/tmp/mac50g-rom-disasm-repro/disasm emu48/hp4950emurom/rom.49g 38b3f 40 140000
```

The third argument is the decimal instruction count. The final optional argument is the hexadecimal
physical bank base. Verify the digest with Python before using these sample-specific addresses.
The harness reads the input without executing the ROM. It neither emulates the MMU nor automatically
tracks bank switches. The left column prints physical addresses while targets inside instructions
remain local CPU addresses. This cannot prove control flow across banks. The tool rejects invalid
arguments, inputs other than 2 MiB, and linear decoding past the current physical bank.

To repeat the startup test with caches in writable directories, run the following command.

```sh
env CLANG_MODULE_CACHE_PATH=/tmp/mac50g-rom-clang-cache \
  SWIFTPM_MODULECACHE_OVERRIDE=/tmp/mac50g-rom-swift-cache \
  swift test --disable-sandbox --cache-path /tmp/mac50g-rom-spm-cache \
  --filter Emu48LegacyCoreTests.testRepositoryROMExecutesThroughInitialMemoryConfiguration
```

| Original question | Status | Evidence still needed |
|---|---|---|
| Sample version, encoding, bank mapping | Answered | Applies only to the sample with this digest |
| First 10 steps from reset and initial configuration | Answered | Longer boot trace and final bank latch |
| RPL tokens, constants, and arithmetic entry types | Partially answered | Deeper function, memory, and exception control flow |
| Symbol table alignment, names, arity | Structurally verified | Table consumers, exact roles of the two handlers, and trailing flags |
| Library names, name hashes, links, and 6 library commands | Structurally verified | CRC, indirect table formats, and unnamed slot semantics |
| Font objects | Earlier locations rechecked | EQW large fonts and live display during this investigation |
| CAS, evaluation precision, algorithms, and error paths | Incomplete | Object-aware recursive decompilation and deterministic differential execution |
| Hardware ARM peripherals | Outside the confirmed scope of this sample | Select a complete firmware image separately and tie the evidence to that sample |

The most useful next step is a bank-aware RPL call graph for the GCD object at `314:02C`.
Collect deterministic results and branch differences for small integers, negatives, zero, and very
large integers, then trace the actual symbol table consumers. The structural coverage in this report
falls short of a complete reverse engineering of the ROM.
