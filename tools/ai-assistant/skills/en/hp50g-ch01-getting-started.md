---
name: hp50g-ch01-getting-started
description: "Power, the home screen and its layout, the TOOL menu, soft keys and menu pages, time and date settings (CHOOSE and dialog boxes), and basic navigation."
whenToUse: "Starting a calculator session, turning on or waking the calculator, checking that the home screen is visible, or adjusting basic settings such as the time and date"
---
# Getting started

This chapter covers the first session with the calculator. It explains how to turn it on and off, read the screen, use soft keys and menu pages, work with SOFT menus and CHOOSE boxes, switch to RPN, and set the time and date. It also covers operating mode, number format, angle measure and coordinates. These basics let the agent power on safely, confirm that it has reached the home screen and select the appropriate mode for the calculations in later chapters.

## Power and the home screen

- To turn the calculator on, press `on` at the bottom left of the keyboard. To turn it off, press `rightShift` and then `on`. OFF appears above the upper right of the `on` key.
- To adjust contrast, hold `on` and press `add` (+) to darken the display or `subtract` (-) to lighten it. Release `on` to apply the change.
- The two status lines at the top of the home screen show the current settings, such as `R D XYZ HEX R='X'` (see below and Chapter 2 for the symbols), and the current directory, initially `{HOME}`.
- The six labels at the bottom correspond to soft keys F1–F6, or `soft1`–`soft6`. The labels change with the menu. Their positions always correspond to `soft1`–`soft6` in order.
- Before starting a new calculation, press `on` once to return to the home screen. If `get_status().shutdown=true`, the calculator is off. Press `on` to turn it on and use `read_display_text` to confirm the home screen before proceeding.

## Menus, soft keys and menu pages

A SOFT menu assigns the six labels at the bottom of the screen to `soft1`–`soft6`. Pressing a soft key activates the function on its label. Menus with more than six items group them into pages of six.

- The first page shows items 1–6. Press `next` (L, NeXT menu) to advance. Press `next` again to return to the first or previous page.
- TOOL is the default menu at power-on. Its first page contains EDIT, VIEW, RCL (ReCaLl), STO, PURGE and CLEAR. The second includes CASCMD (CAS commands) and HELP. Use `next` to change pages. The key that opens TOOL also restores it directly. It usually bears a menu or toolbox icon. Check the display or key map for its location.
- Use `up`/`down` to move the highlight in a CHOOSE box or move between sections of a form. Use `left`/`right` to move the cursor or selection within a form.

## SOFT menus and CHOOSE boxes

- A SOFT menu assigns functions directly to `soft1`–`soft6`.
- A CHOOSE box lists numbered functions. Highlight one with `up`/`down` or press its number, then press `@OK` (soft key F, `soft6`) to run it. For item 6 in a list numbered 1–6, press `6` and then `soft6`.
- System flag 117 selects SOFT menus or CHOOSE boxes. CHOOSE is the default. To switch, press `mode` (H, CALCULATOR MODES) → select `@FLAGS` in the soft-key area → move to line 117 with `up`/`down` → toggle it with `@CHK` (soft key C, `soft3`) → press `@OK` (`soft6`) to return, then `soft6` again for the home screen.
- The same shifted function can appear in either form. With TOOL active, press `rightShift` and then `three` (‚ã in the manual, the shifted function of 3). CHOOSE displays a numbered list. SOFT displays six soft-key labels. Both access the same functions. Check the display to see which form is active.

## Setting the time and date

- Press `rightShift` and then `nine` to open the TIME choose box, the shifted function of 9.
- In TIME, highlight “Set time, date...” with `down` and press `@OK` (`soft6`) to open the SET TIME AND DATE input form.
- Enter hours, minutes and seconds in turn using `zero`–`nine`. Press `@OK` (`soft6`) to confirm each field and advance.
- In the time format field, use the toggle key or `@CHOOS` (soft key B, `soft2`) to choose AM, PM or 24-hr. Highlight the option with `up`/`down` and confirm with `@OK` (`soft6`).
- Highlight the date format field with `down`. Press `@CHOOS` (`soft2`) for options such as M/D/Y, select with `up`/`down` and confirm with `@OK` (`soft6`).
- Check the calculator after power-on to see whether the time and date are already set and which defaults the fields show. When the low-battery icon appears, replace the four AAA/LR03 main cells promptly. Leave the CR2032 backup cell in place while doing so to avoid data loss.

## Choosing common modes (CALCULATOR MODES)

Press `mode` (H) to open CALCULATOR MODES. When finished, press `@OK` (`soft6`) to return to the home screen.

