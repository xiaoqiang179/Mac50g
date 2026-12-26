---
name: hp50g-ch27-equation-library
description: "Browsing, selecting and solving equations in the built-in Equation Library."
whenToUse: "When the model needs to find a formula in the library and solve it using known values."
---
# The Equation Library

The calculator's built-in **Equation Library** contains more than 300 equations grouped under **15 technical topics** and **more than 100 problem titles**.
Follow the path topic → problem title → equation to load the selected equation into the calculator's solver.
Assign values to known quantities, give initial guesses for unknowns and solve. The library covers common science and engineering problems
in mechanics, electricity, fluids, optics, heat transfer, solid-state devices and other fields. Appendix M of the manual lists all problem titles and equations.

> The examples assume **RPN** mode with **flag `-117` set**. Set this flag when using the numerical solver with Equation Library equations.
> The Equation Library consists of **two libraries on port 2 (226 and 227)**. It appears in APPS only when both are installed.
> If “Equation Library” is missing from APPS, the libraries are not installed. You can delete them like ordinary user libraries.
> Before deletion, back them up to a PC with the HP 48/49 Connectivity Kit so you can reinstall them later. See Chapter 26 for removal instructions.

## Opening the Equation Library

Press `apps` (the APPS key) to open the applications menu. Select “Equation Library”, press the `EQLIB` soft key in the EQ LIBRARY menu, then press
`EQNLI` to open the library. Use `read_display_text` to check the actual soft-key positions. With flag `-117` set, APPS may appear
as a soft-key menu instead of a drop-down list. In that case, use the corresponding `soft*` keys.

In the Equation Library, first select `SI` (metric), `ENGL` (English units) and `UNITS` (include or omit units) as appropriate. Together these options determine
the **unit system** and **whether units are included** when variables are created. Follow the prompts to highlight a topic and then a problem title. Press `enter` to select each one.

## Solving a problem with the Equation Library

1. Press `apps` → select Equation Library → `EQLIB` → `EQNLI`.
2. Set the unit options with the `SI` / `ENGL` / `UNITS` soft keys.
3. Highlight the desired **topic** (for example, Fluids) and press `enter`.
4. Highlight the desired **problem title** (for example, Pressure at Depth) and press `enter`.
5. The first equation for that problem appears. Press `NXEQ` to see subsequent equations.
6. Press the `SOLV` soft key to leave the catalog and open the solver.
7. For each known quantity, enter its value and press the corresponding **variable soft key** to store it. If the variable is hidden, press `next` (`L`) to show more.
8. Optionally, enter an **initial guess** for an unknown in the same way you would store a known value. A good guess can speed up convergence or guide the solver toward a particular solution.
9. To solve for one variable, press `leftShift` and its soft key. To solve for all undefined variables in the selected problem at once, press
   `leftShift` and the `ALL` soft key.

When you press `SOLV`, the calculator stores a **single equation** in `EQ` or **multiple equations** in `EQ` and `Mpar`.
The variable `Mpar` is reserved for the multiple-equation solver. Since `EQ` and `Mpar` are ordinary directory variables, each directory can hold its own copies.
The calculator creates missing variables and initializes them to zero. Your SI/English and units on/off settings determine the units, unless an existing variable already has dimensionally compatible units.
The calculator then starts **SOLVR** for a single equation or the **Multiple-Equation Solver** for a system.

## Browsing information in the Equation Library

- **View equations.** Use `EQN` / `NXEQ` to see the **display form** of the current or next equation in EquationWriter format. Press `enter`
  to see the current or next equation as an **algebraic object**. Use `down` to see the next equation and `up` for the preceding one. To see the **computational form**,
  push the current set of equations onto the stack as a **list**. If an equation has a separate computational form, **`*` appears at the upper left** of its display box.
- **Inspect variables and select units.** Press `VARS` to list the names, descriptions and units of the problem variables. Use `L` (`next`) to switch
  between the description and unit lists. Select `SI` / `ENGL` for metric or English units. Use `UNITS` to toggle units on or off.
  Use `PURG` to clear all equation variables for the problem from the current directory. This also resolves conflicts between SI and English units.
- **View the diagram.** Press `PIC` to display a physical diagram of the problem, if available. While it is on screen, press `enter` to save it in graphics memory `PICT`.
  After leaving the Equation Library, use `PICT` / `PICTURE` to view the diagram again.

## Solver menu keys

The variable soft keys work the same way in the single-equation solver (SOLVR) and the Multiple-Equation Solver. The latter uses both black and white menu labels.

- **Store a value.** Press a variable's soft key to store the top stack value in that variable, creating it if needed. If the value has no units, it inherits those of the previous value.
- **Solve.** Press `leftShift` and the variable's soft key. The solver creates the variable if needed, calculates its value and marks it as no longer user-defined.
- **Recall.** Press `rightShift` and the variable's soft key to recall its value to the stack.
- `EXPR=` evaluates the current equation so you can check its left and right sides.
- `NXEQ` moves to the next equation when applicable.
- `ALL` marks all variables as no longer user-defined without assigning specific values. Press `leftShift` + `ALL` to solve for all undefined variables.
- Use `MUSER` (mark as user-defined) and `MCALC` (mark as calculated or no longer user-defined) to set the status of a variable or list of variables on the stack.
  Check the menu for the current labels of these soft keys.

**Reading menu labels.** Black text on white marks a **user-defined value** that stays fixed during this solution. White text on black marks a **value the user has not fixed**,
which the solver can change. A check mark means the variable **participated in the most recent solution** and its value is consistent with the other checked variables.
An unchecked variable may have played no part in the solution and may be inconsistent with it.

