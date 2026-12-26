---
name: hp50g-ch20-customize-menus-keyboard
description: "Custom soft-key menus, user menus and keyboard assignments."
whenToUse: "When the model needs to customize menus or keys for interactive User RPL work."
---
# Customizing menus and keyboard

This chapter covers **custom menus** and **custom keyboards**. A custom menu groups frequently used functions on soft keys. A custom keyboard assigns an object, program or command to a key, creating a user-defined key. These features make interactive RPL work easier by putting less familiar functions and functions with no direct keyboard shortcut on soft keys or keys of your choice.

The **reserved variable `CST`** holds the custom menu specification. To build a menu, assemble `CST` from the functions you want to display and the action for each soft key. Before trying these exercises, **set system flag 117 to SOFT menus** as described in Chapter 2. Otherwise the custom menu may fail to appear as a soft-key menu.

## Custom menus with MENU, TMENU and CST

- `CST` is the reserved variable that stores the current menu specification, including each soft key's label and action. You may be able to keep a different `CST` in each subdirectory.
- `MENU` activates a menu according to its argument. A **menu number** activates the corresponding menu. A **menu specification list** creates a custom menu and stores its specification in `CST`. The menu persists, so you can reactivate it with `leftShift` and the corresponding key.
- `TMENU` works like `MENU` but creates a **temporary** menu and **leaves `CST` unchanged**. The specification disappears when another menu replaces it.
- `RCLMENU` returns the **menu number** of the active menu.

Find these commands under **PRG → MODES → MENU**. A shifted key combination usually opens PRG. Check the display for the exact keys, then choose MODES followed by MENU.

## Menu numbers (RCLMENU / MENU)

Every predefined menu has a number. For example, activate MTH and run `RCLMENU` from the function catalog. The calculator can return `3.01`. Use `MENU(3.01)` in ALG or `3.01 MENU` in RPN to reactivate it. Most menus have a keyboard shortcut, but **some menus have no direct key** and require `MENU`. For instance, the STATS soft-key menu requires `MENU` with the number `96.01`. In `96.01`, `96` identifies the menu and `01` selects its first submenu.

## User-defined key numbers (XY.Z)

Two digits identify the key by **row X and column Y**. A third digit **Z** specifies the shift state. For example, VAR is in row 3, column 1, so its number is `31`. With the shift state, the format is `XY.Z`. The documented Z values include `.0`/`.1` for unshifted keys, `.2` for left Shift `„`, `.3` for right Shift `‚`, `.4` for `~` (ALPHA) and `.5` for `~‚`. For example, the primary VAR function is `31.0`, UPDIR is `31.2`, COPY is `31.3`, uppercase J is `31.4` and lowercase j is `31.5` (`31.6` is undefined). The primary GRAPH function on the C key is `13.0`.

## Customizing the keyboard with PRG → MODES → KEYS

The commands for user-defined keys are under **PRG → MODES → KEYS**. Follow the same path as above and choose KEYS at the last step.

- `ASN(object, XY.Z)` assigns an object, program or command to key `XY.Z`. For example, assign the program `<< MENU(81.01) >>` to GRAPH to open the PLOT menu, which has no direct keyboard shortcut and has menu number `81.01`. Use `ASN(<<MENU(81.01)>>,13.0)` in ALG or `<< 81.01 MENU >> enter 13.0 enter ASN` in RPN.
- `STOKEYS(list)` defines several keys at once from a list that alternates objects or commands with key numbers. In RPN, `{SIN 11.0 COS 12.0 TAN 13.0 SINH 14.0 COSH 15.0 TANH 16.0} enter STOKEYS enter` assigns three trigonometric and three hyperbolic functions to A–F.
- `RCLKEYS` returns the current table of user-defined keys. If no keys have been assigned, it returns `{S}`.
- `DELKEYS(n)` removes key assignments. Use `0` to remove all assignments or `XY.Z` to remove just one, as in `13.0 enter DELKEYS`.

## Using user-defined keys and the USER key

- **Activate USER for one key.** USER is the left-shifted function of `~` (ALPHA), shown as `„Ì`. Press `leftShift`+`alpha` (USER) and then the target key to invoke its custom action. The second display line shows `1USR`. The assignment applies only to the next keypress.
- **Lock USER mode.** Press USER twice in succession (`„Ì„Ì`, or USER USER). The second line shows `USR` and you can use several custom keys in a row. Press USER once more to unlock.

## Verifying with `read_display_text` and `read_stack`

Check the effect of a custom menu or key against **the calculator's actual readings**. After entering an application or menu, use `read_display_text()` to verify soft-key or form labels. For objects pushed onto the stack, such as a custom key's result, the `RCLKEYS` table or the menu number from `RCLMENU`, use `read_stack(level=1)` or read the appropriate stack level.

## Worked example (RPN) — Create a custom soft-key menu and run EXP

1. Press `on`. If `get_status().shutdown=true`, first press `on` to turn the calculator on. Confirm RPN mode.
2. Enter the specification list `{ EXP LN GAMMA ! }`. Use `alpha` combinations for letters. For `{`/`}` and the space key, check the screen and `get_capabilities().keys`. Press `enter` to finish the list.
3. Select `TMENU` from the function catalog or type it using `alpha`. Press `enter`. The soft-key labels should be EXP·LN·GAMMA·!.
4. Use `read_display_text()` to check that the four labels are EXP/LN/GAMMA/!.
5. Push `2` and press the first soft key (`soft1`, EXP). Check `read_display_text()`, then use `read_stack(level=1)` to read the numerical value of `e^2`.

```text
press_keys(["on"])                        # Power on or return to the main screen
press_keys(["alpha", ...])                # Enter the list {EXP LN GAMMA !} and the TMENU command
press_keys(["enter"])                     # Execute the command to create a temporary menu
read_display_text()                       # Check the soft-key labels EXP LN GAMMA !
press_keys(["two", "soft1"])              # Push 2 and press the EXP soft key
read_display_text()                       # Check the display again
read_stack(level=1)                       # Read the numerical value of e^2
```

## Notes and common pitfalls

- Key names are **case-sensitive**. Use the names in `get_capabilities().keys`. After each sequence of keystrokes, check the screen with `read_display_text()` before continuing. On error, use `cancel` to release the keys. Press `on` once before a new calculation to return to the main screen.
- Before these exercises, **set system flag 117 to SOFT menus** (Chapter 2). Otherwise you may be unable to see the custom soft keys.
- Menu specification lists differ between ALG and RPN. In RPN a command name such as `EXP` serves as both label and action. In ALG the action must be a string with an opening parenthesis, such as `"EXP("`, for the command to execute. A typical ALG entry is `{"label","function(","ls(","rs("}`. The RPN form is `{"label",function,ls,rs}`. Here `ls` and `rs` are the soft key's left- and right-shifted actions, respectively. If unsure, use this format and verify the menu.
- `MENU` writes to `CST` and `TMENU` leaves it unchanged. Use `MENU` for a persistent menu you can recall, or `TMENU` for temporary use to avoid overwriting `CST`.
- Each subdirectory can have its own `CST`. Pass another valid list to `MENU` at any time to replace the current `CST` and generate a new menu.
- Press USER (`leftShift`+`alpha`) before the target key to activate its custom action. To avoid repeating the shift combination, lock USER mode by pressing USER twice. Use `DELKEYS` to remove an assignment and `RCLKEYS` to check your changes.
- Of the menus mentioned here (PRG, MTH, STATS and PLOT `81.01`), some require `MENU`. **Only some have direct keyboard shortcuts.** If unsure how to open one, check the menus before assuming a shortcut exists.
