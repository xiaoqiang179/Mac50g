# Mac50g emulator implementation and acceptance plan

This companion to the [project plan](../PROJECT_PLAN.md) defines the implementation work and
acceptance criteria for phases 0–8.

## 1. Product goals

Mac50g is a native macOS calculator emulator. Keep the HP 50g as the runtime and regression baseline.
Add the **48GX, 48SX, and 49G** in that order under the [model expansion plan](MODEL_EXPANSION_PLAN.md).
The product covers only these 4 models. Match Emu48+ features and device behavior on each one.

Long-term compatibility goals include the following areas.

- Saturn instruction execution and device timing.
- Memory mapping, RAM cards, ports, and Flash behavior for each model.
- LCD, annunciators, contrast, grayscale, and calculator skins.
- The full keyboard matrix, mouse input, Mac keyboard mappings, and macros.
- State saving, automatic backups, Flash persistence, recent documents, and object import/export.
- Clipboard, drag and drop, printing or screenshots, sound, serial, infrared, and network transfer.
- A disassembler, RPL object inspector, memory viewer, breakpoints, tracing, and the remaining Emu48 debug tools.
- Multiple calculator configurations and model-specific behavior.

## 2. Fixed architectural decisions

[`PROJECT_CONVENTIONS.md`](../PROJECT_CONVENTIONS.md) maintains the mandatory rules for development,
verification, documentation, and Git. These decisions directly shape the target architecture.

1. **AppKit only.** Use AppKit for the app lifecycle, menus, windows, view controllers, controls,
   drawing, responder chain, drag and drop, and panels. App sources must never import SwiftUI.
2. **Headless emulation core.** Put CPU and device emulation in a cross-platform C/C++ library
   independent of AppKit.
3. **Stable runtime C ABI.** The default runtime and every saved document use
   `Emu48LegacyCore.h`. A local HP 50g pilot may use the SaturnCore CalculatorCore
   public C ABI through the host. AppKit controllers never access core internals.
   The early `HPEmuCore` is a frozen test comparator. Do not port new CPU, MMU, IO, Flash, or
   device behavior into it.
4. **Deterministic execution.** The core runs for a requested cycle budget. The host manages
   threads, clocks, frame pacing, and the app lifecycle.
5. **Read-only reference sources.** Use the imported `emu48/` directory only for comparison.
   Put ported code in core modules with clear responsibilities and preserve provenance and
   modification notices.
6. **One instance first.** Emu48 relies heavily on global state. The first milestone supports
   one calculator window. Enable multiple instances only after `Emu48LegacyCore` has moved every
   piece of state into an explicit machine context. The temporary SaturnCore
   session may suspend one legacy session in the same window. Only one runs at a time.

## 3. Target architecture

```text
NSApplication / AppDelegate
            |
CalculatorWindowController -- Menus / panels / responder chain
            |
CalculatorViewController -- LCD / keyboard / status / drag and drop
            |
EmulatorSession (Swift host coordinator)
            |
Emu48LegacyCore.h (runtime C ABI)
            |
CPU | MMU | IO | Timers | Keyboard | LCD | Flash | Persistence
```

Only test targets link `HPEmuCore`. They read its existing behavior for limited comparisons against
`Emu48LegacyCore`. New differential coverage must leave the second core frozen. Once original
reference traces and fixed regressions fully replace its value as a comparator, remove the target
or reduce it to a facade with no duplicate implementation.

The UI consumes immutable framebuffer snapshots and turns input into queued calculator matrix
events. It must never read or modify CPU registers directly.

### SaturnCore pilot

The optional SwiftPM integration uses only the local CalculatorCore product.
A temporary HP 50g 2.15 session starts cold from verified ROM bytes and owns its own
worker, keyboard, device time and display. Keep existing documents, recovery,
printer, SD, control and assistant features on the legacy side. Do not transfer
snapshots, read legacy globals from a pilot session or change the default.
The [project plan](../PROJECT_PLAN.md) tracks what has been verified.

For an authorized checkout, set `MAC50G_SATURNCORE_PATH` to the absolute
local SaturnCore package directory (verified at 4c2077c). Leave it unset
for ordinary builds and releases. Set `HP50G_ROM` to the local 2.15 packed
image for the ROM checks. Keep separate SwiftPM scratch paths for the
two configurations. For example, with both variables exported, run the tests
and build the trial application from the Mac50g checkout.

