---
name: hp50g-ch16-differential-equations
description: "Entering and solving ordinary differential equations and initial value problems numerically and with the CAS."
whenToUse: "For solving differential equations and initial value problems"
---
# Differential Equations

This chapter covers **entering**, **solving**, and **checking or plotting** ordinary differential equations (ODEs). It explains how to enter equations containing derivatives, use the CAS to find general and particular solutions, apply Laplace transforms to linear equations with constant coefficients, use the numerical solver for first-order, second-order, and stiff equations, and visualize solutions with slope fields and plots. Use it for equations involving dy/dx, second-order equations with constant coefficients, and initial value problems with conditions such as y(0) and y'(0). Equation entry and simplification often use Equation Writer and the algebra functions in Chapter 5. The numerical and graphical methods draw on the plotting features in Chapter 12.

## Entering differential equations

Include the derivatives in the equation. Two equivalent notations are available. Use `∂x(y(x))` (partial derivative notation) or the **argument indices** `d1`/`d2` preferred by the CAS. The symbol `d1` indicates differentiation with respect to the first argument and `d2` with respect to the second. For example, the second derivative `d2x/dt2` of x=x(t) is `'d1d1x(t)'`, whereas `(dx/dt)^2` is `'d1x(t)^2'`. **Always include the independent variable in the dependent function.** Write `y(x)`. A bare `y` prevents the solver from solving the equation.

- To enter an equation in Equation Writer, press `leftShift`+`one` (Equation Writer, Chapter 5), construct the equation with its derivatives, and send it to the stack.
- For direct stack entry, use `³` to start a quoted algebraic expression or enter it one key at a time. Enter the equals sign `=` with `rightShift`+`negate`. Use alpha mode for letters, `∂`, and Greek variables. Check `get_capabilities().keys` for the actual key names.
- When Textbook display is off, the stack shows `∂x(∂x(u(x)))+…=…` on one line. Press `down` to inspect it in Equation Writer.

## The CALC/DIFF menu for symbolic solutions

Open the DIFFERENTIAL EQNS.. submenu in CALC (the manual shows `„Ö`). Check `get_capabilities().keys` and read the display for the actual key combination. Confirm the menu selection as needed. Four common functions are `DESOLVE` for differential equations, `LDEC` for linear equations or systems with constant coefficients, `LAP` for the Laplace transform, and `ILAP` for the inverse Laplace transform. System flag 117 selects a CHOOSE box or a SOFT menu. Both offer the same functions.

## LDEC for linear ODEs with constant coefficients

`LDEC` gives the general solution of a homogeneous or nonhomogeneous linear ODE of **any order with constant coefficients**. Push two objects, both expressed in the default CAS independent variable (VX, usually `X`).

1. Enter the right-hand side of the equation. Use `zero` for a homogeneous equation or the right-hand expression for a nonhomogeneous equation.
2. Enter the **characteristic equation** of the ODE.

For the homogeneous ODE `d3y/dx3-4·(d2y/dx2)-11·(dy/dx)+30·y=0` in RPN mode, press `zero` `enter`, enter `'X^3-4*X^2-11*X+30'` `enter`, then execute `LDEC` and simplify with `μ`. For the nonhomogeneous equation `…=x^2`, enter `'X^2'` as the first stack entry in place of zero. The solution includes n constants of integration `cC0`…`cC(n-1)`, representing the initial values `f(0)`…`f^(n-1)(0)`. LDEC also solves **linear systems with constant coefficients**. Push the right-hand vector (for example `[0,0]`) and the coefficient matrix. Execute `LDEC` to obtain the solution vector `[x1(t), x2(t)]`. Press `down` to open Matrix Writer and `EDIT` to inspect the components.

## DESOLVE for general differential equations

`DESOLVE` solves certain types of differential equations. It takes the equation and the unknown function and returns a solution when one is available. In RPN mode, try `'d1y(x)+x^2*y(x)=5'` `enter` `'y(x)'` `enter` `DESOLVE`. The call creates a variable `ODETYPE` (softkey `@ODETY`) containing a string such as “1st order linear” or “Linear w/ cst coeff” that describes the type of equation. Press `@ODETY` to view it.

For **initial conditions**, put the equation and conditions together in a vector as the first argument. For example, enter `['d1d1y(t)+5*y(t)=2*COS(t/2)' 'y(0)=6/5' 'd1y(0)=-1/2']` `enter` `'y(t)'` `enter` `DESOLVE`. **Exact fractions** make the problem easier for the solver. Prefer `6/5` to `1.2`. Use `→Q` to convert decimals to fractions (Chapter 5). After solving, press `μ` `μ` to simplify. Use `down` to expand a long result.

## LAP / ILAP for Laplace transforms

Solve a linear ODE in three steps. Transform the equation in f(t) to an algebraic equation in the transform domain, solve for F(s), and apply the inverse transform to recover f(t). Before these ODE examples, set the CAS to Real and Exact and set the default independent variable to `X`.

