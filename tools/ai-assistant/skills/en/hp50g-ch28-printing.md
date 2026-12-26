# Printing (HP 82240B)

In Mac50g, the HP 50g sends output through the HP 82240B printer. The AI assistant can inspect the current paper roll with `read_printer`.
The `text` field contains the text lines, `lineCount` counts all lines and `graphicsLineCount` counts graphics lines.
The `bytes` field counts raw protocol bytes. **Screen prints usually consist of graphics lines, so an empty `text` field is normal. Check for an increase in
`graphicsLineCount` or `bytes`.** The `read_printer` tool returns the entire paper history. To isolate the latest printout,
compare `bytes`/`lineCount` before and after printing, then inspect any text lines added at the end.

## Printing the current screen (Print display)

1. From the main screen, press `apps` to open the APPS menu as a CHOOSE list.
2. Press `two` to select `2.I/O functions…`, then press `enter`.
3. Press `three` to select `3.Print display`, then press `enter`.
4. Wait 1–2 seconds and call `read_printer`. If `graphicsLineCount > 0` and `bytes` has increased, the printer has produced output.
   An empty string in `text` is normal for graphics lines from a screen print.

If flag 117 is set to soft MENU, APPS and I/O appear as soft keys at the bottom of the screen.
Read the screen to confirm the menu labels before pressing the corresponding soft keys.

## Printing the entire stack (RPN, PRST)

1. Confirm that you are on the RPN stack screen. The header should have no ALG indicator and the bottom row should show EDIT/VIEW/STACK/RCL/PURGE/CLEAR.
2. Use ALPHA to enter `PRST`. The tested key sequence
   `alpha`, `symbolic`, `alpha`, `squareRoot`, `alpha`, `sine`, `alpha`, `cosine`
   produces the command line `PRST` (P=symbolic, R=squareRoot, S=sine, T=cosine).
   Read the screen after each keypress. If the letter case is wrong, press `alpha` to adjust it.
3. Press `enter` to execute the command. Wait 1–2 seconds and call `read_printer`. The `text` field lists
   all objects from the highest stack level to the lowest (for example, `2: 12` and `1: 34`). An empty stack prints `Empty Stack`.
4. If `bytes` has not increased, first use `read_display_text` to verify that the command line reads `PRST` and check for errors.
   If the command fails in ALG mode, switch to RPN with `mode` → `soft2` → select RPN → `soft6` → `soft6`.

## Other commands and forms

- `PRLCD` prints the current screen, just like Print display in the I/O menu.
- `PR1` prints only the object at stack level 1.
- `PRVAR` prints variables and requires a variable name or list of names.
- Selecting `4.Print…` in the I/O menu opens the **PRINT** form (Port, Object, Dbl-Space, Delay, Linefeed).
  Enter the object to print in the Object field. If unsure about its format, use `Print display` or `PRST` first.

## Worked example — Print the screen and verify the output

1. Call `read_printer` and record `bytes` before printing.
2. Use `press_keys` to send `apps` → `two` → `enter` → `three` → `enter`. Read the screen at the menu prompts.
3. Wait 1–2 seconds and call `read_printer`. Confirm that `bytes` has increased and `graphicsLineCount > 0`.
4. Report the actual values of `bytes`, `lineCount` and `graphicsLineCount`.
   Sending the command alone does not establish that the printer produced output.
