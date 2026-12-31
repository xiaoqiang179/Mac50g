<p align="center">
  <img src="Packaging/AppIcon-legacy.png" width="96" height="96" alt="Mac50g app icon">
</p>
<h1 align="center">Mac50g</h1>
<p align="center">
  <a href="https://github.com/xiaoqiang179/Mac50g/releases">Releases</a> ·
  <a href="#compatibility">Compatibility</a> ·
  <a href="#roadmap">Roadmap</a> ·
  <a href="#build-from-source">Build from source</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="CONTRIBUTING.md">Contributing</a> ·
  <a href="README_ZH.md">简体中文</a>
</p>

Mac50g runs HP 50g and HP 48GX ROMs in a native AppKit interface on **macOS 13 or later**.
Its [Saturn core](Sources/Emu48LegacyCore/) is a port of Emu48+. Mac50g emulates the HP 82240B
printer, monitors CPU registers in real time, and exposes the HP 50g’s LCD and RPL stack to external tools.

[**Download Mac50g v0.4.0**](https://github.com/xiaoqiang179/Mac50g/releases/tag/v0.4.0)
for Apple Silicon and Intel. The app uses an ad hoc signature and has not been notarized by Apple.

![HP 50g plotting sin(3x) × cos(x/2), with the equation and graph on the HP 82240B paper roll and the AI assistant on the right](website/src/media/workspace-en.jpg)

## Compatibility

Bring your own ROM to create a calculator. Mac50g supports both packed and unpacked images of the ROMs below.

| Model | Tested ROM | LCD | Keyboard | External storage |
| --- | --- | --- | --- | --- |
| HP 50g | Emulator 2.15 (`rom.49g`) | 131×80 | [51 remappable keys](docs/emulator/KEYBOARD_SHORTCUTS.md) | Folder-backed SD card on Port 3 |
| HP 48GX | Revision R (`gxrom-r`) | 131×64 | 49 fixed mappings | No external RAM cards |

Use **File → New Calculator…** (⌘N) to load a ROM and **Open…** (⌘O) to restore a document.
The [ROM notes](docs/emulator/MODEL_EXPANSION_PLAN.md#opening-a-rom) cover identification and the shared 2.10 image.

**Upgrading from v0.2.0?** Press ⌘N, select your original ROM, and choose **Import Session** when prompted.
Press ⌘S to save a `.mac50g` file. Mac50g keeps your previous automatic save.

Each [`.mac50g` document](docs/emulator/CALCULATOR_DOCUMENT_FORMAT.md) stores the model, original ROM,
memory, and execution state. Printer rolls and external storage remain separate.
**Anyone who receives a document also receives its firmware and user data.**

## Workspace

**HP 50g QWERTY keyboard** · Choose **View → Show QWERTY Keyboard** to dock the keyboard beside
the calculator. Enter letters and symbols alongside the original keypad. The RPL reference above
the keys shows how to write strings, vectors, matrices, and programs.

![HP 50g with the QWERTY keyboard and RPL object syntax reference on the right](website/src/media/qwerty-en.png)

- **HP 82240B** (⌘⇧P) renders text and graphics from the printer byte stream. Import or export raw
  `.bin` data, or export the paper roll as PNG or paginated PDF.
- **Saturn register viewer** (⌘⇧R) shows registers, flags, and the eight-entry return stack at 20 Hz
  without stopping the CPU.
- **[AI assistant](tools/ai-assistant/README.md)** (⌘⇧A) operates the HP 50g through keystrokes
  and checks the LCD and RPL stack. It requires Node.js 20+ and a provider API key.
- **[MCP bridge](tools/packages/mac50g-mcp/README.md)** connects stdio clients to the HP 50g session
  over a Unix socket. Clients can query `get_capabilities`, send keys, and read the display, stack, and printer output.

**Settings → General → Language** defaults to the system language. Switching between English and
Simplified Chinese leaves the ROM display and key legends unchanged.

## Roadmap

1. **Core emulation** (complete) — Run HP 50g and HP 48GX ROMs, emulate the keypad and LCD,
   and save and restore calculator state.
2. **AI extensions** (in progress) — Improve how the HP 50g assistant searches the manual,
   executes multi-step tasks, and verifies results against the LCD and RPL stack.
3. **RPL debugger** (planned) — Write RPL code in a dedicated editor window and run it on the
   emulated calculator. Set breakpoints, step through the source, and inspect the RPL stack as it changes.
4. **To be determined**

## Build from source

Requires a Swift 6 toolchain with the macOS SDK, Node.js 20+, pnpm, and Python 3.

```sh
pnpm --dir tools install
./script/build_and_run.sh --build
```

The script produces `dist/Mac50g.app` and refuses to rebuild while Mac50g is running.
Omit `--build` to launch after building. The `50g` and `48gx` modes take ROM paths from
`HP50G_ROM` and `HP48GX_ROM`, respectively.

## Development

Start with the [contributor guide](CONTRIBUTING.md) for the repository map, development build,
and verification workflow. Run `swift test --no-parallel` for the native targets and `pnpm --dir tools test` for the tools.
The [debug CLI](docs/emulator/DEBUG_CLI.md) replays keys through the same input queue as AppKit
and captures LCD frames and printer streams for regression tests.

For [bug reports](https://github.com/xiaoqiang179/Mac50g/issues), include the build, model, ROM revision,
and a reproducible key sequence. Omit ROMs and `.mac50g` files.

Engineering notes · [Emu48+ compatibility](docs/emulator/EMU48_MIGRATION_AUDIT.md) ·
[Project conventions](docs/PROJECT_CONVENTIONS.md) · [Release builds](docs/release/RELEASING.md) ·
[Development log](docs/DEVELOPMENT_LOG.md)

## License

[GPL-2.0-or-later](COPYING). See [third-party notices](NOTICE.md) for Emu48+, HP82240B,
keyboard layouts, and fonts.
