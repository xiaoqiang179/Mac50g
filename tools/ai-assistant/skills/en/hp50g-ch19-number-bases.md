---
name: hp50g-ch19-number-bases
description: "Positional notation, conversion among hexadecimal, octal, binary and decimal, and bitwise logic."
whenToUse: "When the model needs to convert bases, perform bitwise operations or work with numbers in different bases."
---

# Numbers in Different Bases

## What this chapter covers

Most everyday arithmetic uses decimal, with ten digits from 0–9. Computers use binary (two states, 0 and 1), as well as octal (0–7) and hexadecimal (0–9 and A–F). In positional notation, a digit's position determines its value. To evaluate `(a1a2…an.c1c2…cm)b`, multiply each digit by the corresponding power of the base and add the products. For example, `(15.234)10 = 1×10 + 5×1 + …` in decimal and `(101.111)2 = 1×4 + 0×2 + 1×1 + …` in binary. This chapter shows the agent how to select the current base (HEX/DEC/OCT/BIN) from the BASE menu, enter nondecimal numbers with the `#` prefix, convert between bases and account for word size. It also covers addition, subtraction, multiplication, division and negation of binary integers, plus bitwise logic and bit or byte shifts in the LOGIC, BIT and BYTE menus.

Check `get_status` first. If `shutdown=true`, press `on` once to turn the calculator on. Before each new calculation, press `on` once to return to the main screen. After each sequence of keystrokes, check `read_display_text`. Use the calculator's actual readings from `read_display_text` or `read_stack` for the result. Use `cancel` on error. Key names in `get_capabilities().keys` are case-sensitive.

## Number bases and the `#` prefix

- Prefix nondecimal numbers with `#`, as in `#53` and `#A5B`. The manual associates `#` with a shifted function of the 3 key (shown as „â). Check `get_capabilities().keys` and the display for the exact shift and key position.
- When you enter a `#` number and press Enter, the display adds a suffix for the current base. The suffix is `h` for hexadecimal, `o` for octal, `b` for binary and `d` for decimal. In `DECIMAL` mode, a `#` number ends in `d`.
- The base determines how many distinct digits you can use. HEX has 16 (0–9 and A–F), DEC has 10 (0–9), OCT has 8 (0–7) and BIN has 2 (0 and 1).

## The BASE menu and HEX / DEC / OCT / BIN

- Press `rightShift` followed by `three` to open the BASE menu. The manual shows this alternate function of the 3 key as ‚ã. Depending on system flag 117, the menu appears as a numbered CHOOSE list or as a SOFT menu with six soft-key labels. Both provide the same functions.
- Select `HEX` (hexadecimal), `DEC` (decimal), `OCT` (octal) or `BIN` (binary) to set the current base. The BASE menu also contains the `LOGIC`, `BIT` and `BYTE` submenus described below.
- The calculator interprets any number you enter with a `#` prefix in the current base. Changing the base **automatically converts** the `#` numbers already on the display.

## Converting between bases with R→B and B→R

- You can use `R→B` and `B→R` in any base. The manual shows them as R²B / B²R. Use `B→R` to convert a `#` number in the current base to a decimal real number. Use `R→B` to convert a decimal number to a `#` number in the current base.
- For example, with HEX selected, `B→R` converts a hexadecimal `#` number to decimal. For conversions with HEX, OCT or BIN selected, check the result on the calculator. Confirm where these functions appear on the device, either in the BASE menu or in the command catalog (`‚N`). You can usually load them from the catalog.

## Word size (Wordsize)

- Word size is the number of bits in a binary object. The default is 64 bits. `RCWS` (ReCall WordSize) displays the current word size. `STWS` (SeT the WordSize) sets it to a value from 0 to 64.
- If a binary integer exceeds the current word size, the calculator **discards the leading bits** before performing the operation. This can change the result. Before a bitwise operation, check the word size with `RCWS` and set it with `STWS` if necessary.

## Arithmetic with binary integers

Binary integers support addition, subtraction, sign change (negation), multiplication and division. The following examples show the same operations in different bases.
- Addition gives `#A02h + #12Ah = #B2Ch`, `#2562d + #298d = #2860d`, `#5002o + #452o = #5454o` and `#101000000010b + #100101010b = #101100101100b`.
- Subtraction gives `#A02h − #12Ah = #8D8h`, `#2562d − #298d = #2264d`, `#5002o − #452o = #4330o` and `#101000000010b − #100101010b = #100011011000b`.

