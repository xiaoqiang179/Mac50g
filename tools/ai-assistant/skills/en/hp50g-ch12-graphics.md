---
name: hp50g-ch12-graphics
description: "Function plots, plotting windows, Plot settings, zoom and trace, polar, parametric, and sequence plots, and graphics applications."
whenToUse: "For plotting functions, setting the plotting window, or reading information from a graph"
---

# Graphics

## Scope and applications

The HP 50g plots Cartesian functions y=f(x), polar curves r=f(θ), parametric curves x=x(t)/y=y(t), conics, histograms, bar charts, scatter plots, and several types of three-dimensional surfaces (Fast3D, Wireframe, Ps-Contour, Y-Slice, Gridmap, and Pr-Surface). It also plots numerical solutions of first-order differential equations (Diff Eq), regions satisfying inequalities (Truth), and slope fields (Slopefield). Use this chapter to plot a function, set the viewing window, or read coordinates, roots, slopes, or areas from a graph.

Plotting has three setup steps. Use PLOT SETUP to select the plot type and independent variable → PLOT-FUNCTION to enter the functions → PLOT WINDOW to set the viewing range → `@ERASE` `@DRAW` to draw → add labels, trace the curve, or use the FCN/EDIT/ZOOM menus to examine the graph as needed. A plot can be stored on the stack as a graphics object. Start with `get_status`. If `shutdown=true`, press `on` to turn the calculator on. Before each new operation, press `on` once to return to the main screen. Check the display and softkeys with `read_display_text` after each sequence of keystrokes. Report the calculator's readback and use `cancel` on error.

## Six plotting shortcuts (leftShift + soft1…soft6)

Combine the left shift key with the top row of soft menu keys (F1–F6). The letters A–F in the manual correspond to the yellow ALPHA letters A–F on F1–F6. For example, “„ô(D)” in the manual means `leftShift`+`soft4`. Press `leftShift` first and then the corresponding softkey. In RPN mode, hold the two keys down together.

| Screen or action | Keys | Purpose | Letter |
| --- | --- | --- | --- |
| PLOT SETUP | `leftShift` `soft4` | Select the plot type TYPE and independent variable INDEP | D |
| PLOT-FUNCTION | `leftShift` `soft1` | Enter or edit a function to plot (Y1(X)=…) | A |
| PLOT WINDOW | `leftShift` `soft2` | Set the horizontal and vertical viewing ranges | B |
| Draw GRAPH | `leftShift` `soft3` | Draw immediately using PPAR and the current functions, overlaying the previous graph | C |
| TABLE SETUP | `leftShift` `soft5` | Set the starting value and increment for a function table | E |
| TABLE | `leftShift` `soft6` | Display a table of function values | F |

Pressing `leftShift`+`soft3` (GRAPH) immediately draws over the existing graph. To replace the graph, use the `@ERASE` and `@DRAW` softkeys in the plotting windows.

## Plot types available through @CHOOS in PLOT SETUP

TYPE defaults to Function. Press `@CHOOS` to open the drop-down menu, browse with `up`/`down`, and select with `@OK`. The choices are Function (y=f(x)), Polar (r=f(θ)), Parametric (x=x(t)/y=y(t)), Diff Eq (solution of the first-order differential equation Y'(T)=F(T,Y)), Conic (conic sections), Truth (regions satisfying inequalities), Histogram/Bar/Scatter (histograms, bar charts, and scatter plots from ΣDAT), Slopefield (slope field for y'=f(x,y)), Fast3D/Wireframe (surfaces z=f(x,y) with a movable view in the former and a fixed, configurable viewpoint in the latter), Ps-Contour (surface contours), Y-Slice (animated z-y slices at fixed x), Gridmap (a grid of the real and imaginary parts of a complex function), and Pr-Surface (parametric surfaces).

## Basic steps for plotting y=f(x)

Consider f(x)=exp(−x²/2)/√(2π). Press `variables` (the J key) to inspect the current directory. If X is already defined, remove it with `PURGE` first. The plot uses X as its independent variable and needs it to be unassigned.

