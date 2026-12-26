---
name: hp50g-ch22-graphics-programs
description: "RPL programs for drawing, overlaying graphics, manipulating graphics objects (GROBs) and working with screen contents."
whenToUse: "When the model needs to manipulate graphics objects, draw or overlay graphics in a program."
---

# Programs for graphics manipulation

## What this chapter covers

This chapter shows how to **manipulate graphics objects (GROBs) in a program**, including drawing, overlays, annotations and handling screen contents. Chapter 12 uses built-in forms to create graphs interactively. Here you write graphics commands in RPL to supplement numerical results with a function plot, a bar chart of the statistics matrix ΣDAT, an overlay or an animation. Use RPN as in Chapter 21 and set system flag 117 to SOFT MENU to display soft-key labels.

Check `get_status` first. If `shutdown=true`, press `on` once to turn the calculator on. Press `on` once before each new calculation to return to the main screen. Check `read_display_text` after each sequence of keystrokes. Use the calculator's readings from `read_display_text` or `read_stack` for the result. On error, use `cancel` to release the keys.

## Opening the PLOT menu

The PLOT menu groups the plotting commands. The manual starts from MODES/MENU (`„°L@)MODES @)MENU@ @@MENU@`). Notation such as `„°…` refers to a menu opened with a left- or right-shifted combination. Check `get_capabilities().keys` for the exact keys before proceeding. A convenient alternative is to **assign a user function to key C**. Enter the list `{ S << 81.01 MENU >> 13.0 }` on the stack and use `STOKEYS` (`„°L@)MODES @)KEYS @@STOK@`) to assign the executable program to C. Then press `„Ì` (a combination using `~`) followed by `C` to open PLOT. To invoke a user-defined key, you must first press `„Ì` (on the same key as `~`). Use `@RCLKE` / `@RCLK` to read the stored key definitions. The default is just `{S}`. Press `L` to advance to the next page of a multilevel soft-key menu.

## Two-dimensional plot parameters in the PPAR menu

From PLOT, press `@PPAR`. The commands in this submenu write to the variable PPAR, which has the form `{ (xmin, ymin) (xmax, ymax) indep res axes ptype depend }`.

- `INDEP` / `DEPND` specify the independent and dependent variable names and optional ranges. The respective defaults are `'X'` and `'Y'`. Accepted inputs include a name `'Vel'`, a list such as `{ Vel }`, `{ Vel 0 20 }` or `{ 0 20 }`, or two numbers `0 20`.
- `XRNG` / `YRNG` set the x and y axis ranges. Enter the minimum and maximum. The default x range is −6.5…6.5 and the default y range is −3.1…3.2.
- `RES` sets the resolution, the interval between successive values of the independent variable. Use a real number in user units or a binary integer in pixels with a `#` prefix, such as `#10`.
- `CENTR` moves the plot center to the specified point `(x,y)` or accepts a single x value.
- `SCALE` / `SCALEW` / `SCALEH` control the scale in user units per tick and let you zoom. SCALE takes two numbers, xscale and yscale. SCALEW multiplies the horizontal scale and SCALEH multiplies the vertical scale.
- `ATICK` sets the axis tick marks. Supply a real number x, a list of two real numbers `{x y}`, a binary integer `#n` or a list of two binary integers `{#n #m}`.
- `AXES` accepts a center `(x,y)` or a list `{(x,y) atick "x-label" "y-label"}` and writes the fifth parameter of PPAR.
- `@INFO` (or `‚@PPAR`) displays the current PPAR settings, including Indep/Depnd, Xrng/Yrng and Res. Use `RESET` to restore defaults.

## Two-dimensional plot types and labeling soft keys

- `@PTYPE` lists the soft keys for Function, Conic, Polar, Parametric, Truth and Diff Eq. When editing a program, press a soft key to insert the corresponding function call.
- `@LABEL` labels the axes with the variable names from PPAR and the minimum and maximum values of each axis.
- `@AUTO` scales two-dimensional plots automatically according to the plot type. FUNCTION samples EQ. CONIC matches the y scale to the x scale. POLAR/PARAMETRIC sample x and y over the independent variable. TRUTH has no automatic scaling. For BAR/HISTOGRAM, ΣDAT determines an x range of 0…n+1. For SCATTER, the independent and dependent variables in ΣDAT determine the ranges. AUTO has no effect on three-dimensional plots.
- `@INFO` shows the current plot parameters. It is available only interactively and cannot be programmed.
- `@EQ` refers to EQ, a reserved system variable that holds the equation or solution to plot. The `EQ` soft key lists the current contents of that variable.
- `@ERASE` / `@DRAX` / `@DRAW` clear the graphics window, draw the visible axes and draw the plot defined by PPAR, respectively.

## Three-dimensional plots in the VPAR menu

