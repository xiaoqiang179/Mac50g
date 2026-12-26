---
name: hp50g-ch06-single-equations
description: "Solving a single equation numerically with Root/Solve, choosing the unknown, setting an initial guess, and checking the result."
whenToUse: "Solving one equation, finding roots or locating a zero numerically"
---
# Solution to single equations

The calculator offers two approaches to a **single equation f(X) = 0**. **Symbolic solving** finds exact or analytical solutions to algebraic, rational
and polynomial equations. **Numerical solving** finds numerical roots of algebraic or transcendental equations with numerical coefficients.
Both solvers use the `seven` key. Press `leftShift`+`seven` for the symbolic solver S.SLV or `rightShift`+`seven`
for the numerical solver NUM.SLV. Later chapters cover differential equations, linear systems with multiple variables and simultaneous equations.

> This chapter covers single equations only. Before trying the exercises, set the CAS to
> Complex (see Chapter 2). Otherwise the solver may discard complex roots.

## Symbolic solving (S.SLV)

Press `leftShift`+`seven` to open S.SLV. The following functions apply directly to single equations.

- `ISOL(Equation, variable)` **isolates** the specified variable to give its solution. The first argument may be
  an expression or an equation (equality). In ALG, supply the equation followed by the variable, separated by a comma. In RPN, push the expression,
  push the variable and then run ISOL.
- `SOLVE` has the same syntax as ISOL and can also solve a system of polynomial equations. It returns `{ }` when there is no solution. If the output exceeds the screen
  width, press `down` to open the line editor and see the complete result.
- `SOLVEVX` solves for the default CAS variable VX, usually the X entered with `variable`. The equation must reduce to a rational expression.
  Fractions or transcendental expressions that cannot be reduced this way are outside its scope.
- `ZEROS` finds the **zeros or roots** of a polynomial without displaying their multiplicities. Supply the polynomial expression followed by the variable name.
- To enter the equals sign `=` in an equation, press `rightShift`+`negate`. Apart from ISOL, the functions above have entries in CAS help
  (HELP). Open the menu to check them as needed.

These functions give **symbolic solutions for rational and polynomial equations**. For equations with only numerical coefficients or no closed-form solution, use
the numerical solver below.

### Worked example (solving X²−4＝0 with SOLVEVX in ALG)

At the `ALG` home screen with `X` as the default CAS variable, pass the polynomial on the left side to `SOLVEVX` to find its zeros.

1. Hold `leftShift` and press `seven` to open `S.SLV MENU`. Release Shift and check the display.
2. With item 1 highlighted, press `down` four times to select item 5, `SOLVEVX`. Press `enter`. The input line should show `SOLVEVX(`.
3. Press `variable`, `power`, `two`, `subtract` and `four` in order, then `enter`.
4. The LCD on the actual ROM showed the solution set `{X=−2 X=2}` at level 1. If the display cuts off the line horizontally, use `read_stack` or expand the display to verify both roots.

## Numerical solving (NUM.SLV)

Press `rightShift`+`seven` to open the drop-down menu. Common entries include 1. Solve equation… (one equation), 3. Solve poly…
(polynomials) and 5. Solve finance… (financial calculations). Later chapters cover differential equations, linear systems and MSLV for multiple equations.

The calculator **puts solved values on the stack** for later use. Opening some applications also **creates variables** in the current directory.

### Solve poly…

“Solve poly…” can (1) find the roots of a polynomial equation, (2) generate coefficients from known roots and (3) generate an algebraic polynomial in X.
Enter coefficients in descending powers as a vector `[an,an-1,…,a1,a0]`. For example, to solve `3s^4+2s^3-s+1=0`, enter `[3,2,0,-1,1]`.
Use `leftShift`+`multiply` (`[`/`]`) to enter a vector and `rightShift`+`space` (`,`) between elements. Use `negate` for a minus sign.
Press the `SOLVE` soft key. For long results, press `down` to see the full output in the line editor.

- Complex roots appear as ordered pairs, real part first and imaginary part second. For example, `(0.432,-0.389)` represents `0.432-0.389i`.
- For a polynomial with real coefficients, each nonreal root occurs with its conjugate. A real polynomial of odd degree therefore has at least one real root.
- To generate real coefficients from roots that include complex values, enter the complex roots in **conjugate pairs**. A single unpaired complex root produces complex coefficients.
- To generate an expression, enter coefficients or roots and press the `SYMB` soft key. The result uses the default variable X, as in `'X^3+5*X^2+-2*X+4'`.
  Use `EXPAND` to expand a product (`'(X-1)*(X-3)*(X+2)*(X-1)'` → `'X^4+-3*X^3+-3*X^2+11*X-6'`).

### Solve finance…

Financial calculations use the **time value of money** (TVM). Press `leftShift`+`nine` (FINANCE) for direct access. The quantities include PV (present value),
FV (future value), n (number of periods), I%YR (annual interest rate), P/YR (periods per year, commonly 12/24/52), PMT (payment per period) and
payment timing (End/Begin). Enter the known values, highlight the unknown and press `SOLVE`. Use `AMOR` to inspect amortization (principal, interest and balance).
Press `down` to skip the unknown. Changing an initial value or setting payment timing to Begin can change the result. The first use creates directory variables
such as N, I%YR, PV, PMT, PYR and FV. Use `PURGE` to remove them together (supply a list of names in ALG or push the names before PURGE in RPN).

