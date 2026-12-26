---
name: hp50g-ch03-real-numbers
description: "Entering real numbers, arithmetic and powers in RPN and ALG, trigonometric, logarithmic and hyperbolic functions, numeric formats, precision, rounding and truncation."
whenToUse: "Performing ordinary arithmetic, evaluating numerical functions, or controlling display format and precision"
---

# Calculation with real numbers

## What this chapter covers

This chapter explains how to enter real numbers on the HP 50g, perform arithmetic, raise numbers to powers and use common numerical functions
including trigonometric, logarithmic, exponential and hyperbolic functions. It covers display formats, precision, rounding and truncation.
These operations underpin routine physics and engineering calculations. This chapter assumes familiarity with RPN and ALG, menus, CHOOSE boxes
and variables (see Chapters 1 and 2).

## Key operations

### Checking settings and modes first
- The **top line** of the home screen shows seven settings. Read `RAD XYZ DEC R = ‘X’` from left to right for angle measure (RAD for radians),
  coordinate system (XYZ/R∠Z/R∠∠), number base (HEX/DEC/OCT/BIN), real or complex (R/C), exact or approximate (=/~), and default independent variable.
  For example, `DEG R∠Z HEX C ~ ‘t’` means degrees, polar coordinates, hexadecimal, complex numbers allowed, approximate results and t as the default variable.
- RPN displays numbered stack levels (1/2/3…) along the left. ALG has no numbered levels and shows **ALG** at the top right. Each mode has its own input order.
- For real calculations, **R (real) and = (exact)** are recommended. If an operation produces a complex result, the calculator prompts you to switch to Complex.
  This chapter requires no particular angle measure (DEG/RAD/GRD) or number base. Use the current settings.