## Bitwise logic in the LOGIC menu

The LOGIC submenu of BASE provides `AND`, `OR`, `XOR` and `NOT`. These functions can take true (1) and false (0) as inputs. Examples include `1 AND 1=1`, `1 OR 0=1`, `1 XOR 1=0` and `NOT(1)=0`. The comparison operators `=`, `≠`, `>`, `<`, `≤` and `≥` return 1 (true) or 0 (false). You can apply `AND/OR/XOR/NOT` to comparisons in programs and use the functions for bitwise operations. When applying them bit by bit to binary integers, for example AND/OR/XOR in BIN or NOT in HEX, check the result on the calculator.

## Bit and byte shifts in the BIT and BYTE menus

- The **BIT** submenu operates on binary integers one bit at a time.
  - `RL` rotates left one bit, as in `#1100b → #11000b`.
  - `SL` shifts left one bit, as in `#1101b → #11010b`.
  - `ASR` shifts right arithmetically by one bit, as in `#1100010b → #110001b`.
  - `SR` shifts right one bit, as in `#11011b → #1101b`.
  - `RR` rotates right one bit.
- The **BYTE** submenu operates on binary integers one byte at a time.
  - `RLB` rotates left one byte, as in `#1100b → #110000000000b`.
  - `SLB` shifts left one byte, as in `#1101b → #110100000000b`.
  - `SRB` shifts right one byte, as in `#11011b → #0b`.
  - `RRB` rotates right one byte.
- A rotation wraps bits around to the opposite end. A shift fills the vacated positions with zeros or the sign bit. Check whether the operation uses bits or bytes and verify the result on the calculator.

## Converting pixel coordinates (optional)

Many drawing operations take pixel references. For example, `{ #332h #A23h } #Ah 0. 360. ARC` draws an arc. The functions `C→PX` and `PX→C` convert between user coordinates and pixel references. Find them in the command catalog (`‚N`).

## Worked example (RPN) — Binary addition in BIN mode

Confirm RPN mode and press `on` once to return to the main screen. If `shutdown=true`, first press `on` once to turn the calculator on.

```
rightShift three          # Open the BASE menu
# Select BIN. In SOFT, press its soft key. In CHOOSE, highlight BIN with up/down and confirm with soft6(@OK).
leftShift three           # Enter # to start a # number
one zero one enter        # Enter 101 and press enter → expect #101b (b denotes binary)
leftShift three           # Start another # number
one one enter             # Enter 11 and press enter → #11b
add                       # Add level 2 to level 1 (101b + 11b)
```

Verify each sequence of keystrokes with `read_display_text`.
- After the first entry and Enter, stack level 1 should show `#101b` with its suffix. After you enter `#11b`, level 1 should hold `#11b` and level 2 should hold `#101b`. After `add`, level 1 should show `#1000b` (`101b + 11b = 1000b`, or 8 in decimal).
- Use `read_stack`(level=1) to check the returned value and its `b` suffix. Report the actual reading. Do not substitute a mental calculation.
- If the screen is blank or unexpected, press `on` once to return to the main screen and read it again. Avoid repeated guesses at keys. Use `cancel` on error.

## Notes and common pitfalls

- Every `#` number carries a suffix (`b`/`o`/`h`/`d`) determined by the current base. The suffix appears only after you finish the `#` entry and press Enter.
- Switching bases (HEX/DEC/OCT/BIN) **automatically converts** existing `#` numbers on the stack or display. Distinguish the current base from the base in which a particular # number was entered.
- The default word size is 64 bits. The calculator discards leading bits that exceed the word size before performing an operation. Use `RCWS`/`STWS` to check or set the word size before bit or byte operations.
- BIT commands `SL/RL` work in bits, while BYTE commands `SLB/RLB` work in bytes. Rotations and shifts also have different effects. Verify the result on the calculator.
- For opening BASE, entering `#`, choosing a base and using soft keys or menu items, check `get_capabilities().keys` and the screen for the exact key names and positions. If unsure, read the display first. Never invent menu names or soft keys.
- Key names are case-sensitive. Check `read_display_text` after each sequence of keystrokes, use `cancel` on error and press `on` once before a new calculation.
