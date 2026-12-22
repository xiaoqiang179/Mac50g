<p align="center">
  <img src="Packaging/AppIcon-legacy.png" width="96" height="96" alt="Mac50g app icon">
</p>
<h1 align="center">Mac50g</h1>
<p align="center"><strong>HP 50g and 48GX graphing calculator emulator for macOS</strong></p>
<p align="center">
  English · <a href="README_ZH.md">简体中文</a>
</p>
<p align="center">
  <a href="https://github.com/xiaoqiang179/Mac50g/releases">Releases</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#native-keyboards">Native keyboards</a> ·
  <a href="#development">Development</a> ·
  <a href="COPYING">GPL-2.0-or-later</a>
</p>

Mac50g runs HP 50g and HP 48GX ROMs in a native AppKit interface on **macOS 13 or later**.
Each model keeps its original key layout, and HP’s firmware displays the menus and runs your RPL programs.
Mac50g saves each calculator as a document. Reopening it restores your stack just as you left it,
even on another Mac.

![Mac50g workspace with the HP 82240B printer on the left, the HP 50g in the center, and the AI assistant on the right](website/src/media/workspace-en.jpg)

*The HP 50g plots `SIN(3*X)*COS(X/2)` in radians. The paper roll shows the equation and its graph.*

## Quick start

1. Choose **File → New Calculator…** (⌘N) and select your own HP 50g or HP 48GX emulator ROM.
   If you already have a `.mac50g` document, press **⌘O** to open it. Mac50g restores its model,
   display and keyboard in the same window.
2. Once the calculator is ready, check the top line of the LCD. The HP 50g examples below
   use **ALG** mode and **RAD** angle units.
3. Press the keys in order. To enter π, press the blue left Shift key, then **SPC**.

| Calculation | Keys on the calculator | Result |
| --- | --- | ---: |
| 2¹⁰ | `2` → `Yˣ` → `1` → `0` → `ENTER` | 1024 |
| sin(π/2) | `SIN` → `Left Shift` → `SPC` → `÷` → `2` → `ENTER` | 1 |

### Saving and recovery

Press **⌘S** to save a standalone `.mac50g` document. It contains the initial ROM, calculator memory
and running state. You can open it on another Mac with Mac50g installed. **Sharing a document also
shares its firmware and calculator data.** Printer rolls and external cards stay separate. The app ships
without firmware.

- **Save As…** (⇧⌘S) creates an independent copy. You can create multiple calculators from one ROM.
- Mac50g normally reopens your last document. Use **File → Open Recent** to switch calculators.
- Closing or switching prompts you to save an untitled calculator. Named documents save automatically
  by default. Change this in **Settings → General**. A cancelled or failed save keeps the calculator open.
- Upgrading from an earlier version? Create a calculator with the original ROM and choose to import
  the matching session. Press **⌘S** to keep it. The old save stays intact.
- After a crash, Mac50g can reopen a periodic recovery snapshot as an untitled copy.

### Build from source

For the interface shown above, build the current branch with a Swift 6 toolchain,
Node.js 20 or later, pnpm, and Python 3 for bundle verification. Quit Mac50g first so it can save your work.
The script stops before rebuilding if Mac50g is running.

```sh
git clone https://github.com/xiaoqiang179/Mac50g.git
cd Mac50g
pnpm --dir tools install
./script/build_and_run.sh
```

The script builds the tools and launches `dist/Mac50g.app`. Pass `50g` or `48gx` to start
with a local development ROM.

## Workspace

**Language**  Press **⌘,** and open **General → Language**. Choose **Follow System**,
**简体中文**, or **English**. The interface updates immediately and remembers your choice.
The assistant uses this language for new replies unless you request another one.
HP key legends, the calculator display, and paper contents stay unchanged.

Click the **printer icon** or **AI** next to the window controls to toggle the printer on the left
or the assistant on the right. Each button lights up when its panel is open. You can also use
the **View** menu or the shortcuts below.

Both panels can be open together in the calculator window. Drag a divider to resize a panel.
Mac50g remembers the layout. When only one panel fits, opening one hides the other.

| Tool | Shortcut | What you can do |
| --- | --- | --- |
| HP 82240B printer | ⌘⇧P | Read the paper roll or text, feed paper, and print or export output. |
| AI assistant | ⌘⇧A | Ask the assistant to operate the calculator and check the LCD and RPL stack. |
| Saturn registers | ⌘⇧R | Watch registers, flags, the return stack, and beeper activity while the CPU runs. |
| Keyboard preferences | ⌘, | Choose **Keyboard → Custom** to assign shortcuts to any of the 51 keys. |

**Printer.** Import a saved stream with **File → Open Printer Data…**. Export PNG,
PDF, or raw data before clearing the roll. Confirming a tear at the cutter also
deletes the underlying data. Turn off auto-scroll to inspect earlier lines.
The macOS Reduce Motion setting disables feed and tear animations.

