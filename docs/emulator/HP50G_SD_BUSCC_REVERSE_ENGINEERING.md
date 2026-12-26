# Reverse engineering the HP 50g SD BUSCC instructions

## 1. Findings

ROM 2.15 contains a complete table of 256 BUSCC handler pointers.
SD selectors `0x60` through `0x66` form a high-level ABI through which Saturnator calls the ARM
firmware’s file system, card initialization, and formatting services. They expose no raw sector
read/write interface.

| Selector | ARM handler | Confirmed behavior |
|---|---:|---|
| `0x60` | `0x000309B8` | `ACCESSSD` uses P to select object read, file length, free space, object write, or deletion. |
| `0x61` | `0x00030E08` | `PORTTAG?` parses the port tag at D1. |
| `0x62` | `0x00030EE4` | Resolve the RPL name/path object at D1 into the fixed SD path buffer and probe the object. |
| `0x63` | `0x000316B8` | Enumerate directories and files and serialize entries back into Saturn memory. |
| `0x64` | `0x0003182C` | Initialize or probe the SD card. Set carry only when the card is available. |
| `0x65` | `0x0003185C` | Query write protection. Set carry when low-level initialization returns `-4`. |
| `0x66` | `0x0003188C` | Format the SD card. Return the status code in C and set carry on nonzero status. |

For comparison, `0x57` points to `0x0002EF58`. That function simply returns.
The capacity/free-space query resides in `ACCESSSD` at `P=8`.

Evidence comes from the ARM handlers, two levels of service dispatch, and the actual file system
call chains. Incidental `80Bxx` sequences in the Saturn ROM byte stream played no part in these findings.

## 2. Samples and loading

The investigation used the following samples.

| File | Size | SHA-256 |
|---|---:|---|
| `emu48/hp4950v215/4950_215.bin` | `0x13C000` | `b08235fbf7d6ab3c5ad64b82d3ffe7004f942fafe90d0449ab3b0e5c3b0bc8a0` |
| `emu48/hp4950v215/2MB FIX/2MB_215f.bin` | `0x1FC000` | `3b363ccfeb78e72ad5c71cfbbca26a97c699eecb466d133eb4505acb3df0a5f6` |
| `emu48/x49gp-master/boot-50g.bin` | `0x4000` | `dfa544617039e1bff0f62b9f51a943e57ff756d12bb81478de7aec41a5b73a28` |

Import `4950_215.bin` into Ghidra with these settings.

```text
Language     ARM:LE:32:v4t
Base address 0x00004000
```

The `KINPOUPDATEIMAGE` header occupies 24 bytes, placing the first ARM code at `0x00004018`.
Load the bootloader separately at `0x00000000`. Its SVC vector jumps indirectly through SRAM
`0x08000008` to the handler installed by the main firmware.

## 3. Reproduction commands

The original experiment used Ghidra 12.1.2 and JDK 21.
Set `TASK_GHIDRA_DIR` to the local Ghidra installation directory.

```bash
TASK_JDK_HOME="$(/usr/libexec/java_home -v 21)"
TASK_GHIDRA_USER_DIR=/private/tmp/mac50g-ghidra-user
TASK_GHIDRA_PROJECT_DIR=/private/tmp/mac50g-ghidra-proj

mkdir -p "$TASK_GHIDRA_PROJECT_DIR"
env JAVA_HOME="$TASK_JDK_HOME" \
  JAVA_TOOL_OPTIONS="-Duser.home=$TASK_GHIDRA_USER_DIR" \
  "$TASK_GHIDRA_DIR/support/analyzeHeadless" \
  "$TASK_GHIDRA_PROJECT_DIR" hp50g_215 \
  -import emu48/hp4950v215/4950_215.bin \
  -loader BinaryLoader \
  -loader-baseAddr 0x00004000 \
  -processor ARM:LE:32:v4t \
  -cspec default \
  -overwrite
```

Export the SD selector table and handler pseudocode in C.

```bash
env JAVA_HOME="$TASK_JDK_HOME" \
  JAVA_TOOL_OPTIONS="-Duser.home=$TASK_GHIDRA_USER_DIR" \
  "$TASK_GHIDRA_DIR/support/analyzeHeadless" \
  "$TASK_GHIDRA_PROJECT_DIR" hp50g_215 \
  -process 4950_215.bin \
  -scriptPath script/ghidra \
  -postScript HP50gSDSelectorReport.java \
  -noanalysis -readOnly
```

