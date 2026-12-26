---
name: hp50g-ch29-beep-melody
description: "Using BEEP on the HP 50g, specifying frequency and duration, sounding a single tone and running a sequence in RPL."
whenToUse: "When a user wants the calculator to beep or wants to write or play a sequence of tones."
---

# Playing tones with BEEP in an RPL program

The HP 50g command `BEEP` takes two numbers from the stack. **Level 2 holds the frequency in Hz (an integer from 1 to 15000)** and **level 1 holds the duration in seconds**. The calculator skips out-of-range frequencies and caps the duration at 1200 seconds. Include a decimal point for fractional seconds, as in `.5`. Setting system flag −56 (Error Beep) or clearing `_Beep` in CALCULATOR MODES suppresses sound. The default is on.

## Single tone tested in RPN mode

1. Check that the main RPN screen is visible. The header should have no ALG indicator and the bottom row should show EDIT/VIEW/STACK/RCL/PURGE/CLEAR.
2. Press `four four zero enter zero decimal five enter` to put 440 and 0.5 on the stack. Check that level 2 shows 440 for the frequency and level 1 shows .5 for the duration.
3. Enter `BEEP` in ALPHA mode. The tested sequence is `alpha soft2 alpha soft5 alpha soft5 alpha symbolic` (A=soft1, B=soft2, E=soft5, P=symbolic). Verify that the command line reads `BEEP`, then press `enter`.
4. The command consumes both arguments and returns to the main screen without an error. A stack that started empty should now be empty again. If an error appears, read the display before using `on` to return to the main screen and trying again.

To play individual notes, push `frequency` and `duration` for each one, type `BEEP` and press Enter. An RPL program plays a sequence more quickly and reliably.

## Playing a sequence in RPL

1. On the main RPN screen, press `rightShift`+`add`. Send `hold_key{rightShift,true}`, press `add`, then send `hold_key{rightShift,false}`. The calculator inserts the program delimiters `« »` with the cursor between them.
2. Enter the notes in the form `« frequency duration BEEP frequency duration BEEP ... »`. Separate the numbers with `space` and use the ALPHA sequence above for BEEP. Read the display after each step.
3. Press `enter` to put the program object (`« ... »`) on level 1. Use `read_display_text` to check that the display shows the complete `« ... BEEP ... »` program.
4. Press `evaluate` (EVAL). For each note the program supplies the frequency and duration to BEEP. When it finishes, the program object disappears. The underlying stack should be unchanged and there should be no error.
5. This example plays three ascending notes, A4, B4 and C5, for 0.5 seconds each.
   `« 440 .5 BEEP 494 .5 BEEP 523 .5 BEEP »`
   To extend the sequence, append another `frequency duration BEEP` group for each note.

## Timing and troubleshooting

- Write down the notes before converting them to frequencies. For MIDI note number n, use f = 440 × 2^((n−69)/12). A4 is note 69 at 440 Hz. You can use the calculator for the conversion. Check each frequency before using it in BEEP.
- The ROM waits for the duration of each BEEP. Avoid sending a stream of keys during a long tone. Let the program run the notes in order.
- If the program stays on the stack after `enter`, check that it is on level 1 and press `evaluate` (EVAL). Pressing `enter` again will not run it.
- If there is no error but you hear nothing, check the macOS volume, Mac50g Audio settings (Beeper Audio defaults to on with volume 0.25) and the `_Beep` checkbox at the bottom of the `mode` form (`soft3` @CHK).
- The LCD alone cannot establish whether anyone heard the sound. Consumed arguments, removal of the program object and the absence of an error are evidence of execution. Report that the audible output still needs confirmation.