### Entering negative numbers and reciprocals
- Use `negate` (manual symbol `\`) for a minus sign. In ALG, press `negate` before entering the number (`negate two point five` → -2.5).
  In RPN, enter the number and then press `negate` (`two point five negate` → -2.5). With no command line open, `negate` changes the sign of the top stack object (NEG).
- Use `inverse` (manual symbol `Y`, 1/x) for a reciprocal or inverse. In ALG, `inverse two` → 0.5. In RPN, `four enter inverse` → 0.25.

### Arithmetic and powers (ALG and RPN)
- In ALG, enter the entire expression in operand–operator–operand order and press `enter` to evaluate it. For example, `3.7 + 5.2 enter`.
- In RPN, enter the first operand, press `enter`, enter the second operand and then press the operator. A space can also separate the operands. For example, `three decimal seven enter five point two add`.
- For powers, use `power` (manual symbol `Q`, x^y). In RPN, use `base enter exponent power`. In ALG, use `base power exponent`.
- For square roots, use `squareRoot` (manual symbol `R`). In RPN, use `number squareRoot`. In ALG, use `squareRoot number`.
- For a square (`SQ`), press `leftShift` + the corresponding key. For absolute value (`ABS`), press `leftShift` + the corresponding key. In RPN, enter the number before the function.
- Parentheses group terms. Press `leftShift` + the corresponding key (`„Ü` in the manual). ALG generally needs parentheses. In RPN, operations on the stack usually suffice.

### Common numerical functions
- For logarithms and exponentials, use LOG (`rightShift` + the corresponding key), ALOG (inverse base-10 logarithm, `leftShift` + the corresponding key), LN (`rightShift` + the corresponding key)
  and EXP (e^x, `leftShift` + the corresponding key). In RPN, enter the argument before the function. In ALG, enter the function first.
- For scientific notation such as -4.5×10⁻², use `eex` (manual symbol `V`) to enter the exponent.
- The functions `sine`/`cosine`/`tangent` (S/T/U in the manual) interpret arguments in the current angle unit. For inverse sine, cosine or tangent, press
  `leftShift` + the corresponding key (ASIN/ACOS/ATAN in the manual). Results use the current angle unit.
- Combine these functions with `+ - * /` in more complex expressions. Equation Writer (see ch05) provides a visual way to build them.

### MTH math menu
- Press `leftShift` + the corresponding key (`„´` in the manual). The default CHOOSE box (system flag 117) lists 11 items,
  1 VECTOR…, 2 MATRIX…, 3 LIST…, 4 HYPERBOLIC…, 5 REAL…, 6 BASE…, 7 PROBABILITY…,
  8 FFT…, 9 COMPLEX…, 10 CONSTANTS… and 11 SPECIAL FUNCTIONS….
- Press a number for quick selection. For example, press `4` for HYPERBOLIC… and then `OK` (soft1). If flag 117 selects SOFT menus,
  use the bottom soft keys (`soft1`–`soft6`). Change pages with `leftShift` + the corresponding key (`„«`) or `L`.

### Hyperbolic and real functions (MTH items 4 and 5)
- HYPERBOLIC… includes `sineh`/`cosh`/`tanh` (SINH/COSH/TANH), their inverses ASINH/ACOSH/ATANH,
  and `EXPM(x)=e^x-1` and `LNP1(x)=ln(x+1)`. Item 9, MATH, returns to MTH.
- REAL… includes percentages `%`, `%CH` and `%T`, `MIN`/`MAX`, and `MOD` (an **operator** written `y MOD x`, never `MOD(y,x)`).
  It also includes `ABS`/`SIGN`/`MANT`/`XPON`/`IP`/`FP`, rounding and truncation with `RND`/`TRNC`/`FLOOR`/`CEIL`, and angle conversion with `D→R`/`R→D`.
  Many of these functions take two arguments. Push x first, then y.
- SPECIAL FUNCTIONS… includes GAMMA, PSI and Psi. For factorial, press `~` (alpha) + `rightShift` + `2` or use the PROBABILITY… menu.

### Rounding, truncation and precision
- For y from 0 through 11, `RND(x,y)` rounds x to y decimal places and `TRNC(x,y)` truncates x at y places. The source description reverses the arguments. `FLOOR(x)` gives the largest integer ≤x.
  `CEIL(x)` gives the smallest integer ≥x. The examples use the second argument for the number of places, as in RND(1.4567,2)=1.46, TRNC(1.4567,2)=1.45, FLOOR(2.3)=2 and CEIL(2.3)=3.
- `D→R(x)` converts degrees to radians (D→R(45)=0.78539). `R→D(x)` converts radians to degrees (R→D(1.5)=85.943669). The display also reflects the angle setting.

## Hands-on example (checking arithmetic precedence in RPN)

To calculate `(5+3.2)/(7-2.2)` in RPN, use the sequence below. Check the key names against `get_capabilities().keys`.

```
five  enter  three decimal two  add  seven  enter  two decimal two  subtract  divide
```

The expected top of the stack is 8.2/4.8 = 1.708333…. Check both readings.
- `read_stack` (`level 1`) should return `1.70833333333…`.
- `read_display_text` should show the division and the result on the bottom line. Check the top-line settings for angle measure, base, real/complex and exact/approximate mode.

For `sin(30°)`, first check that the top line shows DEG. Press `three zero sine`. The expected `read_stack` value is `0.5`.

## Cautions and common pitfalls

- **Use `get_capabilities().keys` as the authoritative list.** This chapter maps the manual symbols for negation `\`→`negate`, reciprocal `Y`→`inverse`,
  `R`→`squareRoot`, `Q`→`power`, `V`→`eex`, `S/T/U`→`sine/cosine/tangent`, `„`→`leftShift`, `‚`→`rightShift`,
  `~`→`alpha` and the bottom keys `soft1`–`soft6`. Confirm individual menu and soft-key positions on the calculator with `get_capabilities().keys`.
- **After each sequence of keystrokes**, check `read_display_text` or `read_stack`. Use the calculator's readings. On error, release keys with `cancel`.
- **Press `on` once before a new calculation** to dismiss any remaining input or menu and return home. If the calculator is off (`get_status().shutdown=true`), press `on` to turn it on first.
- A unary function precedes its argument, as in `ABS(x)`. Binary operators (`+ - * /`) go between operands. The factorial operator `!` follows its single operand.
  `MOD` is an infix operator (`15 MOD 4`=3).
- Trigonometric results depend on the angle setting. If `sine 30` does not give 0.5, check for DEG on the top line. Check settings first whenever a result looks unexpected.
- **Functions cannot take quantities with units as arguments.** For example, `LN(10_m)` raises `Bad Argument Type`. Enclose quantities with units in parentheses for multiplication and division.
- **Include the underscore when attaching a unit.** `5_N` means 5 newtons. Omitting the underscore gives `5*N`, with N as a variable. Enter the underscore with `rightShift` + the corresponding key (`‚Ý` in the manual).
- `RND` rounds and `TRNC` truncates. The second argument specifies decimal places. `FLOOR`/`CEIL` return neighboring integers without a decimal-place argument.
- The second half of ch03 covers complex numbers, units and physical constants. This page covers the core arithmetic and function operations. For complex numbers, see ch04.

---
*This summary paraphrases Chapter 3 of the HP 50g User's Guide. Check key and menu names against the calculator's display and `get_capabilities().keys`.*
