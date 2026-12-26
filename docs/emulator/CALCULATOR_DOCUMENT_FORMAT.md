# Mac50g calculator document format v1

A `.mac50g` file stores the model, original ROM, and running state of one calculator.
You can reopen it without the original ROM file. The format currently supports the HP 48GX and
HP 50g. External storage cards, printer rolls, and skin resources live separately.
**A document contains the complete firmware and the data on the calculator. Check its contents before sharing it.**

This specification describes the current [Swift codec](../../Sources/Mac50gHost/CalculatorDocument.swift)
and [C core snapshot](../../Sources/Emu48LegacyCore/LegacyMemoryBus.c).
[Save, Save As, and startup recovery](MODEL_EXPANSION_PLAN.md#calculator-documents) use the same format.
Legacy `.mac50gstate` files have the magic `Mac50g01` and require the original ROM for import.
Emu48 uses separate formats for `.e48` and `.e49`.

## 1. File layout

The diagram shows the encoder’s write order. Integers are little-endian, offsets start at zero,
and lengths count bytes. Chunks have no alignment padding. In a tag, `␠` represents one ASCII space (`0x20`).

```text
.mac50g
├── Fixed header                   72 B
├── ROM␠                           Original packed ROM
├── SNAP                           Core v3 snapshot, with the full Flash omitted on the 50g
│   ├── Snapshot header            48 B
│   ├── CORE / MMU␠ / IORE / TIMR / DISP
│   ├── FSTA                       50g only, Flash controller state
│   └── STOR                       Internal port data
├── FLSH                           50g only, changed Flash pages
└── SHA-256                        32 B, covering all preceding bytes
```

### Fixed header

| File offset | Length | Field | Encoding and value |
| --- | ---: | --- | --- |
| `0x00` | 8 | Magic | ASCII `Mac50gDC`, no terminator |
| `0x08` | 4 | Document version | UInt32, always 1 |
| `0x0C` | 4 | Header length | UInt32, always 72 |
| `0x10` | 4 | Model | UInt32, `G` (0x47) for the 48GX, `Q` (0x51) for the 50g |
| `0x14` | 4 | Class | UInt32, 0 for the 48GX, 50 (0x32) for the 50g |
| `0x18` | 16 | UUID | Document identifier as the 16 raw UUID bytes |
| `0x28` | 32 | ROM SHA-256 | Digest of the `ROM␠` payload, excluding its chunk header |

The first chunk begins at `0x48`. Both the ROM digest in the header and the final file digest occupy
32 raw bytes. The file digest has no TLV header. The read limit of 5 MiB (5,242,880 B) includes the
file header and trailing digest.

### Outer TLV chunks

Each chunk stores a type, length, and value (TLV), in that order. The header occupies 8 bytes.
Length counts only the Value bytes. Parsing stops before the final file digest.

```text
Offset  +0                 +4                    +8
Field   Tag[4]             Length (UInt32)       Value[Length]
```

| Tag | 48GX Value length | 50g Value length | Meaning |
| --- | ---: | ---: | --- |
| `ROM␠` | 524,288 | 2,097,152 | Original image, low nibble first in each byte, then high nibble |
| `SNAP` | 270,867 | 533,076 | Snapshot header and all inner chunks as written |
| `FLSH` | Forbidden | 4,100 × N | N changed pages. Even with no changes, the encoder writes a chunk header with length 0. |

For example, the 8 bytes at `0x48` in a 48GX document are `52 4F 4D 20  00 00 08 00`.
The first four bytes spell `ROM␠`. The last four encode `0x00080000`.
The ROM starts at `0x50` and the next chunk header at `0x80050`.

The decoder locates chunks by tag and rejects missing required chunks, duplicate known chunks,
truncation, and lengths that exceed the available data. It can skip an unknown outer tag only if the
first byte is in `0x61…0x7A` (lowercase a through z). For example, the decoder can skip `note`
but rejects `NEXT`. Saving again discards skipped extensions.

## 2. Inside SNAP

The `SNAP` Value begins with a 48-byte snapshot header. The offsets below are relative to the first
byte of that Value. The document, core snapshot, and inner chunk versions are 1, 3, and 1 respectively.

| Relative offset | Length | Field | Encoding and value |
| --- | ---: | --- | --- |
| `0x00` | 8 | Snapshot magic | ASCII `HP48STG1` |
| `0x08` | 4 | Core snapshot version | UInt32, always 3 |
| `0x0C` | 4 | Model | UInt32, matches the document header |
| `0x10` | 8 | ROM identifier | 64-bit FNV-1a value of the original packed ROM, using the core’s algorithm |
| `0x18` | 4 | Flash length | 0 for the 48GX, 2,097,152 for the 50g |
| `0x1C`, `0x20`, `0x24` | 4 each | P0, P1, P2 lengths | Byte counts of the three internal ports, in order |
| `0x28` | 4 | Full chunk area length | Includes inner chunk headers and reconstructed data, excludes the 48-byte snapshot header |
| `0x2C` | 4 | Snapshot header length | UInt32, always 48 |

The 48GX has 128 KiB each in P0 and P1 and an internal P2 length of 0.
On the 50g, P0, P1, and P2 have 256, 128, and 128 KiB respectively.
Each inner chunk has a 12-byte header. Every tag for the model must appear exactly once with version 1.
The decoder rejects unknown inner chunks.

```text
Offset  +0                 +4                    +8                   +12
Field   Tag[4]             Version (UInt32)      Length (UInt32)      Value
```

| Tag | Value length on disk | Contents |
| --- | ---: | --- |
| `CORE` | 239 | CPU registers, return stack, cycles, keyboard matrix, and related state |
| `MMU␠` | 43 | Model, port capacities in KiB, mappings, and card state |
| `IORE` | 64 | I/O registers |
| `TIMR` | 18 | Timers, phases, cycle remainders, and run flags |
| `DISP` | 8,239 | Display address, contrast, d0 parameters, and d0 memory |
| `FSTA` | 53 | 50g only, Flash controller read/write state, locks, and write buffer |
| `STOR` | 262,144 on the 48GX, 524,288 on the 50g | Packed data in P0, P1, P2 order. The 48GX has only P0 and P1. |

### Two length exceptions on the 50g

The core’s full `STOR` contains Flash, P0, P1, and P2 in that order. To avoid duplicating 2 MiB of
firmware, the v1 encoder removes the Flash bytes and keeps two original length fields from the core.
**The outer `SNAP.Length` always gives the actual byte count on disk.**

| 50g field | Declared length | Bytes on disk |
| --- | ---: | ---: |
| Outer `SNAP.Length` | 533,076 | 533,076 |
| Chunk area length at `+0x28` in the snapshot header | 2,630,180 | 533,028 |
| Inner `STOR.Length` | 2,621,440 | 524,288 |

When iterating over the inner chunks on a 50g, advance by `Length − 2,097,152` bytes for the `STOR`
Value. Advancing by the declared length would take the reader past the end of `SNAP`.
The 48GX has no Flash, so all three lengths match the byte counts on disk.

## 3. FLSH deltas and restoration

On save, the encoder compares the current Flash with the original `ROM␠` page by page.
Each page holds 4,096 bytes. A single changed byte causes the encoder to save the whole page.
Each record contains a little-endian UInt32 page number followed by 4,096 new page bytes.
There are no extra page count or page length fields. Page numbers start at 0, must increase strictly,
and range from 0 to 511 on the 50g.

If only page 3 changes, the `FLSH` chunk starts with these bytes.

```text
46 4C 53 48   04 10 00 00   03 00 00 00   [4096 bytes of page data]
FLSH          Length 4100   Page 3        Overwrite Flash at offset 0x3000
```

The [document coordinator](../../Sources/Mac50g/CalculatorDocumentCoordinator.swift) captures a
snapshot from the running session, encodes it, and writes the file atomically. Saving to the original
path retains the UUID. Saving a named document to a new path assigns a new UUID. A separate recovery
copy contains the same ROM and user data.

1. On open, check the magic, version, lengths, and file digest. Verify Model/Class, ROM contents and
   digest, and the snapshot’s ROM identifier and port capacities.
2. On the 50g, verify that `FLSH.Length` is divisible by 4,100. Insert the original ROM before P0 in
   `STOR`. Validate each page number and overwrite one page at `page number × 4096` bytes from the start
   of Flash. The 48GX uses the full snapshot directly.
3. The [emulator session](../../Sources/Mac50g/EmulatorSession.swift) loads the embedded ROM and hands
   the full v3 snapshot to the C core for validation and restoration. After restoration, release any
   key with no corresponding host input.

### File size cross-check

These sizes apply to the current encoder with no extension chunks. Fixed overhead includes a 72-byte
file header, an 8-byte outer header per chunk, and a 32-byte file digest.

| Model | Total bytes | Example |
| --- | ---: | --- |
| 48GX | 795,275 | About 776.6 KiB |
| 50g | 2,630,356 + 4,100 × N | About 2.51 MiB with no changes, 4,729,556 B with all 512 pages changed |

The [codec regression tests](../../Tests/Mac50gHostTests/CalculatorDocumentTests.swift) cover round
trips for both models, changes to every Flash page, corruption detection, and unknown chunk handling.
Run `swift test --filter CalculatorDocumentTests` to repeat the checks.

## 4. Proposed format improvement

A future format could store the actual on-disk lengths for both the snapshot chunk area and `STOR`,
then reinsert Flash and recompute the two lengths when reconstructing the full core snapshot.
Tools could then traverse every chunk by its declared length. This change remains a proposal.
Readers of v1 documents must still subtract the omitted Flash bytes as described above.
