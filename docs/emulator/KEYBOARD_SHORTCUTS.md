# Keyboard shortcuts

## On-screen QWERTY keyboard

On the HP 50g, use the keyboard button beside the printer or choose **View → Show QWERTY Keyboard**.
The extension docks between the calculator and the assistant. The table shows RPL object syntax.
Click a letter to enter it, or click ⇧ for one lowercase letter. The upper → enters the arrow symbol.
The lower arrows move the cursor. The silver keys use the calculator's native delimiter functions.

Clicks use the active ROM's ALPHA and Shift indicators. Opening the extension leaves physical keyboard
bindings unchanged. During assistant control, take over the calculator before typing.

## Physical keyboard shortcuts

With an HP 50g open, choose **Mac50g → Settings… (⌘,) → Keyboard**.
The 48GX uses a fixed layout. You can still press **⌘,** to open **General** and **Audio**.
The **Keyboard** tab becomes available again when you switch back to the 50g.

## Assign a shortcut

1. Set **Keyboard Mode** to **Custom**, read the description, and confirm the change.
2. Search for an HP key by name, such as `ALPHA`, `Left Shift`, `ENTER`, or a digit.
3. Select the target key, click **Add…**, and press the physical key or combination you want to use.
4. Review the recorded shortcut and click **Save**. If it already belongs to another key, Mac50g shows
   that key and changes the assignment only if you choose **Replace**.
5. Return to the calculator input area. The change takes effect immediately and survives a normal quit.

You can assign several shortcuts to one HP key. Select a binding from the pop-up menu below the row,
then choose **Edit…** or **Remove**. Removing a shortcut leaves that combination unassigned.
To restore the defaults for one HP key, choose **Restore Key Defaults**. To reset every key, choose
**Restore All Defaults…**. Mac50g asks for confirmation if a change would affect another key.

The recorder captures Esc, Tab, Return, and Delete as candidate keys. Use the **Save** and **Cancel**
buttons. Closing Settings, moving focus away, or canceling discards the candidate. Click **Record Again**
to return focus to the recorder.

## Keyboard modes

| Mode | Behavior |
| --- | --- |
| Follow Current Interface (default) | Uses the native keyboard’s fixed mapping and keeps your saved custom configuration. |
| Custom | Uses your own bindings. You can still click the on-screen keys. |

Shortcuts apply only in the input area of the active calculator window. They leave the Settings search
field, file panels, and other applications alone. Each shortcut maps to one HP key, including ON, ALPHA,
and either Shift key. A binding cannot run a macro or a sequence of keys.

## Key positions and limitations

- Mac50g stores the physical `keyCode` and matches Shift, Control, Option, and Command exactly.
  Left and right modifiers count as the same modifier. You can assign the numeric keypad and the main
  keyboard separately.
- Switching input sources refreshes the displayed names while preserving the physical positions.
  A modifier alone cannot serve as a shortcut.
- Mac50g blocks menu shortcuts and known system reservations when you record and save a binding.
  It cannot enumerate every user-defined system shortcut. macOS can intercept Fn, media keys, and some
  function keys, so a shortcut that records successfully may still be unavailable in some setups.
- If the saved configuration is corrupt or uses a newer schema, Mac50g keeps the original data, switches
  to Follow Current Interface, and displays a warning in Settings. Only an explicit save overwrites it.
- Bindings live in app preferences, separate from the ROM, KML, and machine state.

<a id="开发验证入口"></a>

## Developer verification

`--debug-host-keyboard <path-to-JSON>` injects normalized key-down, key-up, and modifier changes
through the same `ShortcutInputRouter → EmulatorSession worker` path used by the app.
It bypasses window focus, so AppKit tests remain necessary. An optional `configuration` overrides
preferences for one run without saving them. If you omit it, the saved mode must be Custom.

This example temporarily maps F7 to the digit 1 and leaves time for the key press and subsequent processing.

```json
{
  "configuration": {
    "schemaVersion": 1,
    "modelID": "hp50g",
    "mode": "custom",
    "defaultRevision": 1,
    "bindings": [
      {"id": "qa-one", "stroke": {"keyCode": 98, "modifiers": 0}, "target": "one"}
    ]
  },
  "events": [
    {"kind": "down", "keyCode": 98},
    {"kind": "wait", "milliseconds": 80},
    {"kind": "up", "keyCode": 98},
    {"kind": "wait", "milliseconds": 160}
  ]
}
```

The modifier bits are Shift=1, Control=2, Option=4, and Command=8. The script also accepts `modifiers`
and `cancel` events. Limits are 1 MB, 1,000 events, and 60 seconds of total wait time.
The usual debug timeout also applies. Run the app bundle’s executable with
`--debug-dump-lcd /tmp/result.pbm --debug-exit`.
Debug sessions skip machine snapshots by default. To restore real state, copy a test snapshot into
a temporary user directory before using `--debug-use-state`. Never use a live snapshot as a resettable fixture.

First-release checks covered calculations with the native and Calypso KML keyboards, recording, editing,
and restoring bindings after relaunch. In Custom mode, physical keys bypass KML Scancode handlers.
Mouse scripts still run. Automated tests cover modifiers on both sides and concurrent cancellation.
Coverage of physical ANSI, ISO, and JIS layouts, input methods, system shortcuts, and third-party
skin scripts remains incomplete.