1. Press `leftShift` `soft4` (PLOT SETUP). Confirm TYPE=Function and Indep='X'. Press `next` `@OK` to return. A new variable PPAR (Plot PARameters) appears on the softkeys. Press `rightShift` and its softkey to see its contents, then `backspace` to drop the line.
2. Press `leftShift` `soft1` (PLOT-FUNCTION). Press `@ADD` to open Equation Writer, enter the right-hand side, and press the key that accepts the expression and returns to this window. The manual marks it with a backtick (\`). It is usually `enter`. Check the display to confirm. EQ and Y1 appear on the softkeys. Press `rightShift` and the corresponding softkey to inspect EQ (the function name 'Y1(X)') or Y1 (the program `<< →X '…' >>`).
3. Press `leftShift` `soft2` (PLOT WINDOW). Set H-VIEW, for example from −4 to 4. With the cursor on V-View, press `@AUTO` to generate V-VIEW automatically.
4. Press `@ERASE` followed by `@DRAW` and wait for the calculator to finish plotting.
5. To add labels, press `@EDIT` `next` `@LABEL` `@MENU`. Use `next` and the PICT softkey to restore the first set of graphics menus.
6. To trace the curve, press `@TRACE` `@(X,Y)` and move along the curve with `left`/`right`. The coordinates appear at the bottom of the display. For the function above, y=0.231 at x=1.05 and y=0.134 at x=−1.48. Press `@CANCL` to return to PLOT WINDOW.

## Reading function information from the @)FCN menu

After plotting, press `@)FCN` to open the function menu. Results go onto the stack. Use `@ROOT` to find a root (move the cursor close to it first and look for SIGN REVERSAL), `@ISECT` to find an intersection with the x-axis or between two curves, `@SLOPE` for the tangent slope at a point, `@EXTR` for an extremum, `@AREA` for the area under a curve, and `@SHADE` to shade a region. On the second page (`next`), `@VIEW` briefly displays the plotted equation and `@NEXQ` displays the current function name. Other keys show f(x) at the cursor position, find the tangent equation there (TANL), or plot the derivative. The derivative option plots f and f' together and adds the derivative to the EQ list. To exit, press `@)PICT` (or `next`+PICT), then `@CANCL` for PLOT WINDOW and `next` `@OK` for the main screen.

## PPAR and related variables

- **PPAR** (Plot PARameters) changes with the plot type and window. It contains two ordered pairs for the lower left and upper right corners, the independent variable X, the increment (0 means a step of 1 pixel), the axes' intersection and tick annotations, the plot type (such as FUNCTION), and the y-axis label. The calculator generates PPAR automatically when plotting if it does not already exist.
- **EQ** holds the equation or list of equations to plot. Plotting a derivative adds it automatically. **Y1 / X** are associated with the plotted function. Defining a function with `@ADD` automatically stores it as a UserRPL program in the first variable. X holds the last value sampled for the independent variable during plotting. **TPAR** is created when setting up a function table and stores the start, increment, and other settings. **VPAR** stores volume parameters for three-dimensional plots. **ΣDAT** is the reserved data variable for histograms, bar charts, and scatter plots. Use STOΣ to store the statistical matrix.

## Other plot types

- **Polar.** Choose radians, set TYPE=Polar, enter an expression such as 2*(1-SIN(θ)), and set the independent variable to θ. H-VIEW/V-VIEW control only the viewing scale. The independent variable has its own range. This example draws a cardioid. With `@TRACE` `@(X,Y)`, the bottom line shows the angle θ and the radius r (labeled Y by default).
- **Conic.** Set TYPE=Conic, store the equation or list in EQ, and set Indep='X' and Depnd='Y'. Use `@RESET` to return the lower and upper limits of the independent variable to Default. Set the viewing range, then press `@ERASE` `@DRAW`. Conic plots may omit portions near the left and right extremes of a circle or ellipse.
- **Parametric.** Set TYPE=Parametric and enter the complex expression `X(t)+i*Y(t)` with t as the independent variable. In PLOT WINDOW, set the lower limit, upper limit, and increment for Indep (for example 0, 2, 0.1). Use `@AUTO` to generate the viewing range.
- **Differential equations.** Set TYPE=Diff Eq, enter F(T,Y), set H-Var/V-Var (defaults H-Var:0 and V-Var:1), and set Indep to t. In PLOT WINDOW, set H-VIEW/V-VIEW, Init, Final, and Init-Soln (the initial solution). Leave Step/Tol at their defaults. If a large step makes the curve uneven, reduce Step, for example to 0.1.
- **Truth.** Set TYPE=Truth and enter an inequality or a list of inequalities. Sampling the entire domain point by point is slow. Allow time for the plot to finish. You can also multiply several conditions together in one expression.
- **Bar / Scatter.** Store the data matrix in ΣDAT using STOΣ. Choose TYPE=Bar and select the column in Col:, or choose Scatter and select the X/Y columns in Cols:.
- **Slopefield.** Set TYPE=Slopefield, enter a function of 'Y' such as 'X+Y', and set Indep='X' and Depnd='Y'. Each segment gives the tangent direction at its point.

## Three-dimensional plots and surfaces

- **Fast3D.** Enter z=f(x,y), for example 'X^2+Y^2'. The default window uses X-Left:-1, X-Right:1, Y-Near:-1, Y-Far:1, Z-Low:-1, Z-High:1, Step Indep:10, and Depnd:8. More steps give finer detail but take longer. After plotting, use the arrow keys to change the view and `@EXIT` to finish.
- **Wireframe / Ps-Contour.** Both take z=f(x,y). Wireframe adds the eye coordinates XE/YE/ZE. Change them to move the viewpoint. Ps-Contour plots the projections of contours at constant z and draws relatively slowly.
- **Y-Slice / Gridmap / Pr-Surface.** These display animated slices, a complex function grid, and a parametric surface respectively. Enter a parametric surface as a list of three expressions, for example `{X*SIN(Y),X*COS(Y),X}`. Y-Slice starts animating when the plot is complete. Press `enter` once to stop it.

## Function tables (TABLE)

Press `leftShift` `soft5` (TBLSET) to set the starting value and increment. Enter `start` and `step`, toggle Small Font with `@CHK`, and press `@OK` to return and create TPAR. Press `leftShift` `soft6` (TABLE) to display the table of values (Y1 by default) and scroll with `up`/`down`. The `@ZOOM` menu includes In (multiply the step by 0.5), Out (increase it), Decimal (0.10), Integer (1), and Trig (a step related to π). Use `@BIG` to switch between large and small type and `@DEFN` to show the definition of the independent variable. Press the confirmation key (backtick, usually `enter`) to return to the main screen.

## Interactive drawing (@)EDIT) and zooming (@)ZOOM)

Use the arrow keys in `@EDIT` to position the cursor and draw points, lines, and circles. DOT+/DOT- switch a pixel on or off at the cursor to draw or erase a point. MARK sets a reference point for a line, box, or circle. LINE joins two points and ends when pressed again. TLINE toggles a line from the reference point. BOX draws a rectangle with the two points as opposite corners. CIRCL draws a circle with MARK at its center and the cursor on its circumference. LABEL labels the axes. MENU hides the softkey labels. DEL deletes the graphic between two MARK positions. ERASE clears the window. SUB extracts a portion of the graphic. REPL places the graphics object from the top of the stack at the cursor. PICT copies the current picture to the stack as a graphics object. X,Y copies the cursor's current user coordinates to the stack.

Press `@)ZOOM` to open the interactive zoom menu. Its commands cannot be programmed. Use `@ZFACT` to change the X/Y factors (H-Factor/V-Factor, with optional Recenter on cursor), `@ZIN`/`@ZOUT` to zoom by those factors, `@ZLAST` to restore the preceding window, and `@BOXZ` to enlarge a selected rectangle. Use `@ZDFLT` to redraw with the default ranges (x from −6.5 to 6.5 and y from −3.1 to 3.1) or `@ZAUTO` to adjust the y range automatically for the current x range. Use `@HZIN`/`@HZOUT` and `@VZIN`/`@VZOUT` for horizontal and vertical zoom, `@CNTR` to center on the cursor, `@ZDECI` to round the x interval to decimal increments, `@ZINTG` to set pixel units to user-defined units, `@ZSQR` to maintain a 1:1 scale, and `@ZTRIG` to set x to approximately −3π through +3π for trigonometric plots.

## Worked examples

### Plotting the sine curve y=SIN(X) in ALG mode

Start at the main screen in `RAD` and `ALG`. The default Cartesian coordinates and viewing range are sufficient for a sine plot.

1. Hold `leftShift` and `soft1` together to open `PLOT - FUNCTION`. An empty list should show `No Equ., Press ADD`.
2. Check the softkey labels and press `ADD` (`soft2` by default) to open Equation Writer. Press `sine` and then `variable`. The display shows `Y1(X)=SIN(X)`.
3. Press `enter` to return to the function list and confirm `Y1(X)=SIN(X)`. Press `DRAW` (`soft6` by default) and read the actual LCD.
4. A successful plot shows the axes and a sine curve alternating above and below the axis. The bottom row shows `ZOOM`, `TRACE`, `FCN`, `EDIT`, and `CANCL`.
   If the graph remains on the graphics screen, verify it on the LCD. The stack may still be empty.

### Tracing a graph in RPN mode

Plot y=ln(x) in RPN mode and read its root. Use `get_status` to check that the calculator is on. Press `on` once to return to the main screen and confirm the Function plot type. In the steps below, `soft?` means to use `read_display_text` to locate the current softkey label before pressing the corresponding key from `soft1`–`soft6`.

```
on                        # Return to the main screen
leftShift soft4           # Open PLOT SETUP (D / 2D3D). Check TYPE=Function and Indep='X' on the display. Select Function with @CHOOS/@OK
leftShift soft1           # Open PLOT-FUNCTION (A / Y=). Use @ADD to enter LN(X), accept with enter, then press @OK for the main screen
leftShift soft2           # Open PLOT WINDOW (B / WIN). Set H-VIEW to -1..10 and press @AUTO in V-View
# Locate @ERASE @DRAW on the display to plot, then use @)FCN @ROOT to put the root 1 on the stack
enter                     # Return to the main screen and check the stack
```

After each sequence of keystrokes, check the window title and softkey labels with `read_display_text`. Finally, use `read_stack` to read level 1. For ln(x) the result should be 1, consistent with “Root: 1” and ln(1)=0. If the result differs from 1, the cursor was too far from the root. Try `@TRACE`, use `left`/`right` to move the cursor near the root, and press `@ROOT` again.

## Precautions and common pitfalls

- All PLOT shortcuts use `leftShift` and a softkey. In RPN mode, hold both keys down together. Pressing `leftShift`+`soft3` (GRAPH) immediately draws over the old graph.
- X is the independent variable. If X is defined in the current directory, use `PURGE` before plotting to avoid a conflict.
- `@AUTO` derives the vertical range from the first function only. When plotting several functions, you may need to adjust V-VIEW manually to see all curves.
- In the function table, repeated `@ZOOM` operations compound. Repeated In operations reduce the step to values such as 0.0125. Use Out/Un-zoom to restore it. The `@)ZOOM` commands are interactive only and cannot be programmed. These commands are distinct from ZFACTOR elsewhere on the calculator.
- Three-dimensional plots (Fast3D/Wireframe/Pr-Surface) create VPAR. Increasing Step Indep/Depnd slows down the plot.
- Key names are case-sensitive. Check `get_capabilities().keys` and verify each sequence of keystrokes with `read_display_text`. Use the calculator's readback as the result. On error, use `cancel`. Press `on` once before starting a new calculation. If the calculator is off, press `on` to turn it on first.