## Solving a system with the Multiple-Equation Solver

For a set containing **more than one equation**, the Equation Library automatically starts the Multiple-Equation Solver. It stores the system in `EQ` and makes a copy in `Mpar`.
You can modify `Mpar` only indirectly by running commands. The solver repeatedly looks for an equation with just one unknown and uses a root finder to calculate it.
This continues until the desired variable is known or no further solution is possible. At each step the solver treats only variables with **black labels** as known.

**Error messages.** The message `Bad Guess(es)` indicates missing or inconsistent units. The message `Too Many Unknowns` means the remaining equations each have ≥2 unknowns.
Supply another known value or modify the system. The message `Constant?` may indicate an initial guess that sent the root finder in the wrong direction. Try a guess in the opposite direction.

**Checking the result.** If a result looks wrong, first check that the units match your assumptions. Existing global variables take precedence. Use `PURG` and reset the units,
or enter units explicitly. If units are absent, check that the implied units are compatible across variables and with constants and functions. Where several roots exist, check that the solver found the intended one
and supply an initial guess to guide it. Check variable status (black labels for knowns and white labels for unknowns), whether excess constraints make the equations inconsistent,
and whether the variable participated in the solution (look for the check mark).

## Creating your own system of equations

You can launch the Multiple-Equation Solver with your own equations without browsing the library. Put each equation on the stack → press `next` (`L`, interactive stack) and move the cursor up to the level of the first equation
→ combine the equations into a **list** → use `alpha` to type `EQ`, then press `store` to store the list in `EQ` → `EQLIB` →
`EQLIB` → `MES` → `MINIT` to create `Mpar` and the menu → `MSOLV` to start the solver.

When designing a system, try to **isolate potential unknowns in individual equations**. Avoid systems in which every equation contains two or more unknowns at once. Functions such as `CONST`,
`TDELTA`, `UBASE`, `EXP` and `IFTE` can improve robustness and speed. When equations use `Σ`, `∫`, `∂`, `|`, `QUOTE`,
`APPLY`, `TVROOT` or `CONST`, the solver **may fail to recognize** the variables in those expressions.

To change a system's **title and menu order**, make that system current. Push the new title string, then push a list of variable names in the desired order.
Use `""` for an empty label. Include every original menu variable and no others. Preserve the case of each name. Finally, execute `MINIT`.

## Worked example (RPN) — Solve an equation from the library

This example uses Fluids → Pressure at Depth. Use the problem title and variable names actually displayed.

1. If `get_status().shutdown=true`, press `on` to turn the calculator on. Otherwise, press `on` to return to the main screen.
2. Use `press_keys(["apps"])` to open the applications menu → press `down` as needed to highlight Equation Library, then press `enter` to open it. Press
   `soft*` (`EQLIB`) and `soft*` (`EQNLI`), using `read_display_text` to check the labels at each step.
3. Use `down`/`up` to highlight Fluids, then press `enter`. Highlight Pressure at Depth and press `enter`. Check the title and the first equation displayed.
4. Press the `SOLV` soft key to open the solver. Check the current variable soft-key labels with `read_display_text`.
5. Enter and store known values. For example, enter the depth with `ten` `enter` and press its variable soft key `soft*`. For the unknown pressure, supply an initial guess (for example, `one` `zero`
   `zero` `enter` to store the guess). Then press `leftShift` and the pressure variable's soft key to solve for pressure.
6. Check `read_display_text` to confirm that the variable has been evaluated. Use `read_stack(level=1)` to read the numerical result.

```text
press_keys(["apps"])                         → Open the APPS menu
press_keys(["down","enter"])                 → Highlight and select Equation Library (check its position on screen)
press_keys(["soft1","soft2"])                → Select EQLIB and EQNLI (confirm the labels with read_display_text)
press_keys(["down","enter"])                 → Highlight and select Fluids
press_keys(["down","enter"])                 → Highlight and select Pressure at Depth
press_keys(["soft6"])                        → Start the solver with SOLV
press_keys(["one","zero","zero","enter","soft3"]); press_keys(["leftShift","soft4"])
read_display_text()                          → Check the solved variable
read_stack(level=1)                          → Read the result
```

## Notes and common pitfalls

- Key names are **case-sensitive**. Use `get_capabilities().keys` and check the display with `read_display_text` after each sequence of keystrokes
  before continuing. On error, press `cancel` (`on`) to release the keys. Press `on` once before a new calculation to return to the main screen.
- The **positions of labels change with the menu**, including the variable soft keys and `SOLV`/`ALL`/`PIC`/`EQN`. Always use the actual labels returned by `read_display_text`
  instead of relying on remembered key numbers.
- Before changing SI/English units or turning units on or off, use `PURG` to clear existing global variables for the problem. Otherwise the previous unit system takes precedence and may cause conflicts.
- The solver distinguishes solving and recalling with the prefixes `!` and `...`. Use `leftShift`/`rightShift` respectively with the variable soft key. Take care to choose the correct one.
- An unsuitable initial guess can lead to `Constant?` / `Bad Guess(es)` or convergence to an unwanted root. Try a guess in the opposite direction and solve again.
- A solved value goes onto the stack and creates a variable in the current directory. Use `PURG` after you finish to avoid interference with later calculations.
- The Equation Library appears in APPS only when **both library files are installed**. If they are absent, repeated retries will not fix the problem.