**Optional AI assistant.** Choose DeepSeek, OpenAI, or Claude in the assistant
settings, then enter an API key and select a model. Try asking it to plot a sine
curve. Models with image input can also receive LCD screenshots. Hiding the panel
keeps the session and draft. Use **View → Stop AI Task** to cancel a task.
The assistant and manual search require Node.js 20 or later.
[Assistant guide](tools/ai-assistant/README.md)

**MCP integration.** Connect an external client to the running app through
[`mac50g-mcp`](tools/packages/mac50g-mcp/README.md) to send keys, read the LCD
and stack, or inspect printer output.

**SD card.** Choose **File → New SD Card Folder…** or **Insert SD Card Folder…**
to mount a Mac folder as Port 3. Use **Eject SD Card** to disconnect it.

## Native keyboards

The HP 50g keyboard uses scalable SVG legends, Latin Modern Math for formulas, and
Fira Sans for numbers and labels. See the [keyboard shortcut guide](docs/emulator/KEYBOARD_SHORTCUTS.md).
The HP 48GX has its own 49-key layout with a double-width ENTER and a 131×64 display.

Tested ROMs include HP 50g emulator version 2.15 and HP 48GX revision R. For the shared 2.10 image,
confirm the 50g model when creating the calculator. The [document](docs/emulator/MODEL_EXPANSION_PLAN.md#计算器存档)
records that choice.

## Development

Run `swift test` for the native targets and `pnpm --dir tools test` for the tools.
See the [documentation index](docs/README.md),
[migration audit](docs/emulator/EMU48_MIGRATION_AUDIT.md), and
[development log](docs/DEVELOPMENT_LOG.md) for implementation details.
The engineering notes are in Chinese.

<details>
<summary>Replay calculator keys and capture the LCD and printer</summary>

The CLI feeds the same worker queue as the AppKit keyboard. This example saves
the display and printer output from a debug session. The ROM may display a
first-run prompt, so check the captured LCD before interpreting the result.

```sh
dist/Mac50g.app/Contents/MacOS/Mac50g --rom /path/to/rom.bin \
  --debug-wait-ms 1500 \
  --debug-key on --debug-key one --debug-key enter \
  --debug-settle-ms 500 --debug-timeout-ms 15000 \
  --debug-dump-lcd /tmp/mac50g-lcd.txt \
  --debug-dump-lcd /tmp/mac50g-lcd.pbm \
  --debug-dump-printer /tmp/mac50g-printer.bin \
  --debug-dump-printer /tmp/mac50g-printer.png \
  --debug-exit
```

- Repeat `--debug-key` with [HP50gKey](Sources/Mac50gHost/HP50gKey.swift) names.
  Both `leftShift` and `left-shift` work. Each press lasts at least 60 ms and is
  released separately, even for repeated keys.
- Wait, settle, and timeout values accept 0–60000 ms. The worker waits for a new
  frame after settling. All LCD captures use that same snapshot without pausing
  the CPU. A `.pbm` stores pixels, while a `.txt` also records display state,
  contrast, indicators, and the frame sequence.
- Printer exports support raw `.bin` or `.raw`, grayscale `.png`, and paginated
  `.pdf`. Use `--debug-clear-printer` to clear the roll before sending keys.
- Debug sessions disable audio and normally leave saved state alone.
  `--debug-use-state` restores and saves a legacy session keyed by ROM.
  **`--debug-reset-memory` deletes the legacy snapshot for this ROM** and reloads
  it with cleared memory. The app asks for confirmation under
  **File → Reset Calculator Memory…**.

</details>

<details>
<summary>Inspect the CPU, contribute, or package a release</summary>

**Window → Saturn Registers** samples 22 values and the eight-entry return stack
at 20 Hz. Changes appear in orange. The green beeper indicator stays on for at
least 120 ms so short tones remain visible.

Follow the [project conventions](docs/PROJECT_CONVENTIONS.md). Keep each change
independently testable and include its tests and development log entry in one
commit. Use a short Chinese commit subject, for example
`fix(keyboard): 校正键帽明暗分区`. In an indexed checkout, start with
`codegraph explore` or `codegraph node` and run `codegraph sync .` after source edits.

From a clean working tree, run `./script/package_dmg.sh <version>` to build a DMG
and matching source archive. See the [release guide](docs/release/RELEASING.md) for
signing and notarization.

</details>

## License

Open **Mac50g → About Mac50g → Open Source Licenses** to read the notices, GPL,
font licenses, and AI dependencies offline. Use ⌘F to find a component. Release
builds also list the matching source commit, archive name, and checksum.
**Source Code** opens the repository.

Mac50g uses the Emu48+ execution model and is distributed under
[GPL-2.0-or-later](COPYING). See the [third-party notices](NOTICE.md) for code,
fonts, and skin credits. Local reference files under `emu48/` stay outside Git
and the release packages.