In PLOT, `@3D` contains the `PTYPE` and `VPAR` submenus and the `EQ` variable. The 3D PTYPE choices are Slopefield, Wireframe, YSlice, Ps-Contour, Gridmap and Pr-Surface. VPAR (Volume PARameters) describes the plotting volume as a parallelepiped. The VPAR variable has the form `{xleft, xright, ynear, yfar, zlow, zhigh, xmin, xmax, ymin, ymax, xeye, yeye, zeye, xstep, ystep}`.

- `XVOL` / `YVOL` / `ZVOL` take minimum and maximum values for each dimension of the viewing volume. All three default to −1…1.
- `XXRNG` / `YYRNG` set the minimum and maximum x and y values for generating z=f(x,y). The defaults match XVOL/YVOL.
- `EYEPT` takes x, y and z coordinates for the viewpoint. Changing the viewpoint gives different views of the three-dimensional plot.
- `NUMX` / `NUMY` set the number of grid points or steps along each direction.
- `@INFO` displays the viewing volume, viewpoint and related settings. Use `RESET` to restore defaults.

## Statistical plots in the STAT menu

The `@STAT` submenu of PLOT handles statistical plots using primarily the matrix ΣDAT.

- `@PTYPE` offers Bar, Histogram and Scatter.
- `@DATA` manages ΣDAT. Use `Σ+` / `Σ-` to add or remove rows of data and `CLΣ` to clear ΣDAT.
- In `@ΣPAR`, use `XCOL` / `YCOL` to select the x and y columns. Use `MODL` to select a fitting model (`@!MODL` offers Linear/Log/Exp/Power/Best). Use `RESET` to restore defaults. The format of ΣPAR is `{ x-column y-column slope intercept model }`.

The `@FLAG` options in PLOT are interactive only. Use `AXES` to show the axes, `CNCT` to connect consecutive points and `SIMU` to draw several plots simultaneously on the same axes.

## Generating plots in a program

Set up EQ as needed. For all plots except those based on ΣDAT, store the expression or function reference in EQ. Load PPAR, PPAR+ΣPAR or PPAR+VPAR, then call the **function named for the plot type**. The choices are `FUNCTION`, `CONIC`, `POLAR`, `PARAMETRIC`, `TRUTH`, `DIFFEQ`, `BAR`, `HISTOGRAM`, `SCATTER`, `SLOPE`, `WIREFRAME`, `YSLICE`, `PCONTOUR`, `GRIDMAP` and `PARSURFACE`. A program can begin with `{PPAR EQ} PURGE` to clear the old values. Store the equation with `STEQ` or directly with `'…' STEQ`. After `DRAW`, end with `PICTURE` to bring the graphics screen back to the stack. The interactive and programmed procedures follow the same sequence. Select PTYPE → store the expression in EQ (use `'X(t)+iY(t)'` for PARAMETRIC) → specify the independent and dependent variables and ranges → set AXES with the list `{ center atick x-label y-label }` → use `ERASE`, `DRAX`, `LABEL` and `DRAW` for a complete plot with axes and labels.

## Drawing commands in the PICT menu

A program can draw directly with commands from the PICT menu (`„°L@PICT@`). They act on the graphics window, whose x and y ranges are set by PPAR.

- `PICT` is a special variable that holds the current graphics window. Leave its name unquoted. It accepts only graphics objects.
- `PDIM` takes two coordinate pairs `(xmin,ymin)(xmax,ymax)` or two binary integers `#w #h` and blanks PICT. The coordinate pairs change the user coordinate ranges in PPAR. The form `#w #h` changes the pixel dimensions. PICT has a minimum size of 131×64 pixels and a maximum width of 2048 pixels.
- `LINE` / `TLINE` draw a line segment between two points specified in user or pixel coordinates. TLINE toggles each pixel along the path. Use `BOX` with two opposite corners to draw a box. Use `ARC` with center `(x,y)`, radius r and start and end angles θ1 and θ2 to draw an arc.
- `PIX?` / `PIXON` / `PIXOFF` test whether a pixel is on, turn it on or turn it off, respectively. Supply a point `(x,y)` or `{#n #m}`.
- `PVIEW` displays PICT with the given point at the upper left. An empty list centers the image. To activate the graphics cursor or graphics menu, use `PICTURE`.
- `PX→C` / `C→PX` convert between pixel coordinates `{#n #m}` and user coordinates `(x,y)`.

## Pixel coordinates

The standard screen measures 131×64 pixels. The upper-left pixel `{#0 #0}` corresponds to user coordinates `(xmin, ymax)` and the lower-right pixel `{#82h #3Fh}` corresponds to `(xmax, ymin)`. Use `SIZE` to read the width of a graphics object (GROB) on stack level 2 and its height on level 1.

## Animation with ANIMATE