- `LAP` computes L{f(t)}=F(s). For example, `'EXP(2*X)*SIN(X)'` followed by `LAP` → `1/(SQ(X-2)+1)`. Press `μ` → `1/(X^2-4X+5)`.
- `ILAP` computes the inverse transform F(s)→f(t). For example, `'1/X^3'` followed by `ILAP` `μ` → `X^2/2`. If no closed form is available, as when `SIN(X)` yields an unevaluated `ILAP(SIN(X))`, the example indicates no elementary inverse.
- For the transforms of `1`, enter `one` `enter` `LAP` → `1/X` (L{1}=1/s) or `one` `enter` `ILAP` → `Delta(X)`, representing δ(t). For a constant, `'U0'` `LAP` → `U0/X`.

Useful identities for checking equations include the first derivative L{df/dt}=s·F(s)-f(0), the second derivative L{d^2f/dt^2}=s^2·F(s)-s·f(0)-f'(0), linearity L{a·f+b·g}=a·F+b·G, and the right shift theorem L{f(t-a)}=e^(-as)·F(s). The calculator represents the Heaviside step by `1` and δ(t) by `Delta(X)`. The expression `EXP(-3*X)`, or e^(-3s), is L{δ(t-3)}. Symbols such as `H(X)` and `Delta` serve **only as representations**. The calculator cannot perform further operations on them.

## Verifying a solution with SUBST / EVAL

To check a solution by substitution, use `SUBST` (Chapter 5) to substitute a solution of the form `'y=f(x)'` into the differential equation. Then use `EVAL` to simplify. In RPN mode, push the equation and the solution separately, execute `SUBST`, then `EVAL`. An identity such as `'0=0'` or `'X^2=X^2'` verifies the solution. Some evaluations take about ten seconds.

## Classical special equations

- **Cauchy (Euler) equation.** For `x^2·y''+a·x·y'+b·y=0`, assume `y=x^n` and substitute with `SUBST` to obtain the auxiliary equation `n^2+(a-1)n+b=0`. Two distinct roots → `y=K1·x^n1+K2·x^n2`. A repeated root (b=(1-a)^2/4) → `y=(K1+K2·ln x)·x^n`.
- **Legendre.** `LEGENDRE(n)` in the command catalog or ARITHMETIC/POLYNOMIAL menu gives the Legendre polynomial of order n. For example, `2` `LEGENDRE` → `(3*X^2-1)/2`.
- **Chebyshev.** `TCHEBYCHEFF(n)` in the command catalog gives a polynomial of the first kind for n>0 and of the second kind for n<0. For example, `2` `TCHEBYCHEFF` → `2*X^2-1`.
- **Hermite.** `HERMITE(n)` in the ARITHMETIC/POLYNOMIAL menu gives a Hermite polynomial. For example, `2` `HERMITE` → `4*X^2-2`.
- **Bessel / Laguerre.** These functions are not built in. Truncate the infinite series to a finite sum and use `DEFINE` (`leftShift`+`à`, Chapters 5 and 12) to define a function before evaluating it. For example, define `J(x,n,k)` and then evaluate `J(0.1,3,5)`.

## Numerical and graphical solutions

If an analytical solution is unavailable, use numerical or graphical methods. See Chapter 12 for plotting.

- **First-order numerical solution.** Store the derivative in `EQ`. Press `rightShift`+`seven` (NUM.SLV) to open the numerical solver, use `down` to select the differential equation solver, and press `OK`. Enter the independent and dependent variables and the initial values. For example, for `dV/dt=-1.5*V^(1/2)` with `V(0)=4`, find the value at `t=2`. Press `SOLVE`, wait, and press `EDIT` to read the result (about `0.25`). The fourth-order Runge–Kutta method is built in. To construct a **numerical table**, change `Init`/`Final` for each interval, press `SOLVE` again, and read each result.
- **First-order graphical solution.** In PLOT SETUP (`leftShift`+`ô`), select TYPE `Diff Eq`, enter `F:'EXP(-t^2)'`, `H-VAR:0`, and `V-VAR:1`, and use `t` as the independent variable. In PLOT WINDOW (`leftShift`+`ò`), set the range and `Step`, then press `ERASE` `DRAW`. For a smoother graph, reduce `Step` (for example to 0.1) and redraw. The default names for the horizontal and vertical variables `H-VAR`/`V-VAR` are 0 and 1.
- **Second-order numerical solution.** Write the second-order equation in vector form `w'=Aw`, where `A` is a 2×2 matrix and the initial value is `w=[0,6]`. Open the solver with `rightShift`+`seven`. Enter the vector in `Soln: Init` and press `SOLVE` `EDIT` to read `w(2)`, for example `[.1672…,-.6271…]`.
- **Stiff equations.** Solutions are usually fast. Components with very different rates of change, such as `C·e^(100t)`, can slow down the solver considerably or cause it to stall. On the `SOLVE Y'(T)=F(T,Y)` screen, select `_Stiff`. Enter `∂f/∂y` and `∂f/∂t` (for example `-100` and `100`), then press `SOLVE` for a faster solution.
- **SOLVE/DIFF programming functions.** In RPN mode, use `MENU(74)` to open the SOLVE soft menu. Its `DIFF` submenu includes `RKF`, `RRK`, `RKFSTEP`, `RRKSTEP`, `RKFERR`, and `RSBERR`. For `RKF`, prepare the stack in the order `{equation and variable list}`, `{tolerance step}`, `xfinal`. The solution goes into variable `y`. For `RRK`, also supply `∂f/∂x` and `∂f/∂y`. The commands `RKFSTEP`/`RRKSTEP` provide the next step size that meets the tolerance. The commands `RKFERR`/`RSBERR` give the increment and absolute error. These functions are useful in programs and leave variables `x` and `y` in the directory.

