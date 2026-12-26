---
name: hp50g-ch04-complex-numbers
description: "Rectangular and polar forms of complex numbers, input and display settings, complex arithmetic and functions, conjugates, magnitudes and arguments."
whenToUse: "Entering complex numbers, calculating with them or converting between coordinate forms"
---

# Calculations with complex numbers

## What this chapter covers and when to use it

This chapter explains how to work with complex numbers on the HP 50g. It covers entering `z = x + iy` in rectangular (Cartesian) form,
entering and displaying the ordered pair `(x,y)`, switching to polar (cylindrical) coordinates and converting in either direction. It covers arithmetic,
negation, conjugation and the CMPLX functions for real and imaginary parts, magnitude (modulus), argument, normalization and conjugation.
Many functions from the chapter on real numbers also apply directly to complex numbers, including powers, roots, logarithms, trigonometric,
hyperbolic and special functions. Use this chapter for numbers with an imaginary component i or results displayed as a magnitude and angle.

Check the calculator first. If `get_status` reports `shutdown=true`, press `on` once to turn it on. Before each new calculation,
press `on` once to return to the home screen. After each sequence of keystrokes, check `read_display_text`. Rely on the calculator's readings
(`read_display_text` / `read_stack`) without substituting mental arithmetic. On error, use `cancel` to release keys.

## Definitions at a glance

- A complex number `z = x + iy` has real part `x = Re(z)` and imaginary part `y = Im(z)`. The imaginary unit `i` satisfies `i² = −1`. The number corresponds to
  a point `P(x,y)` in the plane, with the real axis along x and the imaginary axis along y.
- Rectangular (Cartesian) notation has two forms, `x + iy` and the ordered pair `z = (x,y)`.
- The polar form is `z = r·e^(iθ) = r·cosθ + i·r·sinθ`, with magnitude (modulus) `r = |z| = √(x²+y²)` and argument
  `θ = Arg(z) = arctan(y/x)`. Euler's formula `e^(iθ) = cosθ + i·sinθ` connects the two representations.
- The conjugate `z̄ = x − iy` is the reflection across the real axis. The negative `−z = −x − iy` is the reflection through the origin.

## Setting COMPLEX mode

To enable complex mode before a calculation, press `mode` (M) to open the mode settings and go to the CAS screen using the
`CAS` soft key. Move to `_Complex` with the arrows, check it with the appropriate soft key such as `CHK` and press the confirmation soft key twice to return to
the stack. Verify the layout and toggle key with `get_capabilities().keys` and the actual display. If in doubt, read the display first.

## Entering complex numbers

- **Ordered pair for *x + iy*** (for example, `(3.5,-1.2)`). On the stack, open a parenthesis `(`, enter the real part, a comma `,` and the imaginary part,
  close the parenthesis `)` and press `enter`. Use a left-shifted key (`leftShift` combination) for parentheses and a right-shifted key
  (`rightShift` combination) for the comma. Confirm both positions with `get_capabilities().keys` first. Read the screen if unsure. The calculator
  returns the number as an ordered pair `(x,y)`.
- **ALG mode** Enter the expression as written, for example `3.5 - 1.2* i`, with `subtract` for the minus sign and `multiply` for multiplication.
- **Imaginary unit i** Press `leftShift` + `toolbox` (the left-shifted `i` on TOOL) to insert `i` into an expression.
  In CAS APPROX mode, `i` enters as the ordered pair `(0,1)`. In EXACT mode, it enters as the symbol `i`.
- **Sign entry in RPN** When entering `(3.5,-1.2)`, press `negate` after `1.2`. In ALG, the sign comes first in `-1.2`
  instead.
- For an algebraic expression in single quotes (entered with the `quote` combination), press `evaluate` (EVAL) to get the complex value.

## Coordinate systems (polar ↔ rectangular)

- Use `CYLIN` to select cylindrical/polar coordinates. Complex numbers then appear in magnitude–angle form `(r ∠θ)`. Use `RECT` to return to rectangular
  (Cartesian) coordinates. The command catalog (`CYLIN`, `RECT` and `RAD` for radians) opens with the catalog key `‚N`.
- In polar form, the magnitude precedes the angle symbol `∠`. Enter `∠` with `~` and the right-shifted key combination. Enter polar complex numbers as
  `(r ∠θ)`. For example, enter `5.2e^(1.5i)` as `(5.2 ∠1.5)`. In rectangular mode, the calculator automatically converts the entry to
  the components `x = r·cosθ` and `y = r·sinθ`.
- Conversely, in cylindrical/polar mode (select `CYLIN` first), entering a pair of real numbers such as `(3.,2.)` displays the result in polar form.
  The current setting determines the angle unit. Use `RAD` for radians. The manual examples assume radians.

## Complex arithmetic and basic functions

- Use `add`/`subtract`/`multiply`/`divide` as for real numbers. Apply the usual algebraic rules with `i² = −1`. For example,
  `(3+5i)+(6-3i)` adds the real parts `3+6` and the imaginary parts `5-3` separately to give `(9,2)`.
