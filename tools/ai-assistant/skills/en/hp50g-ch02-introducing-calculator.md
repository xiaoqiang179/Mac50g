---
name: hp50g-ch02-introducing-calculator
description: "Keyboard and menus, ALG and RPN input, CHOOSE menus and dialog boxes, creating and storing variables, the status bar and annunciators."
whenToUse: "Switching input modes, using CHOOSE boxes or dialogs, creating or storing variables, or interpreting the menu layout"
---

# Introducing the calculator

This chapter introduces basic operations and the concept of an object, which later chapters build on.
It covers data types, entering and editing expressions directly on the display, using Equation Writer (EQW)
to build formulas, and organizing data into variables and a directory tree much like folders on a computer.
It explains how to create, store, inspect, copy, replace and delete variables, and why some menus appear as scrolling lists (CHOOSE) and others as soft keys.

## Common object types
An object is any piece of data the calculator can create and manipulate. Its type determines how it behaves. The most common types are listed below.
- **Real numbers** require a decimal point (for example, `12.5`) and have 12 significant digits and an exponent range of ±499. Numbers without a decimal point
  are **integers**. They display without decimals and retain full precision in calculations. For example, `30/14` gives `15/7` instead of
  2.142…. Use NUM (…ï) for a floating-point result. Mixing integers and reals prompts you to switch to approximate mode.
