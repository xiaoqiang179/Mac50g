---
name: hp50g-ch24-objects-flags
description: "Calculator object types and storage, and how to inspect and set flags."
whenToUse: "When the model needs to identify object types or read or set system flags."
---

# Calculator objects and flags

## What this chapter covers

The calculator represents every piece of data as an object with a numeric type code.
A flag is a Boolean switch you can set or clear to control calculator or program behavior.
Use this chapter to identify the type of an object on the stack or in a variable, such as a real number,
complex number, array, list, algebraic expression or program, and find its type code. You can also
inspect which system settings are active, use `SF`/`CF`/`FS?` and other flag functions to control program flow,
or identify the flags for CHOOSE lists and soft menus, the SI/ENGL unit system and the use of units.

Start with the usual checks. If `get_status` reports `shutdown=true`, press `on` once to turn the calculator on.
Before each new calculation, press `on` once to return to the main screen. Check `read_display_text` after each sequence of keystrokes.
Report what the calculator returns (`read_display_text`/`read_stack`). Never substitute a mental calculation. Use `cancel` on error.
Key names in `get_capabilities().keys` are case-sensitive.

## Object types (30 types)

The calculator classifies data into about 30 object types. The table gives common types and examples.

| Type | Example |
| --- | --- |
| Real number | `-1.23E-5` |
| Complex number | `(-1.2,2.3)` |
| Character string | `"Hello, world"` |
| Real or complex array | `[[1 2][3 4]]` or an array of complex numbers |
| List | `{3 1 'PI'}` |
| Global name / local name | `X`, `y` |
| Program | `« … »` |
| Algebraic object | `'a^2+b^2'` |
| Binary integer | `#2F1E h` |
| Graphics object | A 131×64 image |
| Tagged object | `R: 43.5` |
| Unit object | `3_m^2/s` |
| Directory / library / backup object | `DIR…END`, `Library…`, `Backup…` |
| Built-in function / built-in command | `COS`, `CLEAR` |
| Integer | `3423142` |
| Other types (extended numbers, extended complex numbers, linked lists, characters, code, library data, external objects and others) | Rarely handled directly |

Each object type has a code in the range 0–30. The functions `TYPE`/`VTYPE` identify the type by this code.
Check the actual code on the calculator. You can compare most codes from 0–30 in the manual's table against the FLAGS/TYPE display.

## Determining an object's type with TYPE

The `TYPE` function takes an object and returns its type code. Find it in the **PRG/TYPE()** submenu or load it from the command catalog
(`rightShift`+`N`, shown as `‚N` in the manual). Use it when writing or debugging programs to check the type of an object
and avoid applying an operator to the wrong type. For the real number `12.5`, the `TYPE` function usually returns `0` (real).
Verify the value on the calculator.

## Determining the type of an object stored in a variable with VTYPE

The `VTYPE` function works like `TYPE` but takes a **variable name** and returns the type code of the object stored under that name.
For example, if `X` holds `'a^2+b^2'`, then `VTYPE(X)` returns the type code for an algebraic object.
Use this function when you have the name of a variable and want to identify its contents without having the object directly on the stack.

## Flags at a glance

A flag is a Boolean value that can be set or cleared. There are two classes of flags.
**System flags** affect the calculator itself. **User flags** affect programs only. According to the manual,
user flags control program flow. Flag functions distinguish the two classes by number. **System flags use negative numbers**.
**User flags use positive numbers** (1–256).

## Viewing system flags

- Press `H`, then the `@FLAGS` soft key (usually F1, named `soft1`), to open the system flag list.
  Press `down` (the down arrow) to scroll through the list. The first and subsequent screens show flag numbers and brief descriptions.
- Many system flags correspond to settings in MODES. Examples include flag 95 (algebraic mode), flag 103 (complex mode)
  and flag 117 (CHOOSE list or SOFT menu).
