# Emu48 feature migration audit

Last updated 2026-12-22

## 1. Purpose and scope

This audit tracks the port from Emu48 Plus to Mac50g across user-facing features, emulated device
behavior, and developer tools. It identifies which components still need porting, which call for
native macOS implementations, and which Win32 implementations can be left behind.

The audit uses four status categories.

- **Complete.** The feature runs in the app and has passed automated tests or acceptance checks
  with a real ROM or skin.
- **Partial.** A low-level implementation or a path for one model exists, but significant behavior,
  host integration, or verification remains outstanding.
- **Not started.** Neither the app nor the public core interface offers this workflow.
- **No direct port.** The requirement may remain, but macOS needs its own implementation.

The initial audit used commit `d98da18` on `main` as its baseline. The 2026-12-21 review covered
model scope, state migration, and changes in Plus SP68. On 2026-12-22, development records corrected
the reported progress on snapshots, the stack, audio, and printing.
See the [development log](../DEVELOPMENT_LOG.md) for the latest verification results.
All uncommitted code counts as work in progress.

## 2. Current architecture

The macOS app runs `Emu48LegacyCore` and uses `Mac50gHost` for host services.
Only test targets use the experimental `HPEmuCore`.

```text
Mac50g AppKit App
        |
        +-- Emu48LegacyCore  <- Runtime core
        +-- Mac50gHost      <- KML, state files, and other host services

HPEmuCore                    <- Early native rewrite experiment, test targets only
```

`Emu48LegacyCore` began with a mechanical import of the complete Emu48 `Opcodes`, `Fetch`, and
`Ops` implementations. The port progressively replaced platform dependencies with memory, Timer,
Flash, keyboard, and display interfaces that build on macOS. This path now underpins the working
product. The earlier instruction-by-instruction rewrite in `HPEmuCore` has stopped.

Keep one runtime core. Treat `Emu48LegacyCore` as the source of device behavior, expose it through
a stable C ABI, and gradually eliminate global state. The source of `HPEmuCore` is frozen for tests.
Do not extend its CPU, MMU, IO, Flash, or device implementations. Once original reference traces
and fixed regressions replace its remaining value as a comparator, remove the target or reduce it
to a shared facade with no duplicate implementation.

A separate differential test target links both cores. It uses `HPEmuCore` only as a frozen sample
of existing behavior. The app continues to run `Emu48LegacyCore` alone. Extend differential
coverage through the observation interface of `Emu48LegacyCore`, upstream reference traces, and
test assertions. Keep the second core frozen.

<a id="3-功能迁移矩阵"></a>

## 3. Feature migration matrix

