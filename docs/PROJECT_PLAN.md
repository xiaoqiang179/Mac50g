# HP48Emu Project Plan

Last updated: 2026-07-18

## 1. Product goal

Build a native macOS emulator for the HP 48/49/50 calculator family and
reproduce the user-visible Emu48+ feature set. The first supported machine is
HP 50g because the repository currently contains its emulator ROM and the
Emu48+ `Q`-model extensions.

The long-term compatibility target includes:

- Saturn instruction execution and device timing.
- HP 48/49/50 memory maps, RAM cards, ports, and flash behavior.
- LCD, annunciators, contrast, grayscale, and calculator skins.
- Complete keyboard matrix, mouse input, Mac keyboard mapping, and macros.
- Save states, automatic backups, flash persistence, MRU documents, and
  object import/export.
- Clipboard, drag and drop, printing/capture where applicable, sound, serial,
  infrared, and network transports.
- Disassembler, RPL object inspection, memory viewer, breakpoints, tracing,
  and the remaining Emu48 debugger tools.
- Multiple calculator profiles and model-specific behavior.

## 2. Non-negotiable architecture decisions

1. **AppKit only.** The app lifecycle, menus, windows, view controllers,
   controls, drawing, responder chain, drag and drop, and panels use AppKit.
   SwiftUI must not be imported by an application source file.
2. **Headless emulator core.** CPU and device emulation live in a platform-
   neutral C/C++ library with no AppKit dependency.
3. **Stable C ABI.** Swift reaches the emulator only through the public
   `HPEmuCore.h` interface. Internal Emu48 data structures are never exposed to
   AppKit controllers.
4. **Deterministic execution.** The core executes a requested cycle budget.
   The host owns threads, clocks, presentation cadence, and application
   lifecycle decisions.
5. **Reference source stays reference-only.** The imported `emu48/` tree is
   preserved for comparison. Ported code is moved into focused core modules
   with source provenance and modification notices.
6. **One machine instance first.** Emu48 relies heavily on global state. The
   first milestone supports one calculator window; multi-instance support is
   enabled only after state is encapsulated per `HPEmuMachine`.
7. **Every modification is documented.** Any source, build, test, asset, or
   documentation change must append an entry to `DEVELOPMENT_LOG.md` in the
   same change set.

## 3. Target architecture

```text
NSApplication / AppDelegate
            |
CalculatorWindowController -- menus / panels / responder chain
            |
CalculatorViewController -- LCD / keyboard / status / drag and drop
            |
EmulatorSession (Swift host coordinator)
            |
HPEmuCore.h (C ABI)
            |
CPU | MMU | IO | timers | keyboard | LCD | flash | persistence
```

The UI consumes immutable framebuffer snapshots. Input becomes queued
calculator matrix events. It never reads or mutates CPU registers directly.

## 4. Source-port map

Initial reusable behavior comes from `emu48/e48sp67plus/emu 48 plus source/`:

| Area | Reference modules | macOS treatment |
| --- | --- | --- |
| Saturn CPU | `OPCODES.C`, `FETCH.C`, `OPS.H` | Port into headless core; retain instruction behavior |
| MMU and IO | `MOPS.C`, `IO.H` | Remove Win32 callbacks and inject host services |
| HP 50g extensions | `APPLE.C`, `APPLE.H` | Port `Q`/Class 50 Saturnator operations first |
| Flash | `I28F160.C` | Port state machine; persist through host storage API |
| Keyboard | `KEYBOARD.C`, KML button mappings | Core matrix plus native profile data |
| Timing | `ENGINE.C`, `TIMER.C` | Split deterministic core cycles from host clock pacing |
| LCD | `DISPLAY.C` | Preserve memory decoding; replace GDI with pixel framebuffer |
| Files/state | `FILES.C`, `STACK.C`, `RPL.C` | Replace Win32 file APIs and add versioned state format |
| UI/skin | `EMU48.C`, `KML.C` | Reimplement with AppKit; optionally import legacy KML later |
| Sound/transport | `SOUND.C`, `SERIAL.C`, `REDEYE.C`, `UDP.C` | Implement with macOS frameworks after core parity |
| Debugging | `DEBUGGER.C`, `DISASM.C`, `DISMEM.C`, `DISRPL.C` | Native AppKit inspector/tool windows in later phases |

## 5. Phases and gates

### Phase 0 — Repository and specification baseline

Deliverables:

- AppKit-only rule, architecture, staged plan, and modification-log policy.
- Reproducible build/run entrypoint and test command.
- Reference ROM identity and initial HP 50g profile facts recorded.