- Change the sign with `negate`, as in `−(5−3i) = −5+3i`.
- To simplify division, multiply the numerator and denominator by the denominator's conjugate. The reciprocal function `INV` uses the `1/X` key (`reciprocal`).
- The CMPLX menu groups functions for magnitude, argument, real and imaginary parts, conjugation and related operations. See the next section.

## CMPLX menus

The calculator provides two CMPLX menus.

- **CMPLX in the MTH menu** Open MTH with the `leftShift` combination (check the key position with `get_capabilities().keys`)
  and locate its CMPLX submenu. If system flag 117 selects CHOOSE boxes (scrolling lists), scroll to CMPLX
  and confirm. With soft MENU, functions appear directly on the bottom soft keys. Flag 117 controls which format appears.
  After changing it, press `enter` twice to return to the home screen.

  Common functions (items 1–10)
  - `RE(z)` gives the real part. `IM(z)` gives the imaginary part. `C→R(z)` splits the number into real and imaginary parts, returning a list such as `{3. 5.}`.
  - `R→C(x,y)` combines two real numbers into the complex number `(x,y)`.
  - `ABS(z)` gives the magnitude (modulus) of a complex number or the absolute value of a real number. A magnitude appears in notation such as `|3.+5.·i|`.
  - `ARG(z)` gives the argument (angle) in the current angle unit. In radians, `ARG(3.+5.·i)≈1.0303…`.
  - `SIGN(z)` gives the unit-magnitude complex number `z/|z|`. `CONJ(z)` gives the conjugate. `NEG` negates the number.
- **CMPLX on the keyboard** Press `rightShift` + `one` (the right-shifted `CMPLX` function of 1). Like CMPLX in MTH, it offers
  `ARG`, `ABS`, `CONJ`, `IM`, `NEG`, `RE` and `SIGN`. It also offers `i`, equivalent to `leftShift` +
  `toolbox`, for inserting the imaginary unit into an expression. When flag 117 selects CHOOSE, a scrolling list appears.

## Applying functions to complex numbers

Many keyboard functions from the chapter on real numbers take complex arguments and return complex values. These include powers, square roots (`squareRoot`), `LN`, the exponential
`e^x`, `LOG`, `10^x`, `SIN`, `COS`, `TAN`, `ASIN`, `ACOS` and `ATAN`. The MTH menu also offers hyperbolic functions
and their inverses, plus the special functions `GAMMA`, `PSI` and `Psi`. Two details matter here.

- With complex arguments, trigonometric functions and their inverses no longer treat the arguments as angles. The current angle unit has no effect on these functions.
- `EXPM` and `LNP1` do not support complex arguments. `GAMMA`, `PSI` and `Psi` accept them.

## DROITE and the equation of a line through two points

The function `DROITE` takes two complex numbers representing points and returns the equation `y = a + bx` of the line through them. For the line through
`A(5,-3)` and `B(6,2)`, use `DROITE(5−3i, 6+2i)` in ALG. Find `DROITE` in the command catalog
(catalog key `‚N`). Use `EVAL` to simplify the result by evaluating ANS(1).

## Worked example

This example finds the magnitude and argument of `3.5−1.2i` in RPN. Select rectangular coordinates and radians (RAD) first.

```
leftShift subtract three decimal five     → open `(` and enter the real part
rightShift space one decimal two negate   → insert a comma and enter -1.2
enter                                     → accept `)` and put (3.5,-1.2) on the stack
enter                                     → duplicate the complex number
leftShift divide                          → ABS returns 3.7. Record this reading.
backspace rightShift divide               → drop the magnitude, then apply ARG to the original number
```

After each sequence of keystrokes, use `read_display_text` to check the screen. Confirm the exact keys for parentheses and the comma with
`get_capabilities().keys` before entering them. Use the calculator's reading for the `ABS` magnitude. The example reports `3.7`, in agreement with
`r=3.7` in the manual. In RAD, the argument reads −0.330297354829 radians. The source omits the minus sign. Confirm both readings before using `on` to cancel any pending input.

## Cautions and common pitfalls

- The calculator always stores complex numbers in rectangular (Cartesian) coordinates. The current coordinate system affects only the display. Automatic conversion to
  polar form applies to real numeric components and excludes strings and algebraic expressions.
- `ABS` gives the absolute value of a real number or the magnitude of a complex number. `ARG` returns an angle in the current unit. First check
  whether the calculator uses radians or degrees. Use `RAD` for radians.
- Flag 117 determines whether CMPLX appears as a scrolling list (CHOOSE boxes, the default) or bottom soft keys (soft MENU). After switching back, press
  `enter` twice to return. MTH/CMPLX and CYLIN/RECT/DROITE have different menu paths and keys. Check the screen first if unsure.
- Complex arguments to trigonometric functions do not represent angles, so the angle unit has no effect. `EXPM` and `LNP1` do not support complex numbers.
- Key names are case-sensitive. Use `get_capabilities().keys` as the reference. After each sequence of keystrokes, check `read_display_text`.
  Use `cancel` on error. Before a new calculation, press `on` once. If the calculator is off, press `on` once to turn it on first.
