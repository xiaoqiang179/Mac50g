<h1 align="center">Mac50g</h1>
<p align="center"><strong>HP 50g graphing calculator emulator for macOS</strong></p>
<p align="center">
  English · <a href="README_ZH.md">简体中文</a>
</p>
<p align="center">
  <a href="https://github.com/xiaoqiang179/Mac50g/releases">Releases</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#keyboard-and-skins">Keyboard and skins</a> ·
  <a href="#development">Development</a> ·
  <a href="COPYING">GPL-2.0-or-later</a>
</p>

Mac50g runs the HP 50g ROM in a native AppKit interface on **macOS 13 or later**.
Work in algebraic or RPN mode, plot functions, and inspect printed output alongside
the calculator. You can use the calculator offline without an AI account.

![Mac50g with a sine plot on the HP 82240B paper roll, the HP 50g calculator, and the AI assistant](docs/images/mac50g-ai-assistant.jpg)

*Workspace before the language selector and compact printer controls were added. The printer shows a sample paper roll. The LCD shows two calculations performed by the HP 50g ROM.*

## Quick start

1. Open Mac50g and choose **File → Open ROM…** (⌘O). Supply your own HP 50g ROM.
   The project does not distribute calculator firmware.
2. Once the calculator is ready, check the top line of the LCD. The examples below
   use **ALG** mode and **RAD** angle units.
3. Press the keys in order. To enter π, press the blue left Shift key, then **SPC**.

| Calculation | Keys on the calculator | Result |
| --- | --- | ---: |
| 2¹⁰ | `2` → `Yˣ` → `1` → `0` → `ENTER` | 1024 |
| sin(π/2) | `SIN` → `Left Shift` → `SPC` → `÷` → `2` → `ENTER` | 1 |

### Build from source

For the interface shown above, build the current branch with a Swift 6 toolchain,
Node.js 20 or later, and pnpm. Save your work first. The launch script closes any
running Mac50g process.

```sh
git clone https://github.com/xiaoqiang179/Mac50g.git
cd Mac50g
pnpm --dir tools install
./script/build_and_run.sh
```

The script builds the tools and launches `dist/Mac50g.app`.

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

## Keyboard and skins

The default face uses scalable SVG legends, Latin Modern Math for formulas, and
Fira Sans for numbers and labels. Custom shortcuts work across both interfaces.
[Keyboard shortcut guide](docs/KEYBOARD_SHORTCUTS.md)

| Native AppKit keyboard | Calypso 2K by Carl Reinke |
| :---: | :---: |
| <img src="docs/images/default_skin.jpg" width="380" alt="Native HP 50g keyboard with silver function keys and typeset math symbols"> | <img src="docs/images/calypso2k-de-50g-skin.jpg" width="380" alt="Calypso 2K KML skin showing the same two calculations"> |

Open **File → Open Emu48 KML Skin…** (⌘⇧O) and select the main `.kml` file.
Keep its ROM, bitmaps, patches, and `.kmi` includes in their original relative
locations. From the repository root, you can also run
`dist/Mac50g.app/Contents/MacOS/Mac50g --kml /path/to/skin.kml`.

The KML parser supports Windows-1252 text, case-sensitive tokens, locale and
include directives, button scripts, scancodes, LCD indicators, transparency, and scaling.
The emulator currently runs **HP 50g (Q)** firmware. It can parse KML files for
other models, but cannot run them yet. Broader HP 48/49/50 support and Emu48+
compatibility are [project goals](docs/PROJECT_PLAN.md).

## Development

Run `swift test` for the native targets and `pnpm --dir tools test` for the tools.
See the [migration audit](docs/EMU48_MIGRATION_AUDIT.md),
[printer design](docs/HP82240B_INTEGRATION_PLAN.md), and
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
  `--debug-use-state` restores and saves the regular session.
  **`--debug-reset-memory` deletes the saved snapshot for this ROM** and reloads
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
and matching source archive. See the [release guide](docs/RELEASING.md) for
signing and notarization.

</details>

## License

Mac50g uses the Emu48+ execution model and is distributed under
[GPL-2.0-or-later](COPYING). See the [third-party notices](NOTICE.md) for code,
fonts, and skin credits. Local reference files under `emu48/` stay outside Git
and the release packages.