- **Operating mode** The Operating Mode field starts highlighted. Press `@CHOOS` (`soft2`) → use `up`/`down` to select Algebraic (ALG, the default) or RPN → press `@OK` (`soft6`). RPN uses a stack. Enter the operands first, then the operator.
- **Number format** Press `down` once for Number format. Use `@CHOOS` (`soft2`) to select Std (the default, 12 significant digits), Fix (fixed point), Sci (scientific) or Eng (engineering). The digit after Fix/Sci/Eng specifies decimal places or significant digits. Highlight it with `right` and change it with `@CHOOS` (`soft2`). Fix rounds the displayed value.
- **Decimal comma** Press `down` once and `right` to highlight `__FM`. Use `@CHK` (`soft3`) to switch between a decimal point and a comma.
- **Angle measure** Press `down` twice for Angle Measure. Choose Degrees, Radians (the default) or Grades.
- **Coordinate system** Press `down` three times for Coordinate System. Choose Cartesian/Rectangular, Cylindrical/Polar or Spherical.
- **Beep, key click and Last Stack** Move to the relevant option with `down`. Use `@CHK` (`soft3`) to select or clear `_Beep` (error tone), `_Key Click` (sound on each keystroke) or `_Last Stack` (keep the previous stack for UNDO/ANS).

## Worked example (selecting ALG or RPN mode)

To switch from RPN to ALG or back to RPN, follow these steps.

1. At the home screen, press `mode` to open the `CALCULATOR MODES` form.
2. The `Operating Mode` field starts highlighted and shows `Algebraic` (ALG) or `RPN`.
3. Press `soft2` (@CHOOS) to open the choices. Use `up`/`down` to select `Algebraic` or `RPN` and confirm with `soft6` (@OK).
4. Press `soft6` (@OK) again to close the form and return to the home screen.
5. Check the display. ALG shows `ALG` at the top right and an input line. RPN shows stack levels 1:–7: and EDIT/VIEW/STACK/RCL/PURGE/CLEAR at the bottom. Confirm the actual state with `read_display_text`/`read_stack`.

## Display options and CAS settings

- From CALCULATOR MODES, press `@DISP` for DISPLAY MODES. Navigate with the arrows, toggle options with `@CHK` (`soft3`), choose a font with `@CHOOS` (`soft2`) and press `@OK` (`soft6`) twice to return. Options include the font (system 8/7/6 or Browse), `_Small`, `_Full page`, `_Indent` and `_Textbook` for the stack, EQW and line editor, the number of header lines (Header, default 2) and the clock (`_Clock`/`_Analog`).
- The CAS (Computer Algebra System) handles symbolic calculations. Its separate settings cover the default independent variable, numeric/symbolic and approximate/exact modes, step-by-step operation, strict mode and more. See the appendix. Check the default variable and related settings before symbolic calculations.

## Hands-on example (123 ÷ 32 in RPN)

First check that RPN is active. The default is ALG. To switch, press `mode` and, with Operating Mode highlighted, press `@CHOOS` (`soft2`). Select RPN with `down`, confirm with `@OK` (`soft6`) and press `@OK` (`soft6`) again to return to the home screen.

Press `one` `two` `three` `enter` `three` `two` `divide`.

- Enter 123 at level 1. Press `enter` to commit it there. Entering 32 pushes 123 to level 2. Pressing `divide` divides level 2 by level 1 and places the result at level 1.

Verify both readings.

- `read_display_text` should show the stack in the main display area with `3.84375` at level 1 in Std format.
- `read_stack` (level=1) should return the number `3.84375`.
- If the display shows an algebraic expression in place of stack levels, ALG is still active. Switch to RPN and try again. In ALG, the equivalent calculation uses `one` `two` `three` `divide` `three` `two` `enter` and also gives 3.84375.

## Cautions and common pitfalls

- Key names are case-sensitive. Query the authoritative list in `get_capabilities().keys` before pressing keys. Examples include `multiply`, `squareRoot`, `rightShift`, `next`, `mode` and `on`. Check the actual screen labels for soft-key positions, such as `@CHOOS` on `soft2`, `@OK` on `soft6` and `@CHK` on `soft3`.
- After each sequence of keystrokes, check `read_display_text` before deciding what to do next. For a blank, dark or unfamiliar screen, press `on` once and read the display again. If the problem persists, press it once more. Avoid repeated guesses.
- On an error or stuck key, use `cancel` to release any keys still held. Before starting a new calculation, press `on` once to return to the home screen.
- If the calculator is off, press `on` and confirm the home screen. Always check the initial state.
- ALG is the default. Check the mode before using RPN techniques. In ALG, `one` `two` `three` `enter`… enters an expression instead of manipulating the stack.
- Fix rounds the display without truncating the stored value. Memory retains 12 digits of precision. The number after Sci/Eng sets decimal places or significant digits and changes in the same way as Fix.
- System flag 117 switches between CHOOSE boxes (default) and SOFT menus. The same `rightShift`+`nine` or `rightShift`+`three` shortcut can show a box or soft keys. Either form opens the same functions.