```sh
swift test --scratch-path .build/pilot --no-parallel --filter 'SaturnMachineTests|SaturnPilotWindowTests'
bash script/build_and_run.sh --build
```

Quit the regular app before opening `dist/SaturnPilot/Mac50g.app`. The two
bundles share the same application identifier. Open a native 2.15 document,
then choose **File → Use SaturnCore (HP 50g 2.15 Trial)**. The original
document pauses in its own worker. Only the
original packed image enters the new session, even when the document
has modified flash. The status line identifies the unsaved calculator.
Choose the same item again or close the temporary face with Command-W
to discard the trial and resume the original document. Command-Q returns
to the document before the normal save decision, including when quit is
cancelled. This switch is never remembered. Finish any assistant work first.
Switching retires the control connection, its undo record and the scratch
sandbox. The assistant reconnects on the legacy side.

The window test uses a temporary document and control socket. By default
it exercises AppKit offscreen. Set `MAC50G_PILOT_VISIBLE=1` for a separate
foreground check with a real key window. Set `MAC50G_PILOT_DUMPS` to an
existing local directory for backend-labelled LCD buffers and window captures.
The test waits for the observed display or indicator change and released keys
at each step. Compare the raw recovery, HOME and result buffers with the
headless run. Independently read the 2.15 stack to verify the single integer 7.

The adapter uses the existing HP 50g host key contacts, consumes tone
events and distinguishes sleeping device time from CPU cycles. Comparing
the pilot and legacy runtimes does not authorize publishing the private
checkout. The DMG script rejects a pilot environment.

## 4. Source mapping

The initial reusable behavior comes from `emu48/e48sp67plus/emu 48 plus source/`.

| Module | Reference files | macOS approach |
| --- | --- | --- |
| Saturn CPU | `OPCODES.C`, `FETCH.C`, `OPS.H` | Port to the headless core and preserve instruction behavior. |
| MMU and IO | `MOPS.C`, `IO.H` | Replace Win32 callbacks with injected host services. |
| HP 50g extensions | `APPLE.C`, `APPLE.H` | Prioritize `Q`/Class 50 Saturnator operations. |
| Flash | `I28F160.C` | Port the state machine and save through the host persistence interface. |
| Keyboard | `KEYBOARD.C`, KML key mappings | Combine the core matrix with native model configurations. |
| Timing | `ENGINE.C`, `TIMER.C` | Separate deterministic core cycles from host wall-clock throttling. |
| LCD | `DISPLAY.C` | Retain display memory decoding and replace GDI with a pixel framebuffer. |
| Files and state | `FILES.C`, `STACK.C`, `RPL.C` | Replace Win32 file APIs and add a versioned state format. |
| UI and skins | `EMU48.C`, `KML.C` | Reimplement in AppKit and support legacy KML import later. |
| Sound and transfer | `SOUND.C`, `SERIAL.C`, `REDEYE.C`, `UDP.C` | Implement with macOS frameworks after matching core behavior. |
| Debug tools | `DEBUGGER.C`, `DISASM.C`, `DISMEM.C`, `DISRPL.C` | Implement native AppKit tool windows in later phases. |

<a id="5-阶段和验收门槛"></a>

## 5. Phases and acceptance criteria

### Phase 0 — Repository and specification baseline

- Establish the AppKit-only rule, architecture, phase plan, and change log process.
- Provide repeatable build, run, and test commands.
- Record the reference ROM identity and initial HP 50g configuration.

**Acceptance requires** that new contributors can locate authoritative references, build and test
commands, and the next task without reverse-engineering the repository layout.

### Phase 1 — Core framework and ROM import

- Provide the `Emu48LegacyCore` runtime target with a public C ABI. Keep the early `HPEmuCore`
  as a frozen test comparator outside the app’s dependencies.
- Configure the HP 50g with `Q`, Class 50, and a 131×80 LCD.
- Unpack each ROM byte in Emu48 order, low nibble followed by high nibble.
- Build the AppKit application, window, controller structure, and native ROM open panel.
- Unit-test model configurations and ROM import.