- Flag 117 illustrates this distinction. In CHOOSE mode the menu opens as a scrolling list.
  In SOFT mode it appears as soft keys at the bottom of the screen. Both give access to the same functions.
- The constants library (CONLIB) also uses flags 60 and 61. Clearing flag 60 selects SI units (the default). Setting it selects ENGL units.
  Clearing flag 61 includes units (the default). Setting it returns numerical values alone.

## Flag functions in the PRG/MODES/FLAG menu

Find the flag functions under **PRG/MODES/FLAG**. Open the programming menu (shown as `„°` in the manual, a `leftShift` combination),
then choose MODES → FLAG. The functions work as follows.

- `SF` sets a flag.
- `CF` clears a flag.
- `FS?` returns 1 if the flag is set and 0 otherwise.
- `FC?` returns 1 if the flag is clear and 0 if set.
- `FS?C` first tests the flag as in `FS`, then clears it.
- `FC?C` first tests the flag as in `FC`, then clears it.
- `STOF` stores new system flag settings.
- `RCLF` recalls the current flag settings.
- `RESET` resets the current field value and can reset a flag.

In these functions, use a negative number for a system flag (for example, `-117` for system flag 117) and a positive number
for a user flag. User flags 1–256 are available to programs and have no intrinsic effect on calculator operation.

## Worked example (RPN) — View the system flags and scroll down

Confirm RPN mode and press `on` once to return to the main screen. If `shutdown=true`, press `on` first to turn the calculator on.

```
on          # Return to the main screen
H           # Open the menu containing the @FLAGS soft key
soft1       # @FLAGS (F1) opens the first page of the system flag list
down        # Move down to view the next flag number and description
```

Verify each sequence of keystrokes with `read_display_text`.
- After `H`, the `@FLAGS` soft key should appear. Press `soft1` to display the `SYSTEM FLAGS` list.
  Each flag has a number and a brief description. Use `read_display_text` to check entries such as flag 95 (algebraic), flag 103 (complex)
  and flag 117 (CHOOSE / SOFT MENU).
- Press `down` to move the highlight to the next row. Use `read_display_text` to verify that the new flag number and description match.
- To turn a flag on or off, change the corresponding setting in MODES or use `SF`/`CF` in PRG/MODES/FLAG.
  Check the state with `read_display_text`. After a change, use `RCLF`/`STOF` to inspect or store the settings.
  This changes system state. Press `on` once to leave the menu and return to the main screen.
- If the display is blank or unexpected, press `on` once to return to the main screen and read it again. Avoid repeated guesses at keys. Use `cancel` on error.

## Notes and common pitfalls

- **Distinguish the type of an object from the type of a variable's contents.** The `TYPE` function takes the object itself. The `VTYPE` function takes a variable name.
  Both return an object type code, but they take different inputs.
- **Use negative numbers for system flags and positive numbers for user flags.** With `SF`/`CF`/`FS?`/`FC?` and related functions,
  give a system flag (such as 117) a negative sign and a user flag a positive sign. Reversing the sign selects the wrong flag.
- System flags usually correspond to MODES settings. Changing a setting in MODES updates its flag.
  A change made with a flag function also appears in MODES.
- Flag 117 selects CHOOSE lists or SOFT menus. If an example assumes CHOOSE but your calculator shows SOFT menus,
  check the flag and clear it as needed before following the example.
- For the flag functions (`SF`/`CF`/`FS?`/`FC?`/`FS?C`/`FC?C`/`STOF`/`RCLF`/`RESET`), verify the exact menu paths
  and soft-key positions. Also check the soft key for `H`→`@FLAGS`. Use `get_capabilities().keys` and the screen.
  If in doubt, check the menu. Never invent key or menu names.
- After each sequence of keystrokes, check `read_display_text`. Use the calculator's actual readings for the result. Use `cancel` on error.
  Press `on` once before each new calculation. If the calculator is off, press `on` first to turn it on.