Inspect functions, callers, callees, and key MMIO constants.

```bash
env JAVA_HOME="$TASK_JDK_HOME" \
  JAVA_TOOL_OPTIONS="-Duser.home=$TASK_GHIDRA_USER_DIR" \
  "$TASK_GHIDRA_DIR/support/analyzeHeadless" \
  "$TASK_GHIDRA_PROJECT_DIR" hp50g_215 \
  -process 4950_215.bin \
  -scriptPath script/ghidra \
  -postScript HP50gFunctionReport.java \
  0x309b8,0x30e08,0x30ee4,0x316b8,0x3182c,0x3185c,0x3188c \
  2 compact \
  -noanalysis -readOnly
```

## 4. BUSCC dispatch table

ARM address `0x00041440` holds a selector table of 256 little-endian 32-bit function pointers.

```text
handler = *(uint32_t *)(0x00041440 + selector * 4)
```

Other known selectors agree with published Saturn+ names, including `0x00 -> 0x2EF5C`,
`0x50 -> 0x2FE48`, and `0x7F -> 0x3025C`. They independently confirm the mappings for
`0x60` through `0x66` without relying on proximity between functions.

## 5. Saturn state layout

Under the ARM32 ABI, x49gp’s `saturn_cpu_t` uses 4-byte alignment.
The handlers use these offsets.

| Field | Offset from state pointer |
|---|---:|
| A | `0x90C` |
| B | `0x914` |
| C | `0x91C` |
| D | `0x924` |
| R0 | `0x92C` |
| R1 | `0x934` |
| R2 | `0x93C` |
| R3 | `0x944` |
| R4 | `0x94C` |
| D0 | `0x954` |
| D1 | `0x958` |
| P | `0x95C` |
| P4 | `0x960` |
| P4_32 | `0x964` |
| ST | `0x968` |
| HST | `0x96C` |
| carry | `0x970` |

ROM 2.15 uses SRAM `0x08003340` as the state base. For example, A lies at `0x08003C4C`
and carry at `0x08003CB0`.

## 6. `0x60 ACCESSSD`

The handler sets carry to 1 on entry, dispatches by P, and calls `0x2466C` to reset P to 0
before returning from every branch. The fixed Saturn path buffer is at `0x80100`.

| P | Input | Output and side effects |
|---:|---|---|
| 3 | Path at `0x80100` | Open the file and allocate a temporary object of `file_bytes * 2 + 10` nibbles. Write the `0x2A2C` String prologue and length. Read 512 bytes at a time. Return the object address in `R0.A` with carry=0 on success. |
| 5 | Path at `0x80100` | Call stat on the file. On success write its byte length to the low 32 bits of A. This branch leaves the entry carry set. |
| 8 | None | Return `cluster_size * free_cluster_count` in the low 32 bits of A. Initialization failure returns `-200`. This branch leaves carry set. |
| 9 | Name object in `R0.A`, data address in `R1.A`, nibble length in `B.A` | Build the destination path, write the 8 bytes of `HPHP49-X`, then write the object in 512-byte chunks. B returns status. |
| 12 | Path at `0x80100` | Delete the file. B returns 0 or a file system error. |

The following B values are confirmed for `P=9`.

- `0` indicates success.
- `3` indicates a user interruption.
- `7` means insufficient free space.
- `-9` indicates a specific path resolution failure.
- `-1` covers other path resolution failures.
- Other negative values indicate low-level file system errors.

For `P=0/1/2/4/6/7/10/11/13/14/15`, the ROM 2.15 handler performs no operation beyond leaving
carry=1 and resetting P.

Implement `ACCESSSD` at the file and object level. In particular, P=3 and P=9 explicitly read
and write HP object files and handle the `HPHP49-X` header. A raw sector interface selected by
P could not reproduce this behavior.

## 7. `0x61 PORTTAG?`

D1 points to a length-prefixed tag. The handler reads the length and first character and applies
the mapping below.