**Acceptance requires** the app to launch as a foreground `.app` and report accurate packed
and unpacked sizes after loading a ROM. Never fabricate CPU output.

### Phase 2 — Saturn CPU and memory mapping

- Implement the register model, arithmetic helpers, field selectors, instruction dispatch,
  and cycle counting.
- Allocate HP 50g RAM, ports, and Flash, and implement MMU mapping.
- Expose headless APIs for single stepping and fixed-cycle execution.
- Add opcode canary tests and differential traces against Emu48+.

**Acceptance requires** matching PC, register, and memory traces from Emu48+ over selected boot intervals.

### Phase 3 — HP 50g boot, LCD, and keyboard

- Implement the Apple/Saturnator BUSCC operations needed to boot ROM 2.15.
- Support the timer and interrupt behavior required at cold boot.
- Provide a 131×80 framebuffer including a 16-row display-0/header area.
- Implement the full HP 50g keyboard matrix and AppKit mouse and physical keyboard handling.
- Draw a scalable native calculator face with visible key states.

**Acceptance requires** a cold boot to the calculator interface and matrix changes matching
Emu48+ for every calculator key.

#### Phase 3 input extension — Custom shortcuts

The [first shortcut implementation](KEYBOARD_SHORTCUTS.md) supports all 51 HP 50g keys,
multiple bindings, conflict prompts, recording, removal, and restoring defaults.
The 48GX uses a fixed layout. On the 50g, Custom mode shares settings between the native and
KML interfaces and disables physical Scancode input to prevent duplicate events.
Phase 5E macros can reuse input aggregation across sources and the input cancellation rules.

**Acceptance requires** custom assignments to survive relaunch and removed bindings to stay
unassigned. Verify that multiple sources, focus loss, mode or ROM changes, and recording cause
neither stuck keys nor unintended input. Collect separate evidence from matrix events, actual
LCD dumps, and final AppKit routing.

### Phase 4 — Runtime correctness and persistence

