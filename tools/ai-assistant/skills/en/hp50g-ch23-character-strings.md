---
name: hp50g-ch23-character-strings
description: "String objects, string operations (size, position, extraction, replacement and concatenation) and the CHARS character set."
whenToUse: "When the model needs to work with strings, concatenate, search or replace text, or produce readable output."
---

# Character strings

## What this chapter covers

A character string is a text object enclosed in double quotes `" "`. The calculator treats it as plain text, a distinct object type alongside numbers, lists and other objects. A string can serve as program input or output, or become a graphics object (GROB) for labeling a plot. This chapter shows the agent how to create and **concatenate** strings with the plus sign `+`. The `TYPE` and `CHARS` submenus provide conversions between strings, objects and numbers (`OBJ→`, `→STR`, `CHR`, `NUM`) and operations for adding and removing tags (`→TAG`, `DTAG`). Use `SIZE`, `POS`, `HEAD`, `TAIL`, `SUB`, `REPL` and `SREPL` to find a length or position, take the first character or the remainder, extract text, replace characters and substitute substrings. Use the **character set (CHARS)** to find and insert any character, especially characters without a corresponding key, such as the Greek letter ρ. These operations help programs organize text and produce readable output.

Check `get_status` first. If `shutdown=true`, press `on` once to turn the calculator on. Before each new calculation, press `on` once to return to the main screen. After each sequence of keystrokes, check `read_display_text`. Use the calculator's actual readings from `read_display_text` or `read_stack` for the result. Use `cancel` on error. Key names in `get_capabilities().keys` are case-sensitive.

## Opening the string menus

- The **PRG (programming) menu** contains most string functions. Press `leftShift` and the corresponding key (shown as `„°` in the manual). System flag 117 determines whether you see a numbered CHOOSE list or a SOFT menu at the bottom of the screen (`soft1`–`soft6`). Both offer the same functions.
- The **TYPE submenu** under PRG converts between a string and the object it represents. It also adds and removes tags.
- The **CHARS submenu** under PRG contains functions for finding lengths and positions, extracting text and making replacements. The commands `NUM`, `CHR`, `OBJ→` and `→STR` also appear in TYPE. This chapter focuses on the remaining functions.
- Check `get_capabilities().keys` and the display for actual key names, menu items and soft-key positions. If unsure, verify them on the device. Never invent menu names or soft keys.

## The TYPE submenu and string ↔ object conversions

- **OBJ→** parses the contents of a string to obtain the object it represents. For example, converting `"123"` should yield a numeric object. Check the result on the calculator.
- **→STR** performs the reverse conversion, producing a string representation of an object for display or output.
- **→TAG** attaches a tag to a quantity.
- **DTAG** removes the tag from a tagged object.
- **CHR** takes a numeric character code and produces a string containing **one character** with that code.
- **NUM** returns the numeric code of the **first character** in a string.

## String concatenation

Use the plus sign `+` to join two strings. This is useful when composing an output sentence in a program. For example, combine `"YOU ARE "` + the variable `AGE` (holding 25) + `" YEAR OLD"` to produce `"YOU ARE 25 YEAR OLD"`. In RPN, push the first string, then the object to append, then press `add` (`+`). Concatenation converts the object to text and appends it without performing arithmetic.

## Length, position, extraction and replacement in the CHARS submenu

These functions work much like the corresponding list operations.
- **SIZE** counts the characters in a string, **including spaces**.
- **POS** finds the position of the **first occurrence** of a character or substring.
- **HEAD** returns the first character of the string.
- **TAIL** returns the rest of the string after removing the first character.
- **SUB** extracts a substring between the given **start and end positions**.
- **REPL** replaces characters in the original string with a substring starting at the specified position.
- **SREPL** substitutes one complete substring for another within a string.

## Entering characters from the character set (CHARS)

- **Open the character list.** Press `rightShift` followed by the sign key `±` (shown as `‚±` in the manual) to open the complete list. Check `get_capabilities().keys` for exact key names and confirm them on the calculator.
- **Highlight** a character to see its **key sequence** and **numeric code** at the lower left of the display. For example, highlighting the line feed shows its key sequence and code 10.
- **Undefined characters** appear as black squares. The bottom line shows `(None)` even though the characters have numeric codes. For a digit, the bottom line shows the digit itself. For a letter, it shows a sequence such as `αM` (indicating a combination like `~m`). For a Greek character such as σ, it shows `αS` for the combination `~‚s`.
- Some characters, such as ρ, **have no corresponding key sequence** and are available only through the character list. Highlight a character and press `@ECHO1@` to copy **one character** to the stack and immediately return to the normal display. Press `@ECHO@` to copy **a sequence of characters** to the stack while staying in the character list. Press `$` when you want to return to the normal display.

## Worked example (RPN) — Join two strings and find their length

Confirm RPN mode and press `on` once to return to the main screen. If `shutdown=true`, first press `on` once to turn the calculator on. Check `get_capabilities().keys` for the names of the string quote key, the alpha key and `K` (store). These notes follow the project notation alpha `~` for letter entry and `K` for the store key. Verify the actual keys with get_capabilities and the screen.

```
on                                        # Return to the main screen (power on first if needed)
[quote key + alpha to type "GOOD", then enter]  # Enter the first string (alpha for letters, get_capabilities for the quote key)
[quote key + alpha to type "JOB", then enter]   # Enter the second string
add                                       # Concatenate the objects on levels 1 and 2 as text
[open the CHARS submenu or command catalog] select SIZE ... enter
```

Verify each sequence of keystrokes with `read_display_text`.
- After the first entry, level 1 should hold `"GOOD"`. After the second, level 1 should hold `"JOB"` and level 2 should hold `"GOOD"`. Press `add`. The concatenated result on level 1 should be `"GOODJOB"`. There is no space between the words because the inputs contain none.
- Applying `SIZE` to `"GOODJOB"` displays `7.` on the LCD, and `read_stack` at level 1 returns the real number 7. The source gives `6` in error. For `"MY NAME IS CYRILLE"`, the expected `SIZE` is 18 characters including spaces. Check the actual string and reading before retrying. Use `on` to clear a pending entry or `cancel` on error.

## Notes and common pitfalls

- **Use `+` to concatenate strings.** This operation appends the text representation of an object and returns a string. It does no character-by-character arithmetic. The operation `list + scalar` has different semantics.
- `SIZE` counts **spaces** as characters. The `POS` function finds the first occurrence. Check the returned position before assuming whether indexing starts at 1 or 0.
- `HEAD`/`TAIL` operate on the **first character**. For `SUB`/`REPL`/`SREPL`, specify the correct start and end positions or starting position. Off-by-one errors are easy to make, so check the result.
- The character set shows different key sequences for digits, letters and Greek characters. Some characters such as ρ have no direct key. Use `@ECHO1@`/`@ECHO` in the character list to obtain them.
- For PRG, TYPE, the CHARS submenu, the character set `‚±` and individual soft keys or menu items, check `get_capabilities().keys` and the display for exact names and positions. Verify uncertain choices on the calculator. Never guess.
- Key names are case-sensitive. Check `read_display_text` after each sequence of keystrokes, use `cancel` on error and press `on` once before a new calculation.