- **Complex numbers** Enter `3+2i` as `(3,2)`. The calculator always stores rectangular coordinates. Polar settings affect only the display. The same arithmetic keys, including `add/multiply`, work for real and complex numbers.
- **Strings** contain text in quotation marks. A **list** encloses its elements in braces `{}`. Separate them with spaces (the # key) in RPN
  or commas in ALG.
- **Algebraic objects** are valid expressions in single quotes. **Programs** contain User RPL instructions inside `« »`.
- Directory, unit and graphics objects rarely require manual entry. Look them up as needed.

## Entering and evaluating expressions in ALG and RPN
- **RPN (the default in this chapter)** Enter operands before the operator. For `12 × 34`, press `one two enter three four multiply`.
  Use `negate` for a negative sign, `decimal` for the decimal point, `squareRoot` for square roots and `sine` for sine.
- **ALG** Enter an expression as written and press `enter` for the result. Retrieving variables differs slightly between modes, as described below.
- **Direct entry** Enter an expression on the stack and press `enter` (\`) to have the calculator process it. Starting with the quote key `³`
  preserves the expression as entered. Evaluate it later with EVAL (…μ…î) or NUM (…ï).
- **Line editor** Open it with `„˜` (leftShift+down). Move the cursor with `š`/`™` (left/right arrows) and use `ƒ` (delete)
  to remove characters. Select items one at a time with `«`/`»` and press `enter` to return to the stack. Editing works the same way in ALG and RPN.

## Building formulas in Equation Writer (EQW)
- **Opening EQW** Press `…‚O` (written as `‚O` in the text). The display uses textbook layout. Entering `/` creates a fraction and places the cursor in the numerator.
- **Six soft keys** Use `@EDIT` for inline editing, `@CURS` for the graphical cursor, `@BIG` to switch font sizes and `@EVAL` to evaluate the highlighted
  subexpression. Use `@FACTO` to factor and `@SIMP` to simplify. Press `L` (next) to display `@CMDS` (the CAS command list) and `@HELP`.
- **Highlighting** Use `š™—˜` (left/right/up/down) to select nested subexpressions one level at a time. Press `‚‘` to highlight the entire expression. Use `…¯` (leftShift+…)
  for UNDO to recover the original unevaluated expression.
- **Editing** Press `˜` (down) repeatedly to switch to the delete cursor, then move between terms with `š™`. At the desired position, press `ƒ` to switch to the insertion cursor and edit.
- **Sums, derivatives and integrals** Insert the symbols with `‚½`, `‚¿` and `‚Á` respectively. Fill in the index and summand, the function and differentiation variable,
  or the limits, integrand and integration variable.
- In EQW, select a subexpression and press `@EVAL` to evaluate it. To see the original unevaluated expression on the stack, press `…¯`.

## Organizing data in directories and variables
- **File manager** Press `„¡` (leftShift+second key in the top row) to display memory ports 0:IRAM, 1:ERAM and 2:FLASH
  and the directory tree. Use `@CHDIR` to change directories, `@@OK@@` to confirm and `@CANCL` to cancel.
- **Directory tree** The root directory `HOME` includes `CASDIR`, which holds CAS variables such as MODULO, PERIOD, VX and EPS.
  Use `„§` (leftShift+up) for UPDIR to move up one level. Press `J` (VAR) to show the variables in the current directory on the soft keys.
- **Creating a subdirectory** In FILES, choose `@@NEW@@`, enter a name in the Name field and check `_Directory`.
  Alternatively, run `CRDIR` from the `‚N` catalog or `„°` programming menu → MEMORY → DIRECTORY → CRDIR.
  Delete a directory with `@PURGE` in FILES or the `PGDIR` command (via `‚N` or the same path from `„°`).
- **Creating a variable** In FILES, choose `@@NEW@@` and fill in the content and name. A shortcut uses **STO (the `K` key)**. In RPN, place the value
  and the quoted name on the stack, then press `K`. In ALG, use “value enter name”. A variable name starts with a Latin or Greek letter and cannot match a built-in
  command such as SIN.
- **Inspecting and replacing values** Press `J` and select the variable's soft key. In ALG, also press `enter`. In RPN, the soft key suffices. Press `‚` plus the soft key
  to display the value. Use `‚˜` (rightShift+down) to list all variable values in the current directory. Store again with STO to replace a value. In RPN,
  `„` plus the soft key changes the value directly. To copy or move a variable, choose a destination directory with `@COPY`/`@MOVE` in FILES. Reorder variables with `ORDER` (`„°`→MEMORY→DIRECTORY→ORDER).

## UNDO and CMD
- `‚¯` (rightShift+…) invokes UNDO to reverse the last operation and restore its operands. `„®` (leftShift+…) invokes CMD,
  a selection box of recent commands. Select with the arrows and replay with `@@OK@@`. In RPN, CMD lists only numbers and algebraic expressions, omitting functions.

## Flags
- A flag is a Boolean setting. Positive numbers identify user flags and negative numbers identify system flags. Press `H` followed by `@FLAGS` (F1) to view SYSTEM FLAGS.
  Move through the list with the arrows and toggle a flag with `@CHK` (F6) or `negate`.
- System flag 01 selects general solutions or principal values when solving equations. Flag 117 selects **CHOOSE boxes** (scrolling lists,
  the default) or **soft MENU** (soft keys along the bottom). Press `enter` twice to return to the home screen.

## CHOOSE boxes and soft MENU
CHOOSE displays a scrolling selection list. With flag 117 set to soft MENU, the same shortcut displays soft keys at the bottom. Some functions
always use CHOOSE boxes, including APPS (`G`), CATALOG (`‚N`), HELP (`I` `L` `@HELP`) and CMDS in EQW (`…‚O` `L` `@CMDS`).

## Worked example (12×34 in RPN)
1. Use `get_capabilities` for the authoritative key names and `get_status` to check power. If the calculator is off, press `on` first.
2. Press `on` once to return to the home screen and dismiss any remaining input or menu.
3. Call `press_keys` with `["one","two","enter","three","four","multiply"]`.
4. After each step, use `read_display_text` to check the display. The stack should show 12 and 34 as they enter, then 408.
5. Use `read_stack` to read level 1. A reading of `408` confirms success. Report the calculator's actual result, without substituting mental arithmetic.
6. On error, use `cancel` to release keys. If the screen is unfamiliar, press `on` once more to return home.

## Cautions and common pitfalls
- In this chapter, `leftShift+X`/`rightShift+X` (written `„X`/`…X`) mean **hold the modifier and then press X**. Use
  `hold_key` in a three-part sequence, `hold_key{modifier,true}` → `press_keys{[X]}` → `hold_key{modifier,false}`.
  Release the modifier when done. Use `cancel` on error.
- A number **must include a decimal point to be a Real**. Integer division stays exact (30/14→15/7). Use NUM or approximate mode for a numerical result.
- Mixing integers and reals prompts a switch to approximate mode. Confirm before continuing. Switch to APPROX early if you want to avoid CAS calculations.
- Variable names cannot match built-in commands. `→A` is valid, but `→` alone is invalid.
- The manual examples assume flag 117 is **clear** (CHOOSE boxes). If you use soft MENU, clear the flag first to follow the examples.
- EQW evaluation and simplification depend on the CAS. EXACT gives symbolic results. Use NUM for floating-point values. Press `…¯` at any time to restore the original expression.
- After each sequence of keystrokes, check `read_display_text`. Use the calculator's actual readings and call `cancel` on error.
  Before a new calculation, press `on` once. If the calculator is off, press `on` to power it up first.