- Pace execution against real time and handle wake from power-off, app sleep, and system wake.
- Persist dirty Flash pages and save versioned state files atomically.
- Support automatic backup restoration and safe recovery after crashes.
- Provide LCD contrast and sound. See the
  [migration audit](EMU48_MIGRATION_AUDIT.md#53-lifecycle-display-and-sound) for the scope of
  grayscale presentation on the host.

**Acceptance requires** exact session restoration and a 60-minute timing test within the documented tolerance.

### Phase 5 — File and object workflows

- Load and save HP objects, integrate the stack, and support the clipboard and drag and drop.
- Manage port or storage card images and recent documents.
- Record and replay keyboard macros.

**Acceptance requires** representative objects and storage card images to round-trip in both
directions with Emu48+.

#### Phase 5 baseline

Mac50g manages one active [`.mac50g` document](MODEL_EXPANSION_PLAN.md#calculator-documents) in a
single window. Choose a ROM when creating a calculator. After saving, restore it directly from a file,
the recent list, or Finder. Each document represents an independent calculator. The host continues
to manage native preferences, the printer roll, and the 50g’s directory-backed SD card. Remaining
work includes explicit backups, objects, the stack, drag and drop, card media, and macros.

#### Phase 5 architectural boundaries

1. The first release still supports just one active calculator document. File workflows must respect
   the single-instance core. AppKit must never access `Chipset` directly.
2. A user document is one versioned file with integrity checks. It embeds the original packed ROM
   supplied by the user and records the UUID, Model/Class, ROM SHA-256, RAM, device state, and writable
   Flash deltas. Store external SD data, paper rolls, and third-party skin resources separately.
3. The choice at creation and ROM validation determine the model. A normal open validates the
   embedded ROM and model directly, without a separate ROM library. Several calculators can use
   the same image. Saving to a new file assigns a new UUID. Never write to the user’s original ROM.
4. User documents and crash recovery copies use the same format and are written separately.
   Offer import of legacy `.mac50gstate` files keyed by model and ROM digest only on creation.
   Preserve the old file after successful import and Save As.
5. Serialize all RPL object and stack reads and changes on the worker queue at instruction boundaries.
   Transfer bounded copies across the stable C ABI. Roll back any failure without leaving
   partially allocated objects or partial stack changes.
6. Route Finder opens, app menus, and drops through one content-first file classifier.
   A generic `.bin` extension cannot distinguish HP objects, ROMs, and raw printer data.

#### Phase 5A — Calculator documents, recent documents, and backups

1. **Implemented.** [Single-file format v1](CALCULATOR_DOCUMENT_FORMAT.md) stores the original ROM,
   v3 core state, and changed Flash pages of 4 KiB each. For the 50g, it removes the duplicate full
   Flash from v3. The 48GX core state contains only its two internal ports and machine state.
   Validate file length, version, digest, model, and memory layout.
2. **Implemented.** The [AppKit document workflow](../../Sources/Mac50g/CalculatorDocumentCoordinator.swift)
   shares model validation and single-window session handoff across New, Open, Close, Save, Save As,
   Open Recent, and Finder file events. Explicitly supplied files take priority. Normal startup first
   checks for pending recovery copies, then tries the last document. Show the welcome screen if no
   document is available.
3. **Implemented.** Confirm quitting and switching. For untitled documents, offer Save, Don’t Save,
   or Cancel. For named documents, autosave or prompt according to General settings. Canceling Save As,
   a failed write, or an externally replaced file leaves the current calculator intact.
   Roll back if the target fails to restore.
4. **Implemented.** Import legacy state read-only and create periodic recovery copies.
   Internal copies live in `Mac50g/Recovery` under Application Support and update every 60 seconds
   by default. After an abnormal exit, restore a copy as an untitled calculator while preserving
   the user’s document.
5. **Pending.** Implement explicit Save Backup, Restore Backup, and Delete Backup in Application
   Support, keyed by document UUID. Fully validate a backup before restoration and leave the current
   session unchanged on failure.

**Acceptance requires** creating a document, sending representative keys, saving, quitting,
and reopening. The actual LCD dump and stack contents must match the save point. The wrong ROM,
a corrupt document, canceling Open, and a failed backup restore must all leave the original
session intact.

#### Phase 5B — HP objects, RPL stack, and clipboard

1. **Implemented.** The 50g supports RPL object size validation and traversal, stack depth and
   per-level reads, and Push and Replace without garbage collection. The C ABI passes only buffers
   and capacities and keeps core addresses private. The 48GX currently offers read-only access
   to the standard stack.
2. Port binary headers, packed byte/nibble conversion, object validation, and Level 1 import/export
   from Emu48 `FILES.C`. The 50g and 49G use `HPHP49-`. The 48GX and 48SX use `HPHP48-`.
   Follow the reference by treating nonbinary input as an RPL String.
3. First implement object import without garbage collection, with full preflight and rollback.
   Add the reference garbage-collection retry separately. Report insufficient memory with a
   diagnostic error while preserving the running machine.
4. Add Load Object and Save Stack Level 1 Object to the File menu. Use menu validation to disable
   unavailable operations when there is no ROM, the stack is empty, or core state forbids the action.
5. Port text copy/paste for Integer, Real, Complex, and String from Emu48 `STACK.C`.
   Define a private Mac50g pasteboard type for lossless copying of arbitrary RPL objects.
6. The calculator handles stack operations through the standard `copy:`/`paste:` responder chain.
   The printer’s `NSTextView` continues to handle text selection. Keep the two routes independent.

**Acceptance requires** byte-for-byte round trips with Emu48+ in both directions for representative
Integer, Real, Complex, String, List, and Program objects. Text clipboard operations must respect
exact/approximate mode and the decimal separator setting. Explain each failure directly.

#### Phase 5C — Unified open and drag and drop

1. Add an independently testable file router. Identify `.mac50g`, KML, valid ROMs, objects with
   `HPHP49-` or `HPHP48-` headers, and directory-backed SD cards by content. Check which operations
   the current model supports. Ask users to choose a purpose for ambiguous `.bin` files.
2. Register the calculator window as an `NSDraggingDestination`. Share a single transactional
   route among Finder drops, system Open File events, and menu opens. Require confirmation before
   mounting a directory as a card or replacing the current document.

**Acceptance requires** the menu, Finder double-click, and drag and drop to reach the same handler
for each file type. Multiple files, wrong types, corrupt content, and cancellation must leave the
current machine unchanged.

<a id="阶段-5d存储卡工作流"></a>

#### Phase 5D — Storage card workflows

1. Complete the existing directory-backed Port 3. Save a security-scoped bookmark, use Settings to
   decide whether to remount on launch, and display the card name, read-only status, and capacity
   in a menu or status area. An invalid bookmark must safely fall back to no card.
2. Complete SD BUSCC `0x63` Filer enumeration so the real HP 50g Filer can browse the current host directory.
3. For 48GX and 48SX Port 2 RAM card images, implement mount, unmount, sharing, read-only mode,
   size and CRC checks, and atomic writeback. Check 48GX paging and the 48SX visible capacity limit separately.
4. On the 50g only, add Emu48+ SP68 Port 3 FAT16 image support, including creation, formatting, and
   remounting with a document. Keep and verify the existing directory backend separately.
   The 49G uses internal Port 2 and offers no SD card entry point.

**Acceptance covers** insertion, reopening, writing, and ejection for directory-backed Port 3,
FAT16 images, and Port 2 RAM cards. Both image types must round-trip with Emu48+ in both directions.
Allow formatting only on targets carrying the dedicated safety marker.

#### Phase 5E — Keyboard macros

1. Define a versioned `.mac50gmacro` format for the target model, logical keys or matrix positions,
   press/release edges, and relative timing. Record events after combining input sources to avoid
   duplicate mouse and physical keyboard events.
2. Replay in real time or at fixed intervals through the existing worker keyboard mailbox.
   Stop, focus loss, ROM changes, and app exit must release every held key.
3. Add Record, Stop, Play, Open, and Save menu commands. Connect existing KML `MenuItem`/`SysItem`
   callbacks individually to available document, object, and macro commands.

**Acceptance requires** a deterministic matrix sequence across recording, saving, opening, and
replay. Cancellation, reentry, window focus loss, and malformed files must never leave keys stuck
or bypass existing input aggregation.

#### Phase 5 commits and completion criteria

- Split each item into small, independently explainable and reversible commits for the core or
  format, host coordination, AppKit wiring, and acceptance checks. Update the development log
  with every change. Run `codegraph sync .` after source changes.
- Use headless unit tests for formats and core logic. Exercise objects, the stack, and macros in
  deterministic worker/C ABI integration tests. Check real AppKit routing last for file panels,
  the responder chain, and drag and drop.
- Verify stack, object, and document restoration results directly with an LCD dump, legible
  screenshot/OCR, or user observation. Never infer screen contents from logs, PC, pixel counts,
  or frame hashes.
- Mark phase 5 complete only after all five subphases meet their criteria. They cover documents
  and backups, objects and the stack and clipboard, unified open and drag and drop, card media,
  and macros.

### Phase 6 — Transfers and peripherals

- Support serial and infrared abstractions, network or UDP transfers, and the printing or screenshot
  features exposed by Emu48.
- Phase 6A’s [built-in HP 82240B](EMU48_MIGRATION_AUDIT.md#built-in-hp-82240b) already connects
  the 50g serial `TBR` and 48-series compatible infrared `LBR` transmit paths. It reuses the independent
  paper roll and printer panel in the calculator’s main window.
- Emu48+ SP68 added SD card images. Phase 5D covers their compatibility checks.

**Acceptance requires** passing loopback tests and observable failures in native AppKit diagnostics.
Verify the full HP82240B path from HP 50g serial `TBR` writes and HP48-compatible `LBR` Redeye writes
to visible paper. Raw data must round-trip without loss. A user must directly confirm representative
printed text and graphics.

### Phase 7 — Debugger and expert tools

- Implement breakpoints, stepping, tracing, and register and memory inspection.
- Provide a disassembler, RPL inspector, stack viewer, and symbol files.
- Build native AppKit utility windows with menu validation and responder-chain routing.

**Acceptance requires** reproducing the core Emu48 debugging scenarios without blocking or damaging
the running machine.

### Phase 8 — Additional models and release

#### Phase 8A — Model expansion

Follow the [model matrix and verification order](MODEL_EXPANSION_PLAN.md). Shared work in phases 5–7
can proceed in parallel. Retain the 50g (`Q/50`) runtime baseline and legacy state migration.
All three additions share the classic Saturn instruction path and a 64-row display.

1. **48GX (`G`).** Connect automatic ROM identification, import, reset, timing, and state isolation
   first. Verify `50g → 48GX → 50g` using a cold boot without an external card, key matrix injection,
   and actual LCD dumps. Then verify Port 2 paging and 48-series objects.
2. **48SX (`S`).** Reuse the 48GX display, object, and RAM card workflows. Verify memory layout,
   port priority, card status bits, clock offset, and key mapping separately.
3. **49G (`X`).** Reuse the 50g’s banked ROM, Flash, and 49-series object handling.
   Check classic Saturn dispatch, Flash writeback, and document isolation from the 50g.

Verify boot, input, display, timing, state restoration, and applicable file, card, peripheral, and
debug features for each model. Use Plus SP67 as the porting baseline and compare Plus SP68 separately
for changes to 50g extended instructions and SD images.

#### Phase 8B — Release

Deliver Intel and Apple Silicon builds, accessibility, localization, signing, notarization, GPL source
distribution, and release documentation.

The [interface language](../../README.md#workspace) follows the system by default and can switch
immediately between Simplified Chinese and English. Menus, workspace, printer, calculator, settings,
and assistant support this change. Preserve sessions, drafts, key bindings, and the paper roll across
switches. HP keycaps, LCD content, protocol fields, and existing content remain unchanged.
For new copy, check keys and placeholders in native resources and web dictionaries. Test narrow
panels and long prompts. Verify language resources in debug and release bundles outside the source tree.

The debug bundle and a local dual-architecture test image have passed checks on Apple Silicon.
Physical Intel hardware, macOS 13, combinations of system dialogs, and reply language from live
models remain unverified.

**Acceptance requires** the boot, input, and state compatibility suites for each calculator model
to pass on both supported Mac architectures.

## 6. Verification strategy

- Unit-test nibble arithmetic, opcodes, MMU, IO, timers, Flash, and the state format.
- Run deterministic integration tests with fixed cycle budgets.
- Compare differential traces of PC, registers, and memory with the Windows reference.
- Test framebuffer checksums and screenshots of selected interfaces.
- Test simultaneous keys, repeats, focus loss, and ON wake.
- Run long-duration timing, power-off, persistence, and corruption recovery tests.
- Before release, verify Debug and Release builds on Apple Silicon and Intel.

A visible interface alone cannot establish completion. Every phase must meet its acceptance criteria.

## 7. Licensing and ROM handling

The mechanically imported Emu48 Plus core files declare GPL v2 or later. Ported and derived code must
retain source and license notices. Relevant commits must also include `COPYING` and `NOTICE`.
Published apps must meet the corresponding source distribution obligations.
Users import their own legally obtained ROMs. Both `.mac50g` documents and internal recovery copies
contain firmware and user data. Exclude them from the app bundle, source archive, and repository.
The save panel reminds users to consider what they share.

## 8. Engineering conventions

See [project conventions](../PROJECT_CONVENTIONS.md) for verification, documentation, and commit rules.

<a id="9-当前工作"></a>

## 9. Current work

Phases 0 and 1 are complete. The [migration audit](EMU48_MIGRATION_AUDIT.md#3-feature-migration-matrix)
collects status and evidence. This plan maintains the acceptance criteria.
The [model expansion plan](MODEL_EXPANSION_PLAN.md) covers configurations and model-specific regressions.

| Area | Next work |
| --- | --- |
| Core and peripherals | Complete BUSCC, MMU, and [differential traces](CORE_DIFFERENTIAL_TRACE.md). Verify nondefault Flash state, cold-boot recovery, long-duration timing, and printer text and graphics. |
| Documents and objects | Add explicit backups in phase 5A. In 5B, implement object headers, packing conversion, and top-of-stack file round trips. Then proceed with drag and drop, card images, and macros. |
| Additional models | Follow the [next batches](MODEL_EXPANSION_PLAN.md#next-batches). Check 48GX external card paging and 48-series objects first, then verify the 48SX and 49G. |
| Release | Follow the [release guide](../release/RELEASING.md) and [source matrix](../release/THIRD_PARTY_SOURCE_MATRIX.md#6-release-blockers) to check architectures, resources, signing, notarization, and corresponding source. |

See the [documentation index](../README.md) for topic guides. If progress reports disagree,
check the acceptance evidence in the [development log](../DEVELOPMENT_LOG.md).
