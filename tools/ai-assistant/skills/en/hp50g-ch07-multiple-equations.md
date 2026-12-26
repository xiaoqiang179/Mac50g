---
name: hp50g-ch07-multiple-equations
description: "Systems of equations, including linear systems with multiple unknowns, matrix methods and workflows for simultaneous equations."
whenToUse: "Solving several equations, systems of equations or linear systems"
---

# Solving multiple equations

Science and engineering problems often require several unknowns to satisfy multiple equations at once. The calculator offers three approaches. Use `SOLVE` for systems that can be written as polynomial or rational equations, `MSLV` for simultaneous numerical solutions, or the multiple equation solver MES to solve related equations one at a time. The matrix and linear algebra chapter covers linear systems and matrix methods in detail (`LINSOLVE`, see Chapter 11). Those methods are outside the scope of this chapter.

Choose a method according to the problem. If the unknowns occur as algebraic terms and the system reduces to polynomial or rational form, use `SOLVE` with the CAS set to Exact for an analytical solution. For a numerical approximation to a nonlinear system or one with transcendental terms, use `MSLV` with initial guesses. For related equations that can be solved one unknown at a time, use MES. The sections below explain each method.

## Solving systems of rational equations with SOLVE

- **Scope and prerequisites** Use this method only for equations that can be written in polynomial or rational algebraic form. Set the CAS to **Exact** and supply the equation vector followed by the variable vector. More complex expressions take longer to solve.
- **Input** Enter the equations as a vector, such as `['x=x0+v0*COS(θ0)*t' 'y=y0+v0*SIN(θ0)*t-g*t^2/2']`, and the variables to solve for as another vector, such as `['t' 'y0']`. For temporary storage, put the equation vector in a variable such as `A2` and the variable vector in another such as `A1`. Recall them in that order.
- **Execution** In the `S.SLV` menu, select `SOLVE`. The menu may require a key combination such as `rightShift` plus a soft key. Confirm the shortcut on the display or in the command catalog. The result is a list such as `{'t=...' 'y0=...'}`.
- **Separating the results** Use `μ` to remove the outer wrapper and extract the vector from the list. Use `OBJ→` to place the individual equations on the stack.
- **Limitations** The unknowns must occur as algebraic terms. For an unknown inside a trigonometric or transcendental term, such as `θ0`, `SOLVE` generally cannot solve the system directly. Use `MSLV` or solve one unknown at a time with MES.
- **Combining equations** In the manual's thick-walled cylinder stress example, Equation Writer stores the common terms of the two equations as `T1` and `T2`. The example combines them by addition and subtraction using entries such as `J@@T1@@` `/` `J@@T2@@`. Use `→ARRY` (in the `‚N` command catalog) to form a vector of both expressions, then run `SOLVE`. The result often contains a vector inside a list, `{[...]}`. Use `μ` to remove the list wrapper and `OBJ→` to split the vector.

## Solving a system numerically with MSLV

