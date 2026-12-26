---
name: hp50g-ch13-calculus
description: "Numerical and symbolic calculus with the CAS, including derivatives, definite and indefinite integrals, limits, series, sums, and the differentiation and integration menus."
whenToUse: "For derivatives, integrals, limits, and series summation"
---
# Calculus Applications

This chapter covers limits, differentiation (including the ∂ symbol and the chain rule), antiderivatives and indefinite integrals,
definite integrals, infinite series, and Taylor and Maclaurin expansions. Most of these functions are in the **CALC menu**.
Results depend on RPN/ALG entry and the CAS settings. Use this chapter to find a limit, differentiate or integrate an expression,
expand a series, or investigate intervals of increase and decrease, extrema, domains, and sign tables. For symbolic results, rely on the actual calculator readback.

Plotting a function and analyzing its derivatives also involves the graphics screen and the FCN menu. This chapter covers only the derivative analysis options there.
For differential equations (CALC submenu 3) see Chapter 16. For vector analysis see Chapter 15.

## CALC menu
- **Access.** Press `leftShift`+`four` (the manual's „Ö, the 4 key) to open CALC. Check the key assignments in `get_capabilities().keys`.
  If this opens another menu, inspect the menu or search in the `CAT` command catalog (`rightShift`+`symbolic`).
- The first four entries are submenus. They cover ① derivatives and integrals (DERIV&INTEG), ② limits and series (LIMITS & SERIES), ③ differential equations
  (Chapter 16), and ④ graphics (Chapter 12). Entries ⑤ **DERVX** and ⑥ **INTVX** differentiate and integrate directly with respect to the default CAS variable.
- To begin from the usual starting screen, press `on` once. Check `read_display_text` after each sequence of keystrokes before proceeding.

## Limits with the lim function
- Supply the expression and the point at which to take the limit. In ALG mode, write `lim(f(x),x=a)`. In RPN mode, push the function, then the expression
  `'x=a'`, and execute `lim`. Search the `CAT` command catalog (`rightShift`+`symbolic`) for `lim` or use CALC item ②, `LIMITS & SERIES`.
- Enter infinity with `„è` (left shift on the 0 key). For a limit as x tends to infinity, use `x=∞`.
- For a one-sided limit, append `+0` to the value for a right-hand limit or `-0` for a left-hand limit. For example, `lim(x-1, x=1+0)` approaches 1 from the right.
- `LIMITS & SERIES` also contains `DIVPC` (divide two polynomials and expand the quotient as a series), `TAYLR0`, `TAYLR`, `SERIES`, and other functions.

## Worked example of a limit in RPN mode

Verified with ROM 2.15 in RPN mode with `R=`. The example evaluates `lim (SIN(X)-X)/X^3` as X→0.

1. Press `quote` for algebraic entry. Use `leftShift`+`subtract` to insert parentheses `()` with the cursor inside. Press `sine variable right subtract variable right divide variable power three`. The display should show `(SIN(X)-X)/X^3`. Press `enter` to put it on the stack. In `read_stack(level=1)`, the `formula` field should be `(SIN(X)-X)/X^3`.
2. To enter the limit point, press `quote variable`, hold `rightShift` and press `negate` to enter `=`, then press `zero enter`. The result of `read_stack(level=1)` should be `X=0`.
3. Press `leftShift`+`four` to open `CALC MENU` → `down` to select `2. LIMITS & SERIES...` → `enter` → locate `2. liM` in the menu. Select it with `down` and press `enter` (or `two` and the confirmation key).
4. The display should show the exact result `-1/6`. The value from `read_stack(level=1)` now decodes to `-1/6`.

## Derivatives (DERIV / DERVX / ∂)
- **DERIV(f, variable)** takes an expression and a variable name to differentiate with respect to any specified variable. **DERVX(f)** takes only the expression and uses the default CAS variable
  VX (usually `X`). Both are in `CALC/DERIV&INTEG`. DERVX is also available directly as item ⑤ of CALC.
- **The ∂ symbol.** Use `‚¿` (the T key) to enter a derivative on the stack or in Equation Writer (EQW). Follow ∂ with the independent variable and enclose the function
  in parentheses, as in `d(sin(r),r)`. In EQW, `‚¿` inserts ∂/∂(…) with the cursor in the denominator. Enter the variable, use `™` to move inside the parentheses,
  and enter the function. Move up four times with `—` to select the whole expression, then press `@EVAL`.
- Although ∂ conventionally denotes a partial derivative, the calculator uses the same symbol for ordinary and partial derivatives. Distinguish them when transcribing the result on paper.
- The chain rule is `d{f[g(x)]}/dx = (df/dg)·(dg/dx)`. The calculator uses `d1` (shown as d1 on the home screen) for a first derivative
  when the independent variable is explicit.
- When differentiating an equation, DERIV and ∂ retain the equals sign. DERVX moves all terms to the left and drops the equals sign, with =0 understood.
- For higher derivatives, repeat differentiation on the result. For example, differentiate once and then differentiate that result to obtain the second derivative.

## Antiderivatives and indefinite integrals (INT / INTVX / RISCH / SIGMA / SIGMAVX)
- An indefinite integral has the form `∫f(x)dx = F(x)+C`, where C is a constant. Use `INT` with an expression, a variable name, and an evaluation point. Use `RISCH`
  with an expression and any variable name. `SIGMA` takes an arbitrary variable for integrands involving integer-valued functions such as factorials. `INTVX` takes only the expression and uses VX.
  `SIGMAVX` also uses VX and handles integer-valued functions. All are in `CALC/DERIV&INTEG`. INTVX is also item ⑥ of CALC.
- The source describes the SIGMA/SIGMAVX output as a “discrete derivative.” It is meaningful only at integers, for example with integrands containing factorials (`!`).
- **Integration by parts.** `IBP(u(X)*v'(X), v(X))` returns the two terms `u(X)*v(X)` and `-v(X)*u'(X)` on the right of the integration-by-parts formula.
  Handle the remaining integration separately. As a shortcut for evaluating endpoints, `PREVAL(f(x),a,b)` returns `f(b)-f(a)` directly, taking x to be VX.
- For partial fractions, `PARTFRAC` (Chapter 5) splits a complicated fraction into simpler fractions. The chapter example uses this decomposition before integrating term by term.

## Definite integrals
- The definite integral is `∫ₐᵇf(x)dx = F(b)-F(a)`. To evaluate four stack arguments directly, use **`rightShift`+`tangent`** (the `∫` command).
  Be careful with `leftShift`+`tangent`, which enters `ATAN(`. The integral command immediately consumes the top four stack objects. Prepare them in order from the lower limit to the upper limit,
  the integrand, and the integration variable. You can use stack operations in ALG or RPN mode. Fewer than four arguments produce `Too Few Arguments`.
- You can also find the antiderivative with `INTVX`/`INT` and apply `PREVAL(f,a,b)` to evaluate it at the limits. In EQW, `‚Á` inserts an integral template
  with placeholders for the lower limit, upper limit, integrand, and integration variable, in that order.
- If `X` has a numerical assignment, `variable`+`enter` returns its value. Use `quote`+`variable`+`enter` to push the symbol `'X'`.
  If necessary, use `PURGE` in the TOOL menu to remove the old `X` variable.
- **Step-by-step evaluation.** Enable Step/Step in CAS MODES (Chapter 1). Press `@EVAL` to work through intermediate steps such as the chain rule, rationalization, and simplification
  until another evaluation leaves the expression unchanged.

## Infinite series and Taylor / Maclaurin expansions
- An infinite series has the form `Σ n=0..∞ h(n)(x−a)ⁿ`, where the coefficient h(n) depends on the exponent n. The Taylor expansion at x=x₀ is `f(x)=Σ f⁽ⁿ⁾(x₀)/n!·(x−x₀)ⁿ`.
  For x₀=0 this is the Maclaurin series. In practice a Taylor polynomial P_k(x) of order k usually serves as the approximation. The remainder R_k(x) is of order `O(h^(k+1))`.
  When h=x−x₀ is small, additional terms generally reduce the remainder.
- **TAYLR0** (also written TAYLOR0 in the manual) gives a Maclaurin expansion of an expression in VX about X=0. The highest and lowest powers differ by 4.
  Find it in `CALC/LIMITS & SERIES`. **TAYLR(f(x−a),x,k)** gives a Taylor expansion of order k about a for any variable x.
- **SERIES** takes the function f(x), the variable name for a Maclaurin expansion or `'variable=value'` for the Taylor expansion point, and the order.
  It returns **two objects**. The first is a list of 4 items, ① the two-sided limit at the expansion point, ② an equivalent expression near a, ③ the Taylor polynomial, and ④ the order of the remainder.
  The second gives h=x−a when the second input is `'x=a'`. RPN mode is convenient for this much output. Press `ƒ` to drop level 1
  and `μ` to unpack the list for inspection.

## Graphs and derivative analysis in the FCN menu
On the graphics screen, the `FCN` menu analyzes y=f(x) with **SLOPE** (tangent slope), **EXTR** (extrema), **F'** (derivative),
and **TANL** (tangent equation). For y=TAN(X), use `„ô` to open PLOT SETUP, set TYPE to FUNCTION, enter `'TAN(X)'`, set the independent variable
to `X`, and press `@@OK@@`. Press `„ò` to open PLOT. Set H-VIEW to −2..2 and V-VIEW to −5..5, then press `@ERASE@DRAW`. Use `@TRACE@(X,Y)@` to position the cursor.
Press `@FCN@ @SLOPE` for the slope (about 4.45 in the example) and `@TANL` to find the tangent equation and plot it on the same graph. The slope and tangent go onto the stack.

## Function analysis (DOMAIN / TABVAL / SIGNTAB / TABVAR)
- **DOMAIN** (command catalog `CAT`, `rightShift`+`symbolic`) gives the **domain** as a set of numbers with annotations. `+` means defined, and `?` means undefined.
- **TABVAL(f(X), {a,b})** (command catalog or the GRAPH submenu of CALC) returns input values and the corresponding function values for the specified domain list.
- **SIGNTAB(f)** (command catalog `CAT`, `rightShift`+`symbolic`) gives a **sign table** over the domain. For example, TAN(X) is negative on −π/2..0 and positive on 0..π/2.
  The table may omit information outside the principal domain.
- **TABVAR(f(VX))** (command catalog or the GRAPH submenu of CALC) returns a **table of variations**. In RPN mode, level 3 contains the function, level 2 contains two lists
  (changes in the independent variable and increases or decreases in the dependent variable), and level 1 contains a **graphics object** showing how to compute the table. Use `˜` to expand it, `$` to restore the view,
  and `ƒ` to drop one level at a time. In the chapter example, `Y=X³-4X²-11X+30` increases on X∈(−∞,−1), has a maximum of 36 at X=−1, decreases to a minimum of −400/27 at X=11/3, and then increases toward +∞.

## Using derivatives to find extrema
Stationary points satisfy f'(x)=0. At a stationary point, f''(x)<0 indicates a local maximum and f''(x)>0 a local minimum. Compare interval endpoints separately.
For `X³-4X²-11X+30`, differentiating and solving f'(x)=0 gives stationary points x=11/3 and x=−1. Since f''(11/3)=14>0, the first is a minimum. Since f''(−1)=−14<0, the second is a maximum.
The comparison f(−1)>f(11/3) confirms their relative values.

## Worked example of differentiating `X³-4X²-11X+30` with DERVX in RPN mode
1. Get the authoritative key names from `get_capabilities`. Use `get_status` to check that the calculator is on. If `shutdown=true`, press `on` first.
2. Press `on` once to return to the main screen and clear any unfinished entry or open menu.
3. Put the function to differentiate on the stack. In RPN mode, enclose it in single quotes. For example, enter the algebraic object `'X^3-4*X^2-11*X+30'`. For the letter `X`, the power symbol `^`,
   single quotes, and other keys, check `get_capabilities().keys`, then press `enter`.
4. Open CALC with `press_keys(["leftShift","four"])`. Use `read_display_text` to confirm the menu and choose item ⑤, **DERVX**.
   In a CHOOSE box, use `down`/`ok` to locate and confirm the selection.
5. Check the result with `read_display_text`. The value from `read_stack(level=1)` should be `'3*X^2-8*X-11'`. Report only the result read from the calculator.
   Never substitute a mental calculation. If the result differs, use `cancel` to release the keys and start again at step 3.

```
press_keys(["on"])
press_keys(["'", "X", "power", "three", "subtract", ...])   # Function to differentiate. Check key names in get_capabilities
press_keys(["leftShift", "four"])                            # CALC menu
read_display_text()   # Check the menu labels and locate 5. DERVX
press_keys(["softN", ...])                                   # Use the actual labels from read_display_text
read_stack(level=1)   # Expected '3*X^2-8*X-11'
```

## Worked example of differentiating X² with DERVX in ALG mode

From the `ALG` main screen, with `X` as the default CAS variable, you can differentiate without changing modes.

1. Hold `leftShift` and press `four` to open `CALC MENU`. Release Shift and read the display.
2. With the first item `DERIV. & INTEG.` highlighted, press `down` four times to reach item 5, `DERVX`, and press `enter`. The entry line should show `DERVX(`.
3. Press `variable`, `power`, and `two` to enter `X^2`. Press `enter` to evaluate. For another expression containing parentheses, check the entry line first as well.
4. The actual LCD showed `X·2`, equivalent to `2*X`. When reading level 1, use the decoded algebraic object if available.

## Worked example of a definite integral with stack arguments in ALG mode

Verified with ROM 2.15 in `ALG` and exact mode `R=`. The example integrates `X^4*(1-X)^4/(1+X^2)` from 0 to 1.

1. Check `get_status`. If the calculator is off, press `on` first. Read the header and confirm `ALG` and `R=`.
2. Make sure `X` is symbolic. If `variable`+`enter` returns a number, use `quote`+`variable`+`enter` to push `'X'`.
   Open `toolbox` and press `soft5` (PURGE) to remove the old `X` variable. Pressing `variable`+`enter` again should give `'X'`.
3. Clear the stack (`soft6` = CLEAR). Enter the integration limits with `zero` `enter` and `one` `enter`. From bottom to top the stack is `0, 1`.
4. Build the integrand with stack operations, then push the integration variable.
   - `variable` `enter` → `'X'`, `four` `enter`, `power` → `X^4`.
   - `one` `enter`, `variable` `enter`, `subtract`, `four` `enter`, `power` → `(1-X)^4`,
     `multiply` → `X^4*(1-X)^4`.
   - `one` `enter`, `variable` `enter`, `two` `enter`, `power`, `add` → `1+X^2`,
     `divide` → `X^4*(1-X)^4/(1+X^2)`.
   - `variable` `enter` pushes `'X'`. The four entries are `0, 1, integrand, 'X'`.
5. Hold `rightShift`, press `tangent`, and release. The exact result read back was `-(7·π−22)/7` (equivalent to `22/7−π`).
   The formula in `read_stack(level=1)` was `-((7*π-22)/7)`.
6. For an optional numerical check, press `enter` again to duplicate the result. Press `rightShift`+`enter` to change the header from `R=` to `R~`.
   Press `evaluate` to obtain `1.26448927143E-3`. Use `rightShift`+`enter` to return to `R=` and `DROP` in the STACK menu
   to remove the copy. The `rightShift`+`enter` combination toggles exact and approximate modes. It does not directly convert the top object to a number.

## Precautions and common pitfalls
- Enter **infinity** with `„è` (shift on the 0 key). Remember to append `+0`/`-0` for one-sided limits.
- In RPN mode, enclose expressions to differentiate or integrate in single quotes. Otherwise the calculator may interpret letters as numerical values or variable references.
- In RPN mode, **enter the arguments before choosing the function**. This applies to lim, DERIV, INT, IBP, SERIES, and others. Reversing the argument order can give unexpected results.
- DERVX uses only the default CAS variable VX. To differentiate with respect to another variable, supply its name to DERIV. Distinguish ordinary and partial derivatives when reading ∂.
- SIGMA/SIGMAVX give meaningful results only for integers (discrete derivatives). The source lists INVX/SIGMAVX as accepting only expressions in VX.
- For definite integrals with units, **the lower limit's unit carries through to the result**. The upper limit must have a matching unit or the integral remains unevaluated. The integrand may also have units.
  If both have units, the usual integration rules combine them. In EXACT mode, the calculator may ask to switch to Approx for quantities with units, and the display format may change.
- SERIES produces two objects and a large amount of output. Use RPN mode and `μ` to unpack the list. Inspect more than the first screen.
- System flag 117 determines whether a menu appears as a CHOOSE box or softkeys along the bottom. Both are normal. Confirm unfamiliar labels or key locations in the menu first.
  The left and right Shift symbols „/‚ in the manual may differ between editions.
- One result in a table of variations is a **graphics object**. Use `˜` to expand it, `$` to restore the view, and `ƒ` to drop the object. Keep it distinct from the list.
- Check `read_display_text` after each sequence of keystrokes. Use the calculator's readback as the result. On error, use `cancel`.
  Before each new calculation, press `on` once. If the calculator is off, press `on` to turn it on first.