| First character | A.A | Meaning |
|---|---:|---|
| `H` | 0 | HOME |
| `0` or `R` | 1 | RAM / Port 0 |
| `1` or `E` | 2 | ERAM / Port 1 |
| `2` or `F` | 3 | FLASH / Port 2 |
| `3` or `S` | 4 | SD / Port 3 |

On a recognized tag, the handler updates the following fields.

```text
A.A   = value from the table
D1   += (length + 1) * 2 nibbles
carry = 0
```

An unknown tag sets carry=1 and leaves A and D1 unchanged. This operation reads no SD sectors.

## 8. `0x62` and `0x63`

`0x62` passes the RPL path expression at D1 to `0x306A0`, using the fixed destination buffer
`0x80100`. The helper recognizes at least the following prologues.

```text
0x2A2C String
0x2A74 List
0x2E48 Global Name
0x2E6D Local Name
0x312B Terminator object
```

The handler copies the helper’s return value directly into carry and advances D1 by the number
of nibbles the helper reports consuming. A return value of 0 indicates success. A nonzero value indicates a
failure or special condition. The public mnemonic is still unknown, but the call chain confirms
path resolution and file probing.

Separate decompilation of `0x306A0` establishes the details of consumption and probing.

- A Global Name consumes a 5-nibble prologue, reads the 2-nibble character count, and consumes
  the characters.
- A String’s 5-nibble size includes the size field itself. The character count is `(size - 5) / 2`,
  and the helper copies at most 256 bytes.
- A List consumes a 5-nibble prologue, then applies `stat` to each name component in order.
  Directory components descend one level. The last component must be a regular file.
- On a successful List, D1 stops at the start of the `0x312B` terminator object, leaving the
  terminating prologue unconsumed.
- With no card, the helper returns 2 without advancing D1. A missing path or object usually returns 1.
  Names already read still count toward the D1 advance.

`0x63` uses two groups of file system enumeration functions to walk directories and files.
It writes entries including names and object types to the Saturn output area at D.A.

```text
B.A      Maximum number of entries
D.A      Output area base
R3.A     Actual number of entries written
carry=0  Completed in full
carry=1  Failure or B.A limit reached
```

The serialization helper maps known RPL prologues to type strings such as `DIR`, `REAL`,
`STRING`, and `GROB`.

## 9. `0x64`, `0x65`, and `0x66`

`0x64` and `0x65` first use KOS syscall `218` to obtain file system service table entries
`0x11` and `0x12` respectively.

```text
0x64 -> service[0x11] -> 0x0001132C
0x65 -> service[0x12] -> 0x00011424
```

Both services read the boot sector, validate the FAT, and initialize the volume when needed.

- `0x64` sets carry when card initialization returns a positive value for success.
  An absent card or failed initialization clears carry.
- For `0x65`, a low-level probe result of `-4` sets the volume status byte.
  The service ultimately returns 1 when that byte is 0. Together with the neighboring `-3`
  branch for an absent card, this confirms a write-protection query. A carry of 1 means
  the card is write-protected.

The call chain for `0x66` is as follows.

```text
BUSCC 0x66 handler 0x3188C
  -> syscall wrapper 0x1E974, syscall 220
  -> syscall[220] 0x24184
  -> Card initialization check
  -> 0x23DFC(buffer, 1024)
  -> 0x23C44(3)
```

The handler supplies a 1024-byte workspace on the ARM stack. The format service requires a buffer
of at least 512 bytes and returns 0 on success or a negative error code on failure.
The handler copies the full 32-bit result into the low 32 bits of C and sets carry as follows.

```text
carry = (C.low32 != 0)
```

For `0x66`, carry=0 means formatting succeeded and carry=1 means it failed.

## 10. Constraints on the Mac50g implementation

Entries 0112–0116 connected card detection, write protection, guarded formatting, tag and path
probing, and `0x60` operations P=3/5/8/9/12 to the directory backend.
The earlier sector read/write hypothesis has been discarded. See
[phase 5D](EMULATOR_PLAN.md#phase-5d--storage-card-workflows) for implementation and acceptance
of `0x63` Filer enumeration and FAT16 images.

Keep the Saturn-visible object headers, fixed path buffer, registers, and error return semantics
consistent across directory and image backends. For differential tests against x49gp and ROM 2.15,
compare registers, carry, file bytes, and error codes individually.