## Fourier series and transforms

`FOURIER` in the DERIV submenu of CALC gives the coefficients `cn` of a complex Fourier series. Before calling it, store the period T in the CAS variable `PERIOD` under {HOME CASDIR}. Combine the coefficients with summation (Σ) to construct a finite Fourier series for evaluation or plotting. This chapter limits its treatment of the Fourier sine, cosine, and full transforms and the FFT to definitions and integral expressions. Use integration and plotting to work through them. The FFT and inverse FFT are available in `MTH/FFT` (`@ΣDAT FFT`). The number of data points must be a power of 2.

## Worked example of solving `dy/dx + x^2·y(x) = 5` in RPN mode

If `get_status().shutdown=true`, press `on` to turn the calculator on. Confirm RPN mode. To switch modes, press `mode` (H) → `@CHOOS` to select RPN → `@OK`.

The following sequence uses alpha entry or the command catalog for letters, `∂`/`d1`, and related symbols. Enter `=` with `rightShift`+`negate`. Check `get_capabilities().keys` for the exact key names.

```text
press_keys(["on"])
press_keys(["rightShift"])                        # Open CAS/algebraic entry or use ³ to start quoted input
press_keys([... "d1y(x)+x^2*y(x)" ...])            # Enter the left-hand side of 'd1y(x)+x^2*y(x)=5'
press_keys(["rightShift","negate"])                # Enter '='
press_keys(["five"])                               # Enter '5'
press_keys(["enter"])                              # Push 'd1y(x)+x^2*y(x)=5' onto the stack
press_keys(["rightShift"])                         # Enter 'y(x)' in quotes
press_keys([... "y(x)" ...])
press_keys(["enter"])
press_keys(["soft1"])                              # Confirm the DESOLVE softkey position with read_display_text
read_display_text()                                # Check that the equation and unknown function are on the stack
read_stack(level=1)                                # Read the solution, an expression containing INT/EXP
```

The solution is an expression containing `INT`, `EXP`, and the constant of integration `cC0`. Press `down` or open Equation Writer to see it in full. After the call, `@ODETY` appears in the softkey area. Check its position on the display and press it to read the type string “1st order linear”.

## Precautions and common pitfalls

- Key names are case-sensitive. The authoritative list is `get_capabilities().keys`. Examples include `rightShift`, `leftShift`, `negate`, `multiply`, `enter`, `soft1`–`soft6`, `up`/`down`/`left`/`right`, `cancel`, and `on`. Check `read_display_text` after every sequence of keystrokes. If the display is blank or unfamiliar, press `on` once and read it again. Use `cancel` to release the keys after an error or a stuck key. Press `on` before each new calculation to return to the main screen. If the calculator is off, press `on` to power it up first.
- Include the independent variable in the dependent function, as in `y(x)` or `u(t)`. In `d1y(x)`, omitting `(x)` is a common reason the solver cannot find a solution.
- Before LAP/ILAP and LDEC, set the CAS to Real and Exact and the default independent variable to `X`. Both L{·} and L^(-1){·} give functions of `X`. Keep it distinct from the original independent variable `t`.
- Use **exact fractions** (`6/5`, `-1/2`) for initial conditions. Converting decimals to fractions with `→Q` can simplify the solution.
- `H(X)` and `Delta(X)` are symbolic representations. LAP/ILAP/LDEC cannot process them further directly. Apply the chapter's theorems by hand, for example L{1}=1/s or the right shift theorem e^(-as)·F(s).
- ODETYPE, the output constants `cC0`… from LDEC, and the `x`/`y`/`EQ` variables left by DIFF functions are written to the directory. Remove them with `PURGE` when finished to prevent interference with subsequent calculations.
- The first screen shows only part of a long expression, such as a vector solution or one with several constants of integration. Use `down`/Equation Writer to expand the expression and check it in full before drawing a conclusion.
- Use only actual calculator readback for the result. Never present a mental calculation as readback. System flag 117 and firmware versions can affect menu items and softkey locations. Check the menu if unsure.
