# Mac50g debug CLI

## Replay HP 50g keys and capture device output

Run the [built app](../../README.md#build-from-source) from the repository root.
Set `HP50G_ROM` to the path of a local emulator ROM. This command sends ON in an isolated debug
session, saves the LCD and raw printer stream, and exits.

```sh
out="$(mktemp -d)"
dist/Mac50g.app/Contents/MacOS/Mac50g --rom "${HP50G_ROM:?}" \
  --debug-wait-ms 1500 --debug-key on \
  --debug-settle-ms 500 --debug-timeout-ms 15000 \
  --debug-dump-lcd "$out/lcd.txt" --debug-dump-lcd "$out/lcd.pbm" \
  --debug-dump-printer "$out/printer.bin" --debug-exit
```

| Option | Behavior |
| --- | --- |
| `--debug-key` | Repeat to enqueue keys in argument order through the same input queue as the AppKit keyboard. Each key stays down for 60 ms before release. See [HP50gKey](../../Sources/Mac50gHost/HP50gKey.swift) for names. Both `leftShift` and `left-shift` work. |
| `--debug-host-keyboard` | Replay a [physical keyboard event script](KEYBOARD_SHORTCUTS.md#developer-verification) to check shortcut mappings. |
| `--debug-wait-ms`, `--debug-settle-ms`, `--debug-timeout-ms` | Set the startup delay, settling time after input, and overall timeout. Each accepts 0–60000 ms. |
| `--debug-dump-lcd` | Wait for a fresh frame after settling, with the CPU still running. A `.pbm` captures the pixel matrix. A `.txt` also records dimensions, display power, contrast, annunciators, and frame number. |
| `--debug-dump-sandbox-lcd` | Save the private HP 50g helper’s LCD as `.txt` or `.pbm`, or request a `.json` observation of that frame. Repeat for multiple files. By default the helper cold-boots ROM 2.15 with read-only access. Only the foreground receives `--debug-key` input. |
| `--debug-copy-to-sandbox` | With `--debug-dump-sandbox-lcd`, copy the idle foreground machine after input and settling. The copy starts paused with a blank paper roll. |
| `--debug-sandbox-checkpoint-key <key>` | Requires `--debug-copy-to-sandbox`. Enable writes in the helper, save a checkpoint, tap one key there and restore the checkpoint before dumping the LCD. |
| `--debug-dump-printer` | Save the raw stream (`.bin` or `.raw`), a grayscale PNG, or a paginated PDF. Repeat the option for multiple paths. |
| `--debug-clear-printer` | Clear the current debug session’s paper roll before sending keys. |

On first boot, firmware may stop at a prompt. Inspect the exported LCD frame to verify the screen.
A key completion log only confirms that the emulator processed the input.

### Check both HP 50g displays

With the unmodified 2.15 image, run the [sandbox](../AI_AGENT_ARCHITECTURE.md#dual-instance-sandbox)
and the foreground calculator from cold boot. Give each dump a separate path.

```sh
out="$(mktemp -d)"
dist/Mac50g.app/Contents/MacOS/Mac50g --rom "${HP50G_ROM:?}" \
  --debug-wait-ms 3600 --debug-key soft6 --debug-settle-ms 3500 \
  --debug-dump-lcd "$out/front.txt" --debug-dump-sandbox-lcd "$out/back.txt" \
  --debug-dump-sandbox-lcd "$out/back.json" --debug-exit
```

The foreground should show `Memory Clear` with F6 labeled `OK`. The helper
should still show `Try To Recover Memory?` with F1 labeled `YES` and F6 labeled
`NO`. The app waits for two matching idle frames on the helper. The background
sequence number counts observations on its private connection. The app writes
all three files and closes the helper on exit.

Compare the pixels with `display.text`, `display.kind` and the six
`display.softKeys` in the JSON. This prompt has four blank slots between
YES and NO. A blank has an empty label. An unreadable slot or an absent
menu has no label. Focus is optional. The low three modifier bits indicate
left Shift, right Shift and Alpha. The 51 entries in `physicalKeys` describe
printed legends. Their one-based `liveLCDSlot` values refer to the current
six labels. Inspect the bitmap for plots and complex typeset expressions.
The JSON contains visible content and key legends only. Treat it as private.
Foreground dumps still accept only `.txt` and `.pbm`.

### Check a copy and restore a checkpoint

Use the same foreground input to reach `Memory Clear`. The app copies that
screen and machine state once. The second F6 press goes to the helper only.

```sh
out="$(mktemp -d)"
dist/Mac50g.app/Contents/MacOS/Mac50g --rom "${HP50G_ROM:?}" \
  --debug-wait-ms 3600 --debug-key soft6 --debug-settle-ms 3500 \
  --debug-copy-to-sandbox --debug-sandbox-checkpoint-key soft6 \
  --debug-dump-lcd "$out/front.txt" --debug-dump-sandbox-lcd "$out/restored.txt" --debug-exit
diff -u -I '^publication-sequence=' "$out/front.txt" "$out/restored.txt"
```

After the key is released and two idle frames match, the helper restores
the checkpoint. Both dumps should show `Memory Clear` and F6 `OK`. The
comparison ignores the independent frame counters. Omit the checkpoint key
to inspect a read-only copy, including a powered-off display.

Copying requires an isolated AppKit debug session with no active control
service or mounted card. The app rejects `--debug-use-state` and
`--debug-reset-memory` with `--debug-copy-to-sandbox` before opening the ROM.

For concurrent input, printing and failure cases, set `HP50G_ROM` and run
`swift test --no-parallel --filter Sandbox`. Set `MAC50G_SANDBOX_DUMPS` to an absolute
temporary directory to keep the LCD images and their status records.
Run the [manual lookup check](../../tools/evals/README.md#sandbox-manual-and-lcd-checks)
to compare these observations across three searches in one exploration.

### Exercise sandbox keys and UserRPL

Run the [S4 checks](../AI_AGENT_ARCHITECTURE.md#sandbox-implementation-plan)
with a local HP 50g ROM 2.15. Each integration test uses its own foreground
session and private helper. The tests choose the keys without a model or
an open calculator document.

```sh
out="$(mktemp -d)"
HP50G_ROM="${HP50G_ROM:?}" MAC50G_SANDBOX_DUMPS="$out" \
  swift test --no-parallel --filter 'Sandbox(Gesture|Batch|Budget|UserRPL)Tests'
```

Check `s4-pi.png`, `s4-half.png` and `s4-sin.png` for the exact calculation.
Compare `s4-editor.png` with `s4-changed.png` for the F1 label change.
Follow `s4-underflow.png`, `s4-original-restored.png`, `s4-corrected.png`
and `s4-five.png` for runtime recovery. The syntax case saves the original
draft and the corrected program in separate frames. Compare
`s4-copy-recalled-front.png` with `s4-copy-recalled.png` for independent
variables. Tests also check the underlying matrix events, stack objects
and printer bytes. A frozen frame after a budget stop is diagnostic only.

### Effects on saved state

By default, a debug session mutes audio and skips normal document restoration and saving.
`--debug-use-state` reads and writes the legacy snapshot that matches the ROM.
**`--debug-reset-memory` deletes that ROM’s legacy snapshot and clears calculator memory.**
Use an isolated test copy to verify a reset.

## Standalone HP 48GX debugging

`--debug-model 48gx` runs the core directly with a packed ROM, a fixed clock, and simulated cycles.
It opens no AppKit window. This mode supports keys and LCD dumps. Printer, physical keyboard script,
and saved-state options are unavailable. See the [48GX verification notes](MODEL_EXPANSION_PLAN.md#verified-paths)
for examples and the key matrix format.