Gate: a new contributor can identify the source of truth, build command, test
command, and next phase without reverse-engineering the repository layout.

### Phase 1 — Core shell and ROM ingestion

Deliverables:

- `HPEmuCore` target with opaque machine ownership and C ABI.
- HP 50g profile (`Q`, Class 50, 131x80 LCD).
- Packed ROM byte to low/high nibble expansion matching Emu48.
- AppKit application/window/controller shell and native ROM open panel.
- Unit tests for profile and ROM ingestion.

Gate: the app launches as a foreground `.app`, loads the provided ROM, and
reports the exact packed and unpacked sizes without executing fake CPU output.

### Phase 2 — Saturn CPU and memory map

Deliverables:

- Register model, arithmetic helpers, opcode dispatch, cycle accounting.
- HP 50g RAM/port/flash allocation and MMU mapping.
- Headless instruction-step and fixed-cycle APIs.
- Golden opcode tests and differential traces against Emu48+.

Gate: deterministic PC/register traces match Emu48+ for selected boot ranges.

### Phase 3 — HP 50g boot, LCD, and keyboard

Deliverables:

- Apple/Saturnator BUSCC operations required by ROM 2.15.
- Timer and interrupt behavior required for cold boot.
- 131x80 framebuffer including 16-line display-0/header behavior.
- Full HP 50g keyboard matrix and AppKit mouse/physical-key handling.
- Native scalable calculator face and key states.

Gate: cold boot reaches the calculator UI and all calculator keys generate the
same matrix transitions as Emu48+.

### Phase 4 — Runtime correctness and persistence

Deliverables:

- Real-time pacing, shutdown/wakeup, app sleep/wake handling.
- Flash dirty-page persistence and atomic versioned save states.
- Automatic backup/restore and crash-safe state recovery.
- LCD contrast/grayscale behavior and sound.

Gate: a saved session restores exactly and a 60-minute timing test remains
within the documented tolerance.

### Phase 5 — File and object workflows

Deliverables:

- HP object load/save, stack integration, clipboard, drag and drop.
- Port/card image management and recent documents.
- Keyboard macro recording/playback.

Gate: representative objects and card images round-trip against Emu48+.

### Phase 6 — Transport and peripheral parity

Deliverables:

- Serial and infrared abstractions, network/UDP transport, printer/capture
  features where Emu48 exposes them.
- Optional SD behavior beyond the original Emu48+ no-op implementation,
  tracked separately from parity.

Gate: transport tests pass with loopback peers and failure behavior is visible
through native AppKit diagnostics.

### Phase 7 — Debugger and expert tools

Deliverables:

- Breakpoints, stepping, tracing, register and memory inspection.
- Disassembler, RPL inspector, stack viewer, symbol files.
- Native AppKit auxiliary windows with menu validation and responder routing.

Gate: the core debugger scenarios used by Emu48 can be reproduced without
blocking or corrupting the running machine.

### Phase 8 — Additional models and release

Deliverables:

- Device profiles and legal user-ROM import for HP48SX/GX, HP49G, HP48gII,
  and HP49g+.
- Intel/Apple Silicon builds, accessibility, localization, signing,
  notarization, GPL source distribution, and release documentation.

Gate: per-model boot/input/state compatibility suites pass on both supported
Mac architectures.

## 6. Verification strategy

- Unit tests for nibble math, opcodes, MMU, IO, timers, flash, and state format.
- Fixed-cycle deterministic integration tests.
- Differential PC/register/memory traces against the Windows reference build.
- Golden framebuffer checksums and selected screenshot tests.
- Input tests covering simultaneous keys, repeats, focus loss, and ON wakeup.
- Long-running timing, shutdown, persistence, and corruption-recovery tests.
- Debug and release builds on Apple Silicon and Intel before release.

No phase is complete solely because its UI exists; it must pass its gate.

## 7. Licensing and ROM handling

The imported Emu48+ source includes GPL v2. Ported or derivative code must keep
notices and the distributed application must meet the corresponding source
distribution obligations. ROM files are not application assets: release builds
must ask the user to import a legally obtained ROM and store a working copy in
Application Support.

## 8. Immediate next work

After the Phase 1 scaffold is verified:

1. Define the complete `HPEmuMachine` register/device state without Win32 types.
2. Port nibble arithmetic helpers and add exhaustive tests.
3. Port the opcode fetch/dispatch path with deterministic single-step support.
4. Add a trace format shared by the macOS core and reference comparisons.