Put several images on the stack and use `ANIMATE` (menu `„°L@)GROB L @ANIMA`) to display them in sequence. Use `PICT RCL` to put each generated image on the stack. With n images on levels n…1, run `n ANIMATE`. The more general form is `n-graphs { n {#X #Y} delay rep } ANIMATE`. Here `{#X #Y}` gives the lower-right pixel coordinates of the display region, delay is the time in seconds between successive images and rep is the repeat count. To save the frames as a list, use a command such as `11 {…} →LIST`. Unpack the list with `OBJ→` and use `ANIMATE` to replay it. Use `REVLIST +` to play forward and then backward. Press `$` to stop the animation and `ƒ` to discard the count left on level 1.

## Graphics objects (GROBs)

A GROB (GRaphics OBject) represents an image pixel by pixel as a bitmap of 0s and 1s. To convert a plot, use `PICT RCL` to put the current image on the stack, then `→GROB` (menu `„°L@)GROB @→GROB`). The size argument is `0/1` for small objects, `2` for medium and `3` for large. You can also convert equations or strings such as `'X^2+3'` or `"SINE FUNCTION"` into GROBs to annotate plots. The GROB menu includes the following additional commands.

- `BLANK #n #m` creates a blank graphics object with the given pixel width and height, much like PDIM.
- `GOR` overlays grob1 on grob2 or PICT, combining overlapping pixels with OR. The command `GXOR` uses XOR instead. If PICT replaces grob2, neither command returns a result. Use `PICT RCL` or `PICTURE` to retrieve the result on the stack for viewing.
- `→LCD` displays the specified GROB starting at the upper-left corner of the screen. Use `LCD→` to capture the stack and menu display as a 131×64 GROB.
- `SIZE` returns the GROB's width on level 2 and height on level 1.

## Worked example (RPN) — Plot a function

Plot Y=√r interactively, with r as the independent variable and s as the dependent variable, then add axes and labels. This example uses the user-defined C key described above. Confirm RPN mode, press `on` once to return to the main screen and use `„Ì C` once to open PLOT. Then follow these steps.

```
@PTYPE @FUNCT                     # Select the FUNCTION plot type
[left/right Shift to open the quote] sqrt r [close quote] enter → [store key] @EQ   # Store '√r' in EQ
@PPAR
~r enter @INDEP                    # Set r as the independent variable
~s enter @DEPND                    # Set s as the dependent variable
one negate [decimal] enter one decimal zero enter @XRNG   # Set the x range
one negate [decimal] enter one decimal five enter @YRNG   # Set the y range
{ (0,0) {.4 .2} "Rs" "Sr" } enter @AXES   # Set the axis origin, ticks and labels
@PLOT @ERASE @DRAX [L] @LABEL [L] @DRAW   # Clear the screen, draw the axes, add labels and draw the plot
```

After each sequence of keystrokes, use `read_display_text` to check the menu items and soft-key labels. When the plot is complete, use `@INFO` to check Xrng/Yrng/Res in PPAR against your settings. Use the ranges actually displayed. With `read_stack`, read `EQ` at level 1 and expect `'√r'`. Before using a `„°…` menu combination, quote key or soft key, confirm the exact key names with `get_capabilities().keys`. Check what the calculator returns before continuing. Never present a mental calculation as device output. To do this programmatically, put the same commands in a program, append `PICTURE` and store it in a variable such as `PLOT1`. Press `J` and the corresponding soft key to run it.

## Notes and common pitfalls

- Define and activate the user key before using it to open PLOT. The key definition list is `{ S << 81.01 MENU >> 13.0 }`. To invoke it, press `„Ì` first (on the same key as `~`). Never assume a built-in PLOT shortcut exists.
- `@INFO` is interactive only and cannot be programmed. The `@AUTO` command has no effect on three-dimensional plots or TRUTH plots.
- `CENTR` sets the center. Use `SCALE`/`SCALEW`/`SCALEH` to zoom. The argument to `SCALE` is in user units per tick, while `SCALEW`/`SCALEH` multiply the existing scale. Keep the two forms distinct. The default ranges are −6.5…6.5 for x and −3.1…3.2 for y. In VPAR, XVOL/YVOL/ZVOL each default to −1…1.
- Leave the variable name `PICT` unquoted and store only graphics objects in it. With `PDIM`, use `(xmin,ymin)(xmax,ymax)` to change the user coordinate range or `#w #h` to change only the pixel dimensions.
- When `GOR`/`GXOR` target PICT, they return no result. Retrieve it with `PICT RCL` or `PICTURE`.
- VPAR for 3D plots and ΣPAR for statistical 2D plots each have a distinct format. Plots based on ΣDAT require ΣPAR (x/y columns, slope, intercept and model) and can omit EQ.
- At the end of a plotting program, use `PICTURE` to bring the graphics screen back to the stack. Otherwise the result may be unavailable for viewing or retrieval. Use `@EO`/`@CANCL` or the appropriate exit keys to finish plotting and return to the normal display.
- Key names are case-sensitive. Check `get_capabilities().keys`, verify the screen with `read_display_text` after each sequence of keystrokes and use `cancel` on error. Press `on` once before a new calculation. If the calculator is off, press `on` once first to turn it on.
