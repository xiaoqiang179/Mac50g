# Mac50g model expansion plan

Reviewed 2026-12-21 · Phase 8A of the [emulator plan](EMULATOR_PLAN.md) · Initial 48GX build available for testing

**Keep the HP 50g and add only the 48GX, 48SX, and 49G.** A single Mac50g installation opens
[calculator documents](#calculator-documents) for all supported models. Start with the 48GX to establish
classic Saturn execution, a 64-row display, and isolated state across models. Reuse the 48-series object
and external card workflows for the 48SX. Finish with the 49G to verify classic Saturn with banked ROM
and Flash. Track boot, everyday use, and compatibility separately for each model.

<a id="机型和版本"></a>

## Models and versions

[Standard Emu48 SP68](https://hp.giesselink.com/emu48.htm) supports all three additions.
[Emu48+ SP68](https://www.hpcalc.org/details/6523) covers all four targets. Only the 50g uses
Saturnator extensions. See the [migration audit](EMU48_MIGRATION_AUDIT.md#8-other-models)
for the full upstream list.

The local standard edition sources live in `emu48/e48sp68/`. The current Plus port comes from
`emu48/e48sp67plus/emu 48 plus source/`. A comparison with the public `e48sp68plus.zip`
(2026-12-01, SHA-256 `2a4c744464ba403a3d385f9c26edff66f04f0841960545e16932745286c36d62`)
found identical configurations for the 4 Model values below in both Plus editions.
The table cross-checks `FILES.C::NewDocument`, `ENGINE.C::SetT2Cycles`, `EMU48.H`, `KML.C`,
and sections 1 and 14 of the bundled `Emu48.htm` in Plus.

| HP model | KML Model | Class requirement | LCD | P0 / P1 / P2 (KiB) | Initial card state | Cycles | State suffix |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 50g | `Q` | 50 | 131×80 | 256 / 128 / 128 | 0xF | 369 | .e49 |
| 48GX | `G` | Optional | 131×64 | 128 / 128 / external card | 0xA | 123 | .e48 |
| 48SX | `S` | Optional | 131×64 | 32 / 128 / external card | 0x5 | 82 | .e48 |
| 49G | `X` | Optional | 131×64 | 256 / 128 / 128 | 0xF | 123 | .e49 |

- `KML.C` clears Class before each load. In `APPLE.C`, `BUSCC 0x2E` checks whether Class equals 50.
  Recognize a KML file as a 50g only when it specifies both `Model "Q"` and `Class 50`.
  Never infer the 50g configuration when Class is absent or different.
- The manual uses 48S/SX and 48G/GX as panel names. Handle them as `S` and `G` respectively and
  verify them against the 48SX and 48GX.
- Capacities refer to allocations in a new session. Card state precedes external card attachment.
  For visible ports, bank switching, and write permissions, consult `MOPS.C`, `DISMEM.C`, and
  `FILES.C::MapRom`. Each cycle count is the default budget per 1/16384 second. For example, 369
  cycles for `Q` yield 6,045,696 cycles per second. Suffixes serve only to filter Emu48 documents.

## ROM sources and verification

The 4 ZIP files and extracted images are stored in separate directories under the local `emu48/roms/`.
The sizes and first 12 SHA-256 digits below describe the images before patches.
Import and document matching use the full digest.

| Model to verify | HPcalc download page | File in ZIP | Bytes | First 12 SHA-256 digits |
| --- | --- | --- | ---: | --- |
| 50g | [Emulator 2.15](https://www.hpcalc.org/details/6744) | `rom.49g` | 2,097,152 | `b01c13e24a69` |
| 48GX | [Revision R](https://www.hpcalc.org/details/4368) | `gxrom-r` | 524,288 | `de3a5a07b0f0` |
| 48SX | [Revision J](https://www.hpcalc.org/details/4371) | `sxrom-j` | 262,144 | `e5eb3af020e4` |
| 49G | [2.10 collection](https://www.hpcalc.org/details/8888) | `rom.49g` | 2,097,152 | `58c3de6b7fc7` |

Version 2.15 matches the local `emu48/hp4950emurom/rom.49g` byte for byte.
The 2.10 collection also contains hardware updates. Tests use the emulator image in the table.
The 49G and 50g images share the filename `rom.49g` and the same size, but their contents differ.
Match them by model and digest. After image validation, verify boot, keyboard input, and state
restoration separately. Users import their own ROMs. Keep these images out of version control
and the app bundle.

## First milestone

**Cold-boot a 48GX without an external card, complete a calculation, then switch back to the 50g
and resume its previous calculation.**

<a id="已验证的路径"></a>

### Verified paths

In the same `Mac50g.app`, choose **File → New Calculator…** and select `gxrom-r`.
Use **Open Recent** for existing documents. The app accepts a 512 KiB packed or 1 MiB unpacked GX ROM.
The development command `./script/build_and_run.sh 48gx` sets only the development ROM path.
It looks for `emu48/roms/HP48GX-R/gxrom-r` by default and accepts an override through `HP48GX_ROM`.
The script stops the build if Mac50g is already running. Use the existing `--model` CLI option to
check the ROM against the expected model.

| Path | Current result |
| --- | --- |
| Native panel | The [key table](../../Sources/Mac50gHost/HP48GXKey.swift) covers 48 scanned keys and a separate ON key. There are 9 rows and a double-width ENTER. A–X occupy the first 4 rows. Y and Z map to change-sign and EEX. The panel supports F1–F6, arrows, the number row, the numeric keypad, Tab for α, left and right brackets for the two Shift keys, and Esc for ON. |
| KML compatibility | All 49 keys were checked against each of the four GX skins in [Real Calcs 3.0](https://www.hpcalc.org/details/3684). With the full medium-size skin, F6, 2, ENTER, 3, + through `keyb48.kmi` produced an LCD frame identical pixel for pixel to the native panel. |
| Core and documents | Revision R runs without an external card, with 128 KiB each in P0 and P1. Every calculator saves independently. The document embeds the ROM. The G-model core snapshot omits ROM, Flash, and P2. Legacy state and printer rolls remain isolated by model. |
| Restoration | Open the 50g and then the 48GX in one window and reopen each from the recent list. On the 50g, 4 + 3 gave 7. On the 48GX, 2 + 3 gave 5. Both reopened LCDs matched their original frames, as did the top-of-stack readings. Right Shift followed by ON powers off. ON wakes the calculator again. |

Standalone debugging reads only a local packed ROM. It uses a fixed RTC and simulated cycles,
opens no window, and leaves user documents untouched. This example selects NO at the fresh-memory
prompt and waits for initialization to finish. By default the command writes the LCD to standard output.

```sh
.build/debug/Mac50g --debug-model 48gx --rom emu48/roms/HP48GX-R/gxrom-r \
  --debug-wait-ms 500 --debug-key F6 --debug-wait-ms 2000 \
  --debug-key 2 --debug-key ENTER --debug-key 3 --debug-key +
```

Use `--debug-key 4:0x10` to inject the Out row and In mask for ENTER directly.
Use `--debug-dump-lcd /tmp/gx.pbm` to save the bitmap. For live-window and model-switching regressions,
set `HP48GX_ROM`, `HP50G_ROM`, and `HP48GX_KML` (the main Real 48GX file), then run
`swift test --filter 'GXEmulatorSessionTests|HP48GXWindowTests'`.

### Model regression scope

The [migration audit](EMU48_MIGRATION_AUDIT.md#3-feature-migration-matrix) tracks shared features.
This checklist applies to each batch. Some items already have initial evidence.
The 48GX supports read-only access to the standard stack. External P2, object exchange, custom
shortcuts, and the assistant remain unconnected. The 48SX and 49G have configuration tables only.

1. **Define configurations and regression fixtures.** Centralize Model, Class, ports, timing, display,
   and device capabilities in `Emu48LegacyCore` and expose read-only queries through the
   [C ABI](../../Sources/Emu48LegacyCore/include/Emu48LegacyCore.h).
   Keep the 50g default of the legacy loader and the boot and reset baselines. Use table-driven
   tests for all four models, missing or mismatched Class values, out-of-range Model values, and
   repeated model changes. Explicitly reject unavailable or unsupported configurations before
   replacing the current machine. Keep the single-instance worker and reserve `HPEmuCore` for
   frozen comparison tests.
2. **Unify import.** Route bare ROMs, KML, menus, and the CLI through the same
   [EmulatorSession](../../Sources/Mac50g/EmulatorSession.swift) loader.
   Identify packed and unpacked images, validate sizes and nibbles, apply patches in order,
   and compute the effective ROM digest. Debug KML passes Model and Class. When creating a
   calculator from a shared image, require an explicit configuration choice. When reopening
   a document, validate its recorded choice.
3. **Isolate state.** Each document stores its own model, ROM, running state, and memory.
   Core snapshots validate the configuration and port lengths. Use the model directory and ROM
   digest to import legacy state read-only, keeping the original file. Reuse shortcuts across
   documents of the same model. The [v3 core snapshot](../../Sources/Emu48LegacyCore/LegacyMemoryBus.c)
   stores the 50g’s entire writable Flash. The document codec splits it into the original ROM
   and changed pages. The 48GX ROM appears only in the document’s ROM chunk.
4. **Connect the 48GX core.** Check classic Saturn dispatch against `OPCODES.C` and prevent
   execution of 50g extensions. Use `MOPS.C` to verify 512 KiB ROM mirroring at `DA19=0`,
   128 KiB each for P0 and P1, and P2 with no card. Check the configuration order after P0
   (`BS → P1 → P2`) and mapping priority (`P1 > BS > P2`). Use `RPL.C` for G-model system
   pointers and check calculation results through the read-only stack interface.
5. **Connect display, timing, and input.** Publish dimensions, d0, pixels, and annunciators
   from the core with every frame. The 48GX uses 64 rows. Only the 50g starts with 16 rows of d0.
   Check main and menu boundaries against `DISPLAY.C`. Keep the native LCD, KML rendering, scaling,
   screenshots, side-effect-free dumps, and control interface in sync. Use `ENGINE.C` and `TIMER.C`
   to calibrate `LegacyTimerIO`, worker throttling, keyboard scanning, and the beeper to each
   model’s budget. Connect the 48GX native panel and KML key table.
6. **Switch safely.** Preflight the ROM, skin, patches, state, and media. At a worker instruction
   boundary, cancel input, pause the old session, and retain a recovery point. Keep the selected
   configuration across load, reset, and restore. On success, switch the window title, skin, key
   table, and device menus together. Test rollback on cancellation, allocation failure, wrong
   Class, and corrupt state. Prevent queued events from reaching the new machine and autosave
   from overwriting the state needed to investigate a failure.
7. **Verify a round trip.** Use 2.15 and Revision R to open `50g → 48GX → 50g`.
   Check the LCD row counts (`80 → 64 → 80`), cycle budgets (`369 → 123 → 369`), and model-specific
   key tables and device menus. Enter and save different calculations on each machine. After
   relaunch, verify the results with actual LCD dumps and stack readback. Resetting one machine
   must leave the other unchanged.

<a id="计算器存档"></a>

## Calculator documents

**One `.mac50g` document represents one calculator.** A normal launch first tries to restore the
last document. An explicit file selection in Finder takes precedence. With no document, the user
can create or open one. A single main window presents the native keys, annunciators, display,
and device menus for the selected model.

| Action | Behavior |
| --- | --- |
| New Calculator (⌘N) | Select a ROM to create an independent untitled calculator. If legacy state exists, import it, start fresh, or cancel. |
| Open (⌘O) | Validate and use the model, original ROM, and machine snapshot in the document. No external ROM is needed. |
| Save (⌘S) | Choose a location for an untitled calculator. Write a named document atomically and offer Save As if another file has replaced the original. |
| Save As (⇧⌘S) | Save to a new location and use a new UUID. Keep the original document. |
| Open Recent | The system list shows only calculator documents. Paths distinguish files with the same name. Clearing the list preserves the files. |
| Close or switch | Prompt for untitled calculators. For named documents, save automatically or prompt according to Settings. On cancellation or save failure, keep the original machine running. |

[Document format v1](CALCULATOR_DOCUMENT_FORMAT.md) specifies the file header, two TLV layers,
Flash deltas, and validation rules. The [codec](../../Sources/Mac50gHost/CalculatorDocument.swift)
saves the original ROM and running state. Opening a 50g document first reconstructs the complete
v3 core snapshot. External cards and printer rolls stay separate. Check the contents before
sharing a document, which includes firmware and user data.

The [document coordinator](../../Sources/Mac50g/CalculatorDocumentCoordinator.swift) updates the
document and recent list only after a successful handoff. Switching between documents rebuilds
the session even if they use the same ROM. It detaches the old SD directory and invalidates old
input and control requests. A failure restores the previous machine and, when necessary, attempts
to remount its card. Recovery copies are written separately at intervals. After an abnormal exit,
users can restore one as an untitled copy, delete it, or decide later. Mac50g writes the main file
only on save or, with autosave enabled, when closing or switching.

<a id="按-rom-打开"></a>

### Opening a ROM

In the normal interface, users choose a ROM only when creating a calculator.
[ROM identification](../../Sources/Mac50gHost/CalculatorROM.swift) checks image length,
nibble encoding, boot area, and firmware identifiers. It ignores filenames. Both packed and
unpacked images have been verified for 50g 2.15 and 48GX R. An unpacked 48SX image and a packed
48GX image have the same size, so the loader distinguishes them by content. The 48SX and 49G
cannot yet run independently.

The `rom.49g` in the local 49G 2.10 collection is identical to the image bundled with Calypso 50g.
When creating a calculator, users can confirm that it should run as a 50g or cancel. The document
records that configuration, so it opens again without a prompt. The development `--kml` option
continues to validate Q/50 or G/0 against the script declaration.

**Comparison with Emu48.** The reference files are `EMU48.C`, `FILES.C`, and `KML.C` in standard
SP68 and Plus SP67. Upstream selects a KML script for a new document and restores hardware,
the script name, and internal ports on open. The script loads the ROM from an external file.
Mac50g follows the document workflow and stores the original ROM with the model. Canceling Save As
leaves the original machine active.

The single-window regression imported and saved two legacy sessions, then reopened them from
the recent list. The 50g read back 7 for 4 + 3 and the 48GX read back 5 for 2 + 3. The reopened
LCD frames matched the originals pixel for pixel. Tests isolated both the recent list and the
autosave directory.

<a id="后续批次"></a>

## Next batches

| Order | Deliverable | Required additional differential cases |
| --- | --- | --- |
| 1 | Finish 48GX external card and object support | Use BS to select external Port 2 pages of up to 128 KiB each. With a card inserted, verify mapping only when `DA19=0` and `Bank_FF & 0x40` is nonzero. Connect `HPHP48-` and cover differences between the standard stack and Metakernel. |
| 2 | 48SX | Check 32 KiB P0, 82 cycles, configuration order `P1 → P2 → BS` after P0, and mapping priority `P2 > P1 > BS`. The card-present and write-enable bits of the two ports are swapped relative to the GX. The external card has no bank switching and exposes at most the first 128 KiB. |
| 3 | 49G | Reuse the 48GX’s 64-row display, 123 cycles, and classic dispatch. Connect the banked ROM, Flash, and `HPHP49-` shared with the 50g. Verify `LCR.LED` switching, Flash writeback, extended instruction fallback, absence of SD entry points, and infrared transmission limits. |

**Verify RTC and input independently on each model.** The RTC nibble offset in Port0 is `0x52`
on the 48SX and `0x58` on the others. Write only on fresh memory or explicit reset, checking
the clock block, CRC, and neighboring memory. Preserve Port0 on snapshot restore or host wake.
Reuse the 9-row matrix, independent ON key, input source aggregation, and mailbox.
Supply logical keys, native keycaps, default mappings, shortcuts, and macros by model.
Check KML Out row numbers, In masks, and Scancode values. Verify KDN timing and ON wake.

**Enable capabilities by model.** Menus, drag and drop, the CLI, and the control service consult
the same capability list. The control service returns the actual model, display size, and key table.
New models reuse raw LCD capture. Enable specialized screen reading and assistant operations only
after verification for each model. Evaluate the assistant proof of concept separately.

<a id="如何判定能力对齐"></a>

## Capability acceptance criteria

Verify boot and full compatibility separately. Shared work in phases 5–7 can proceed in parallel.
Each batch exposes only verified capabilities.

| Capability | Acceptance criteria | References |
| --- | --- | --- |
| CPU and storage | For `G/S`, check read-only ROM mirroring. For `X/Q`, check two 128 KiB ROM views, Flash initialization, the LED window, and writeback. The Mac changes only a working copy. | `MOPS.C`, `I28F160.C`, `FILES.C` |
| Stack and objects | Use `HPHP48-` for `G/S` and `HPHP49-` for `X/Q`. Check system pointers and object sizes separately for G, S, and X/Q. For each model, test object import and export, bad headers, the clipboard, exact-number handling, and drag and drop. | `RPL.C`, `STACK.C`, `EMU48.C`, `KML.C` |
| RAM cards | Port 2 on `G/S` uses unpacked nibble images. Test no card, read-only access, insertion and removal, content changes, CRC, and interrupts separately. | `FILES.C`, `MOPS.C` |
| Documents | Open and save `.e48` and `.e49` in both directions with Emu48+. Check signatures, versions, KML, models, card CRCs, and backup restoration. Reject restoration to the wrong model even with a shared suffix. Test 48GX versus 48SX and 49G versus 50g separately. | `FILES.C`, `TYPES.H` |
| Transfer and debugging | Verify serial, infrared, printing, and interrupts by model. The 49G skips Redeye transmission but still checks LSRQ. Check breakpoints, single stepping, and the visible scope of each physical region and RPL inspection. | `SERIAL.C`, `REDEYE.C`, `DISMEM.C`, `DEBUGGER.C` |

**Verify SP68+ additions for the 50g separately.** Retain provenance for the current code.
For new ports, first compare both releases, then update the
[source matrix](../release/THIRD_PARTY_SOURCE_MATRIX.md) and tests by module.

- For `Q/50`, verify `81B8` through `81BE` added in `FETCH.C` and `OPCODES.C`.
  Check BUSCC `01/02`, `03/04/06`, `14`, and `41/42` against `APPLE.C`, covering underflow,
  overlapping copies, self-test restart, Flash erase and write, and mapping restoration.
  Keep the existing 50g regressions and record version differences supported by evidence.
- For Port 3 on the 50g only, check `0x60` through `0x66` against `SDCARD.C`, `FAT16.C`,
  and `FILES.C`. Targets include 16–2048 MiB FAT16 images, creation, read-only mode, directory
  enumeration, reads and writes, formatting, and remounting with a document. Unit-test missing cards
  and corrupt images. Use only isolated temporary media for formatting tests. Keep Mac50g’s current
  directory backend and safety limits. Evaluate directories, FAT16 images, and 48-series RAM cards
  separately.

## Acceptance records for each model

1. **Core verified.** Record the reference version, Model/Class, ROM and patch digests, input sequence,
   and cycle budget. Use synthetic ROMs for mapping, bounds, reset, and error cases.
   Extend reference traces in the [differential format](CORE_DIFFERENTIAL_TRACE.md).
   Compare PC, registers, cycles, MMU, IO, Timer, and writes. Preserve the first divergence.
2. **Boot verified.** Use a legally obtained user ROM and matching KML to cold-boot from empty
   memory. Record initialization choices. Inject key presses and releases separately through the
   C ABI or worker, export the actual LCD, and confirm input, power-off, and wake.
   Mark cases without a ROM, key table, or reference trace as pending. Never commit raw ROMs,
   skins, state, or runtime logs.
3. **Everyday use verified.** Check every matrix key, combinations, calculations, absence of stuck
   keys, document reopening, model changes, and rollback on failure. Verify contents with readable
   LCD dumps, screenshots, or text capture. Finish with AppKit routing for mouse, physical keys,
   focus, menus, and accessibility. Rerun regressions for the 50g and every enabled model in each batch.
4. **Compatibility verified.** Record applicable capabilities from the table and interoperability
   results in both directions. Explain exclusions and list untested cases. Mark a model as matching
   upstream only when shared features in the [migration audit](EMU48_MIGRATION_AUDIT.md) and the
   model-specific features both pass. Before release, repeat build, launch, input, and state restoration
   checks on Apple Silicon and Intel as required by the project plan.