| Area | Emu48 capability | Current Mac50g implementation | Assessment |
| --- | --- | --- | --- |
| Saturn CPU | Full fetch, decode, execution, cycle accounting, and interrupt boundaries | The runtime core uses the original full dispatch and executes a real HP 50g ROM. | Main implementation complete. Avoid a duplicate rewrite. |
| HP 50g MMU | ROM banks, RAM, P0/P1/P2, BS, card state | Q-model ROM views, port priorities, write protection, Bank-FF, and card state are connected. | Largely complete. Expand differential tests. |
| Flash | Intel ID/CFI, programming, buffered writes, erase, locks, and suspend | The 50g v3 snapshot’s FSTA chunk saves and restores transient WSM state. Documents store changed pages. | Largely complete. Verify nondefault WSM states explicitly. |
| Timers and interrupts | Timer1/2, SRQ, WKE, power-off, RTC | Deterministic counting, interrupts, SHUTDOWN, Timer wake, RTC seeding including the 10-minute auto-off target, and host sleep/wake are implemented. Long-duration timing tests are pending. | Largely complete. |
| LCD | Main/menu, header, annunciators, contrast, grayscale | Outputs 131×80 monochrome frames, the d0 header, contrast, and 6 annunciators. | Largely complete. Grayscale depends on Win32 GDI presentation timing and has no direct port. |
| Keyboard | Matrix, ON, mouse, physical keys, KML mapping | All 51 keys on the 50g support [custom shortcuts](KEYBOARD_SHORTCUTS.md). The 49 keys on the 48GX use a fixed mapping. | Both models have input regressions. Hardware layout coverage remains incomplete. |
| KML | Skin resources, Include, Locale, scripts, scaling, and host commands | The main Q-model parsing, drawing, and input paths passed Calypso 2K/4K checks. | Partial. Some host commands still need wiring. |
| State saving | Full CHIPSET, ports, documents, backups, and breakpoint state | v3 core snapshots, standalone documents embedding the original ROM, Flash deltas, legacy import, and crash recovery. | Partial. Explicit backups and breakpoint state remain open. |
| Sound | OUT level, BEEP2, waveform output, and device settings | OUT/BEEP2 feed host audio. Activity indication, mute, and volume controls are available. | Partial. Verify output device switching. |
| Native app UI | Document, edit, view, tools, and settings menus | Create a calculator from a ROM, open and save documents, use Open Recent, and restore the LCD and keyboard by model. KML is currently for development regressions only. | Partial. |
| HP objects and stack | Object import/export, stack copy/paste, RPL object handling | The 50g has object validation and stack read/write interfaces. The 48GX standard stack is read-only. | Partial. File and clipboard workflows remain open. |
| Card images | Port 2 RAM cards for the 48GX and 48SX and Port 3 FAT16 images for the 50g | Internal storage and directory-backed SD cards work on the 50g. Both image workflows remain open. | Not started. |
| Macros | Record, play, stop, real-time or fixed speed | None yet. | Not started. |
| Communications | Serial, infrared, UDP, infrared printing | Both serial and Redeye transmit queues feed the [built-in printer](#built-in-hp-82240b). Paper readback has been verified with a 50g ROM. | Partial. Manual text and graphics checks and general communications remain open. |
| Debugger | Disassembly, breakpoints, stepping, tracing, Profiler, registers/memory/RPL | A 20 Hz read-only window shows registers and the return stack. Other debugging features remain open. | Partial. |
| Multiple models | 4 models with 4 Model values covering 50g, 48GX, 48SX, and 49G | `Q/50` and `G/0` without an external card can run. Switching documents in one window restores the keyboard and display for the model in the document. | Partial. Single-window round trips and rollback on a corrupt document have passed. |

## 4. Completed work and stable foundations

### 4.1 CPU and basic execution

- `Emu48LegacyCore` uses the original Saturn opcode jump table. The small subset implemented
  in the early `HPEmuCore` no longer limits execution.
- Real-ROM runs have covered boot control flow, memory configuration, Timer branches, the first
  SHUTDOWN/WKE, keyboard input, and LCD output.
- A background worker drives the core serially, paces it against wall time at 6,045,696 cycles/s
  for Q or 2,015,232 cycles/s for G, and publishes immutable state snapshots to the main thread.

### 4.2 Q-model memory, Flash, and persistent storage

- Regressions cover P0, P1, P2, BS, ROM bank views, card presence and write protection, and mapping priority.
- I28F160 supports array, ID, CFI, and status reads, byte and buffered programming, block and chip
  erase, suspend/resume, and lock-state semantics.
- User documents distinguish instances by UUID, verify contents with the base ROM SHA-256 and file
  checksum, and use atomic writes.
- A 50g document saves the original ROM, changed Flash pages, and three internal ports.
  Legacy state grouped by ROM digest can be imported read-only.

### 4.3 Input, display, and skins

- The entire 51-key HP 50g matrix accepts on-screen keys, physical keyboard input, and KML matrix input.
- The LCD combines the main region, menu, and two consecutive pages of d0 header data, and reports
  contrast and annunciator state.
- KML supports Windows-1252, Include, Locale, relative ROM/Bitmap/Patch paths, transparent colors,
  Scale, Scancode, NoHold/Virtual, Map, Press/Release, IfFlag/IfPressed/IfMem, and related behavior.

## 5. Remaining work on runtime correctness

### 5.1 Complete Q-model Apple/Saturnator BUSCC support

`Sources/Emu48LegacyCore/Legacy/Apple.c` covers a subset of the boot and observed execution paths.
Continue porting the upstream functions in groups with differential tests. The following groups
are complete against the stated reference.

- **Complete.** RPL2/FALSE/DOFALSE at `0x00`, `0x03`, and `0x04` restore the two-level D0 RPL
  jump, D.A decrement and underflow carry, D1 push, Q-model `FALSE=0x03AC0`, P/PCHANGED,
  preservation of the upper C fields, PC/cycles, and the CRC side effects of `Nread`.
  BUSCC RPL2 and the existing `81B1` LOOP2 share one ported implementation.
- **Complete.** MOVEDOWN/MOVEUP at `0x06` and `0x07` cover chunked transfers exceeding a single
  16-nibble buffer, copy direction for overlapping regions, zero length, 20-bit address wraparound,
  dynamic P field refresh, pointer and status side effects, and `Npeek` reads that leave the CRC unchanged.
- **Complete.** CREATETEMP at `0x08` updates Q-model `TEMPTOP`, `RSKTOP`, `DSKTOP`, and `AVMEM`,
  moves the overlapping return stack upward, and writes the object link field. It preserves the Apple
  call’s no-GC boundary. Tests cover normal, exact-fit, and zero lengths, insufficient space, the
  maximum 20-bit request, corrupt layouts, upper B/C field preservation, D0/D1, carry, PC/cycles,
  and direct memory evidence that the CRC stays unchanged.
- **Complete.** Basic memory configuration at `0x40` reuses Legacy MemoryBus `Reset/Config` to
  restore Q-model I/O at `0x00100` and 256 KB P0 at `0x80000`. Tests verify removal of the old
  P1 mapping, retention of the P0 backing store, preservation of C and carry, P/PCHANGED, and
  consumption of the entire instruction.
- **Complete.** The `0x42` Flash write helper ports `FlashROMAddr` linear address decoding and
  direct array writes that bypass the WSM. Coverage includes source and destination nibbles,
  truncation to remaining capacity, D0/D1 advancement, carry, and PC/cycle consumption.
- **Complete.** OUTBYT at `0x56` sets the LA6 Transmitting annunciator and sends A’s low byte to
  the host network queue. UDP belongs to P3 and remains unconnected. Checks cover `P=0`, carry,
  and full instruction consumption.
- **Complete.** The 64-bit register operations from `0x80` through `0x8A` cover moves, addition,
  subtraction, multiplication, division, modulo, negation, shifts, and XOR. Tests cover W, narrow
  fields, WP/P=15, F1 fallback, register aliasing, and full instruction consumption.
- **Complete.** For user fields `F1` through `F7`, decoding fields `8..14` falls back to the
  whole W field and encoding writes the whole W field, as in the reference. SETFLDn at `0x7F`
  sets carry and consumes the instruction. The reference disables the `w.fld[]` user masks,
  so there is no additional field state to port.

These results use Plus SP67 as the reference. Compatibility no-ops including KEYDN, doslow, native,
remote, data-streamer, and ARM retain the reference instruction lengths and state side effects.
Plus SP68 implements SD selectors and changes some BUSCC operations and `81B8` through `81BE`.
Verify those differences separately on the 50g under the
[model expansion plan](MODEL_EXPANSION_PLAN.md#capability-acceptance-criteria).

The 64-bit ALU defines edge cases explicitly to keep upstream C undefined behavior out of the macOS
host. Division by zero consumes the entire instruction while preserving the destination register
and carry. Logical shifts by 64 or more yield zero. Two’s-complement negation uses unsigned arithmetic
modulo 2^64. Revise these rules only with direct trace evidence from the Saturnator binary.
Do not rely on incidental compiler or CPU behavior.

### 5.2 Complete a stable, upgradable, exact state format

**Complete in v3.** The version 3 snapshot uses explicit little-endian chunks.
Each has a `tag(4)+version(4)+length(4)` header.

```text
Envelope
  CORE  CPU registers, PC, return stack, cycles, interrupt state
  MMU   IOC/P0/BS/P1/P2 configuration, Bank-FF, card state
  IORE  IORam
  TIMR  T1/T2, phase/remainder, running
  DISP  Display registers, d0 header, contrast
  FSTA  Flash WSM transient and lock state
  STOR  Flash, P0, P1, P2 contents
```

- The format no longer depends on the ABI, alignment, or structure layout implied by `sizeof(CHIPSET)`.
  Timer1 phase, Timer2 cycle remainder, and transient Flash WSM state now persist and restore.
- Restore parses each chunk into temporary buffers and validates everything before committing the
  change atomically. Corrupt or unknown-version snapshots leave the running machine untouched.
  Entry 0136 added v2 migration. Legacy v2/v3 files load only as `Q/50`. The 48GX v3 path checks
  the G-model header and port sizes. Its STOR contains only P0/P1 and it has no FSTA or writable ROM.
- Core state chunks exclude host fields such as the audio edge queue, host pacing, and window position.

**Remaining work.** Byte equality and the default state path cover the FSTA round trip.
Explicit assertions for nondefault WSM states are still missing.

<a id="53-运行生命周期显示和声音"></a>

### 5.3 Lifecycle, display, and sound

- **Known issue.** After a cold boot with fresh memory (empty RAM), choosing **YES** to recover
  memory stalls in the slow Recovering Memory scan. The hot ROM range is `0x2D9D~0x3142`.
  The machine shuts down with a blank display after 169 million instructions. Entry 0128 fixed
  only the spurious LCR interrupt at `0xF/0x1C/0x23` and verified recovery of initialized memory.
  It did not cover empty RAM plus YES. BUSCC, RPL, Timer, MMU, interrupts, and cards_status
  matched the Emu48 reference in individual comparisons. Trace the actual worker path to determine
  which interrupt or condition still blocks progress. **For now, choose NO at the cold-boot prompt
  to use the fast path.**
- **Complete.** On macOS `NSWorkspace.didWakeNotification`, the worker resets its wall-clock pacing
  baseline (`pacingCycles`/`pacingHostStart`/`idleHostTime`). Time asleep no longer counts toward
  the current execution budget.
- **Complete.** `LegacyRTC` ports `SetHP48Time` from Emu48 `TIMER.C`. It seeds the Port0 clock
  block from local host time (13 time nibbles + 4 Kermit CRC nibbles + 13 auto-off nibbles + sentinel).
  This supplies a valid clock for `DATE`/`TIME`/`CLKADJ` and the 10-minute auto-off target.
  As recorded in entry 0151, seeding occurs only on fresh memory and explicit reset.
  Snapshot restoration and host wake preserve Port0.
- **Remaining work.** Run long-duration tests across days, time zones, and daylight saving changes,
  measure drift, and visually verify the visible `DATE`/`TIME` values on a real ROM.
- **Grayscale has no direct port.** Emu48 implements grayscale in Win32 GDI presentation.
  `DIBPIXEL4` accumulates 4 frames from static 1-bit video memory and maps the result through a palette.
  Per-pixel shades arise when the ROM dithers against a host-timed VBL counter
  (`GetLineCounterGray` uses QueryPerformanceCounter). This behavior belongs to the presentation
  layer. The current 131×80 monochrome frame supplies equivalent device functionality and
  `contrast` reports contrast. Reproducing grayscale later would require a separate host timebase
  and verification of ROM-side dithering. Keep Win32 timers out of the port.
- OUT/BEEP2 edges feed [host audio output](../../Sources/Mac50g/BeeperAudioOutput.swift).
  Device switching, underruns, and listening checks on each model remain open.
  The next section covers periodic recovery.

## 6. User workflows to add

### 6.1 Documents, backups, and recent files

- New, Open, Save, Save As, confirmation before closing, recent documents, startup recovery,
  and corrupt-state diagnostics are connected.
- [Standalone documents](MODEL_EXPANSION_PLAN.md#calculator-documents) embed the user’s ROM.
  Periodic recovery copies are written separately.
- Explicit Save Backup, Restore Backup, and Delete Backup remain open.

### 6.2 Objects, stack, clipboard, and drag and drop

- Recognize HP48/49 object headers and implement Load Object and Save Object.
- The 50g exposes object size, stack depth, per-level reads, no-GC allocation, and Push/Replace.
  Import still needs a retry after garbage collection.
- Add Copy Stack, Paste Stack, and Copy Screen.
- Route Finder drops of objects, ROMs, KML, state files, and card images by type with diagnostics.

### 6.3 Card images and macros

- Mount, unmount, share, write-protect, and check CRCs for external Port 2 RAM card images on
  the 48GX and 48SX.
- On the 50g only, create and mount Port 3 FAT16 images, perform file operations, and restore
  the mount with the document.
- Record, play, and stop keyboard macros with real-time or fixed-interval playback.
- KML `MenuItem`/`SysItem` currently expose only callback boundaries. Connect each host command
  as it becomes available.

### 6.4 Settings and output

- The 50g and 48GX both offer General and Audio settings. Only the 50g offers Keyboard settings.
  Skins remain available through development entry points only.
- Support screenshots, screen copying, and printing. Map KML tokens such as `Print` to actual host features.
- Use `NSDocumentController`, `UserDefaults`, `NSPasteboard`, drag-and-drop APIs, and the system
  print panel. Leave the Windows Registry and message loop behind.

## 7. Communications and debugger

### 7.1 Communications and peripherals

- Verify general serial and infrared transmission, reception, and loopback separately, including
  baud rate, break, TX/RX, and USRQ.
- Add UDP transport or a network backend for modern environments.
- Model low battery as configurable simulated hardware state. Following the Mac battery would
  require a separate product decision.

<a id="内置-hp-82240b"></a>

#### Built-in HP 82240B

**The 50g prints through the serial UART’s `TBR`.** Entry 0130 corrected the earlier infrared
assumption. The 48-series compatibility path uses `LCR/LBR`. Redeye decodes half-bit frames,
corrects up to two missing bits, and updates `LSRQ` and interrupts. Each path has its own bounded
queue. The [worker printer pipeline](../../Sources/Mac50gHost/HP82240PrinterPipeline.swift) drains
the queues in order, feeds bytes to the headless `HP82240Core`, and publishes updated rows plus
drop and correction diagnostics in immutable snapshots.

Protocol references are `Write82240` in `HP82240B/Source/Data.cpp` and `Graph.cpp`.
The paper is 166 dots wide. Power-on defaults are Roman-8, regular width, and no underline.
The ESC parameters below are decimal.

| Input | Behavior |
| --- | --- |
| `ESC 255`, `ESC 254` | Reset print mode or run one self-test, respectively. |
| `ESC 253/252`, `ESC 251/250` | Turn double width or underlining on and off, respectively. |
| `ESC 249/248` | Select ECMA-94 or Roman-8. |
| `ESC n`, `1 ≤ n ≤ 166` | Draw the next n bytes column by column, even across batches. |
| `0x04`, `0x0A` | Advance paper in normal text mode. |

Use the View menu or `⌘⇧P` to toggle the [printer panel](../../README.md#workspace) on the left
of the main window. The [active roll](../../Sources/Mac50gHost/PrinterStateStore.swift) saves and
replays the raw byte stream independently of calculator documents. Users can open and save `.bin`,
export PNG and paginated PDF, copy the paper, and print through the system dialog.

Entry 0240 recorded PRST text from an isolated real 50g ROM and a graphics row count after a
screen print. A count cannot establish image content. Phase 6A still requires direct user
confirmation of representative text and graphics, plus checks of paper feed, clearing, reopening
the raw stream, and exports. Record coverage separately for each model.

### 7.2 Debugger and expert tools

- The first native tool window uses extended read-only C ABI snapshots to display the Emu48
  debugger’s 22 register/status entries and 8-slot, 20-bit return stack live. It never accesses
  the global `Chipset` directly.
- Add Run, Break, Run to Cursor, and Step Into/Over/Out.
- Add views for code, registers, MMU, memory, stack, RPL objects, and miscellaneous state.
- Add normal, NOP3, CODE Object, and RPL breakpoints and persist them.
- Support HP/Class disassembly mnemonics, symbol files, and address lookup.
- Add Last Instructions, trace, Profiler, write-only register, and interrupt information.
- Add memory search, import, export, and switching between physical and logical mappings.

Use new read-only snapshots and a C ABI for controlled debug commands.
AppKit windows must never access the global `Chipset` directly.

<a id="8-其他机型"></a>

## 8. Other models

Standard SP68 uses Model values `6AEGSX`. Plus SP67 and SP68 both use `26AEGPQSX`.
Upstream lists 12 models. Mac50g targets only the 4 below.
See the [model matrix](MODEL_EXPANSION_PLAN.md#models-and-versions) for their configurations.

| Hardware and scope | Runtime evidence | Next checks |
| --- | --- | --- |
| `Q/50` 50g | Default boot, KML validation of Class 50, and calculation, save, and reopen checks with 2.15 | Legacy state migration and single-window model switching regressions |
| `G` 48GX | Revision R cold-boots without an external card. The native 49-key panel and Real 48GX KML both run. Tests cover the 64-row LCD, addition, power cycling, and state restoration. | Full instruction reference traces, RAM card paging, and 48-series objects |
| `S` 48SX | Unavailable | Configuration and mapping order, card status bits, external card capacity limits, and RTC offset |
| `X` 49G | Unavailable | Banked ROM, Flash, 49-series objects, and document isolation from the 50g |

The following 8 models serve as upstream references only. They fall outside implementation and
acceptance scope.

- 48gII hardware revision 1 (`2`) and 49g+ (`Q`, optional Class). KML import must distinguish
  the latter from `Q/50`.
- 38G (`A`, `6`), 39G and 40G (`E`), 39g+, 39gs, and 40gs (`P`). Emu48+ disables host stack
  and object drag and drop for these six models in `EMU48.C` and `KML.C`.

## 9. Win32 implementations without a direct port

The underlying requirements may remain. Use macOS frameworks for their implementation.

| Win32 implementation | macOS approach |
| --- | --- |
| GDI bitmaps, window messages, resource dialogs | AppKit/Core Graphics |
| `waveOut`, audio device enumeration | CoreAudio/AVAudioEngine |
| Registry, private INI, Win32 MRU | `UserDefaults`, `NSDocumentController` |
| Win32 COM port | Separate serial backend or POSIX I/O |
| Built-in BMP/PNG/GIF decoding | `NSImage`/ImageIO |
| Win32 file mapping and dialogs | `Data`/mmap, `NSOpenPanel`/`NSSavePanel` |
| DDE, `EMU48DLL`, `DEBUGDLL` | Skip by default. Design a native automation API if a specific compatibility need emerges. |

Calculator compatibility does not require DDE or Windows DLL embedding.
For future automation, prefer a CLI, URL scheme, XPC, or an explicitly versioned local protocol.

## 10. Implementation and acceptance

Follow [current work in the emulator plan](EMULATOR_PLAN.md#9-current-work).
Move an item from partial to complete only once it reaches the actual AppKit menus, responder chain,
or stable C ABI and passes the corresponding automated tests or acceptance checks with real samples.