- **Location** `MSLV` is the last item in `NUM.SLV` (opened with `‚Ï` in the manual). It gives numerical solutions without requiring Exact mode.
- **Three arguments** Push them in this order. ① An equation vector such as `[SIN(X)+Y, X+SIN(Y)=1]`. ② A variable vector such as `[X,Y]`. ③ An initial guess vector such as `[0,0]`. Choose guesses close to the expected solution. Poor guesses can prevent convergence or lead to another solution.
- **ALG mode** In help, press `@ECHO` to copy the example to the stack and press `` ` `` to run it. Use the down arrow `˜` to open the line editor and see all elements.
- **RPN mode** Push the three arguments in the same order and run `MSLV`.
- **Results and observations** During the solve, the upper left of the display shows current estimates of the unknowns and a convergence criterion that should approach 0. After convergence the calculator returns a numerical solution, such as `X=1.8238, Y=-0.9681` in the help example. The result is often a list of three vectors containing the equations solved, the unknowns and the solution.
- **Advanced example (open-channel inflow)** Create the subdirectory `CHANL`. Define the energy and Manning equations as `EQ1` and `EQ2`. Use `EVAL` (`μ@@EQ1@@` and `μ@@EQ2@@`) to expand them in terms of the original variables. Assign the other variables (for example, H0=5, b=1.5, m=1, n=0.012, S0=0.00001, g=32.2, Cu=1.486). Store the two equations as the vector `EQS`. In `NUM.SLV`, choose `MSLV` to insert the command. Recall `EQS`, enter the variable vector `[y,Q]` and initial guesses `[5,10]`, then press `` ` `` to solve. Use `˜` to view the results in the line editor. The example gives `y≈4.99 ft` and `Q≈20.661 ft³/s`.
- **Angle mode** If the angle unit is not radians, pressing `` ` `` may bring up a prompt. Check the units and press `@@OK@@` to continue.

## Solving one equation at a time with MES

- **How it works** MES maintains a set of related equations. It finds an equation it can solve for one unknown, solves it, then finds another for the next unknown. It continues until all unknowns have values. This sequential process needs enough known values to make progress.
- **Preparation** Create a subdirectory such as `TRIANG`. Store the list of equations in `EQ`. Create a string variable `TITLE` such as `"Triangle Solution"` and a list of variable names `LVARI`. Include every variable in the equations. Their order determines the soft-key layout in MES.
- **Three key commands** Find these in the `‚N` command catalog. `MINIT` initializes the variables in `EQ`. `MITM` takes the title from stack level 2 and the variable list from level 1. It displays the title at the top of the window and the variables on the bottom soft keys in list order. `MSOLVR` starts MES and waits for input. The command order is `MINIT` → `MITM` → `MSOLVR`. Have `TITLE` and `LVARI` on the stack in that order before MITM.
- **Operation** To assign a known quantity, type the value and press its soft key. For example, `3[ a ]` displays `a:3` at the upper left. To solve for an unknown, use `rightShift` (`„` in the manual) with its soft key, for example `„[α]`. The calculator displays "Solving for α" and then the result. Press `L` for the next soft-key page. Use `„[ A ]` to find the area, `„@@ALL@@` to solve for all unknowns at once and `‚@@ALL@@` to inspect the solutions. Successful solves report `Zero` or `Sign Reversal`.
- **Exiting** Press `$` to return to the MES display and `J` to leave MES for the normal screen. MES creates a parameter variable `Mpar` containing binary `Library Data` that the editor cannot read. Before changing data sets, use `J` to reopen the solver (for example, `J @TRISO` or `J@SOLVE`) and clear the old data so previous solutions do not carry over.
- **Launching from a program** Store `<< DEG MINIT TITLE LVARI MITM MSOLVR >>` in `TRISOL` for one-key access via `@TRISO`. A separate program containing `MSGBOX` can provide an `INFO` button.
- **Triangle example** Enter the law of sines, law of cosines, the 180° sum of the interior angles and Heron's formula for area. Examples include a=3,b=4,c=5 → α=36.8699°, β=53.1301°, γ=90°, A=6 and a=5,b=3,c=5 → α=72.5424°, β=34.9152°, γ=72.5424°, A=7.1545.
- **Polar-coordinate example** Create the subdirectory `POLC`. Store `SOLVEP` (the program `<< PEQ STEQ MINIT NAME LIST MITM MSOLVR >>`), `NAME` (the title string `"vel. & acc. polar coord."`), `LIST` (the variable list) and `PEQ` (the equation list). After entering the known values, use `„[ variable ]` for individual unknowns, `„@ALL!` to solve for all of them or `‚@ALL!` to list the solutions. For example, r=2.5, rD=0.5, rDD=1.5, θD=2.3, θDD=-6.5 → vr=0.500, vθ=5.750, v=5.7717, ar=-14.725, aθ=-13.95, a=20.2837.

## Worked example (solving a right triangle with MES)

This example assumes that `EQ`/`TITLE`/`LVARI` have already been set up as above and that `<< DEG MINIT TITLE LVARI MITM MSOLVR >>` is stored in `TRISOL`.

For a right triangle with a=3, b=4, c=5, use the following `press_keys` sequence to enter the values and solve for the angles with their soft keys.

```
on          # return to the home screen and clear any pending entry
rightShift soft ...   # start @TRISO and enter MES (check soft-key positions on screen)
three  softA         # a=3
four   softB         # b=4
five   softC         # c=5
rightShift softα     # solve for α
rightShift softβ     # solve for β
rightShift softγ     # solve for γ
```
The positions of `softA/softB/softC/softα/softβ/softγ` follow the `LVARI` order `{a b c α β γ A s}`. Check the actual display for the active labels.

- **Verification** Immediately after each solve, check `read_display_text`. The upper left should first show assignments such as `a:3`…, then "Solving for α…" during the solve, followed by a result such as `α: 36.8698976458`. Use `read_stack` to confirm the top of the stack. Once all three angles are available, press `+` twice. The expected `read_stack` result is 180°, the sum of the interior angles. Move to the area page (`L`), use `rightShift softA` to find the area and check `read_stack` for `A: 6`.
- **Use the calculator's readings.** The values α=36.8699°, β=53.1301°, γ=90° and A=6 are expectations from the manual. Confirm actual results with `read_display_text`/`read_stack`.

## Cautions and common pitfalls

- Before `SOLVE`, set the CAS to **Exact**. Otherwise the analytical solution may be missing or incomplete.
- `SOLVE` usually fails when unknowns appear in transcendental terms such as angles, exponents or logarithms. Use `MSLV` or MES in those cases.
- `MSLV` solves numerically and needs initial guesses. Poor guesses can prevent convergence or lead to another solution. Watch for the convergence criterion to approach 0.
- MSLV/SOLVE often return nested structures such as vectors inside a list. Use `μ` to unwrap the list and `OBJ→` to split a vector, or press `˜` (down arrow) to view the complete result in the line editor.
- Match the angle mode to the problem. Set **DEG** first for the triangle MES exercises. If MSLV prompts about a mode mismatch, select `OK` to continue.
- MES solves sequentially. Too few known values or too many unknowns can prevent further progress.
- When changing data sets in MES, reopen the solver to clear the previous data. Otherwise earlier solutions may carry over. Use `cancel` on error and `on` to return home if necessary.