## Solving for one unknown with “Solve equation…”

The main task in this chapter is solving an equation in **one variable**, including nonlinear algebraic and transcendental equations.

Follow these steps.

1. Store the equation in `EQ`. Use `STEQ` from the command catalog (in RPN, enter the quoted equation and then run STEQ),
   or open the solver and press the `EDIT` soft key in the EQ field to enter the equation directly. The editor supplies a pair of single quotes.
2. Press `rightShift`+`seven` to open NUM.SLV and select “1. Solve equation…”. The input form contains a field for
   every variable in the equation stored in EQ.
3. Enter a value for each variable except the unknown. **Highlight the field to solve for** and press `SOLVE`.
4. The solver first looks for an interval where the function changes sign, indicating a possible root, and then converges numerically. **The initial guess in the unknown field determines which
   root the solver approaches.** A blank field defaults to 0. To look for another root, change the guess and solve again. The calculator copies the result to the stack.

## SOLVE soft menu

A separate SOLVE soft menu is also available through `MENU(74)` or by holding `rightShift`+`seven`. Check the actual menu
to confirm the shortcut. SOLVE contains the following submenus.

- **ROOT** The function `ROOT(equation, variable, guess)` takes the equation at RPN level 3, the variable name at level 2 and the initial guess at level 1.
  An example is `ROOT('TAN(θ)=θ','θ',5)`. The `EQ` soft key recalls the contents of EQ (RCEQ).
- **SOLVR** Solve the current equation in EQ using the soft keys. Assign numbers to the listed variables first (for example, `ten [t]`), then solve for the unknown with
  `[ t ]`. Use `EXPR=` to check both sides of the expression. This works for equations with multiple variables and for systems solved one equation at a time. Use `NEXQ`
  to switch equations. An initial guess with a unit retains that unit. The form `{ number }` removes the unit. Units in the expression must be
  consistent or the calculator reports an error.
- **POLY** Use `PROOT` to find roots from coefficients in descending powers (`[1,-5,6]`→`[2,3]`), `PCOEF` to generate coefficients from a root vector
  (`[-1,2,2,1,0]`→`[1,-4,3,4,-4,0]`), and `PEVAL` to evaluate a coefficient vector at x0 (`[2,3,-1,2]` and `2`→`28`).
- **SYS** handles linear systems (see Chapter 11). **DIFFE** solves differential equations numerically (see Chapter 16).
- **TVM** solves time-value-of-money problems. `TVMROOT('N')` returns the value of that variable. `AMORT(n)` gives principal, interest and balance. Select `BEG`
  for payments at the start of each period. Otherwise payments occur at the end.

## Worked example (solving `X^2 − 125 = 0` numerically in ALG)

1. Press `on`. If `get_status().shutdown=true`, press `on` to turn the calculator on first. Confirm ALG mode.
2. Press `rightShift` `seven` to open the NUM.SLV drop-down menu. Check the soft-key labels with `read_display_text` and use the appropriate soft key to select
   “1. Solve equation…”.
3. If EQ is undefined, the EQ field starts highlighted. Press the `EDIT` soft key to begin editing. The editor supplies single quotes. Enter
   `variable` `power` `two` `subtract` `one` `two` `five` `rightShift` `negate` `zero`
   (giving `X^2-125=0`). Use `down`/`right` to reach the X field, enter an initial guess such as `ten` and press the `SOLVE` soft key.
4. Check that `read_display_text` shows `X: <value>`. The solved value also goes onto the stack. Retrieve it with `read_stack(1)`.

```text
press_keys(["rightShift","seven"])                 → open NUM.SLV
press_keys([... "variable","power","two", ...])    → enter X^2-125=0
press_keys(["soft6"])                              → SOLVE (confirm the soft-key label with read_display_text)
read_display_text()                                → check the result for X
read_stack(level=1)                                → read the solved value
```

## Cautions and common pitfalls

- Key names are **case-sensitive**. Check `get_capabilities().keys`. After each sequence of keystrokes, use `read_display_text`
  to verify the display before proceeding. On error, release keys with `cancel`. Press `on` once to return home before a new calculation.
- Enter `=` in an equation with `rightShift`+`negate`. Use this specific key combination.
- The symbolic functions handle only **rational or polynomial** equations. If the equation cannot be reduced for symbolic solving, switch to the numerical solver.
- In numerical solving, **the initial guess determines which root the solver approaches**. If several roots exist, change the guess in the unknown field and solve again for another solution.
- Floating-point rounding may leave small nonzero digits at the end of a numerical result, such as a balance of `0.000316`. This is normal.
- For long results or vectors of complex roots, press `down` to open the line editor and inspect the entire output beyond the first screen.
- The calculator pushes solved values onto the stack and creates corresponding variables in the directory. Use `PURGE` after use to prevent interference with later calculations.
