---
name: hp50g-ch09-vectors
description: "Entering vectors, dot and cross products, norms, normalization, vector arithmetic and geometric applications."
whenToUse: "Working with vectors or computing dot products, cross products or norms"
---

# Vectors

## What this chapter covers and when to use it

This chapter covers entering and manipulating vectors on the HP 50g. A vector can be a mathematical row or column array of two or more elements, such as `[1, -3, 5, 2]`. In physics, two- and three-dimensional vectors such as `A = [Ax, Ay, Az]` represent position, velocity, acceleration, force, torque, angular momentum and other quantities. Topics include entering vectors, storing, retrieving and separating their components, finding dot products, cross products and norms, and switching between rectangular, cylindrical and spherical coordinates. Geometric examples cover resultant forces, angles between vectors, moments of forces and equations of planes.

Check the calculator before starting. If `get_status` reports `shutdown=true`, press `on` once to turn it on. Before each new calculation, press `on` once to return home. Check `read_display_text` after each sequence of keystrokes. Use the calculator's actual readings (`read_display_text` / `read_stack`). On error, use `cancel` to release keys.

## Entering vectors

The first method is direct stack entry. Use the key combination for the opening bracket `[`. Enter the components one at a time, separating them with commas (a `rightShift` combination) or spaces. Use commas in ALG. RPN accepts commas or spaces. Press `enter` when finished. The calculator displays the elements separated by spaces. Check the exact keys for brackets and commas with `get_capabilities().keys`. Read the display first if unsure.

The second method uses Matrix Writer (a `leftShift` combination, menu item `MTRW`). Its grid resembles a spreadsheet. For a vector, fill in just the top row. The first soft-key page includes `@EDIT`, `@VEC`, `@GO→` and `@GO↓`. The second includes `@+ROW`, `@-ROW`, `@+COL`, `@-COL`, `@→STK` and `@GOTO`. Keep `@VEC` and `@GO→` selected to create a vector. Otherwise you may create a one-row matrix with several columns. Selecting `@GO↓` fills a single column down multiple rows. Press `enter` after each component and `enter` twice at the end to close the editor.

The third method uses `→ARRY` from the function catalog (`leftShift` + catalog key) or the `PRG/TYPE` menu. In RPN, push n elements in the desired order, then push the element count n. Call `→ARRY` to combine those objects into an n-element vector. The first object pushed becomes the first element.

## Storing, retrieving and separating elements

After storing a vector in `A`, use an index `A(i)` to retrieve element i, where i is an integer no greater than the vector length. In ALG, enter `A(3)` directly. In RPN, enter `'A(3)'` and press `enter`. Equation Writer (a `leftShift` combination) also supports expressions containing individual elements.

To change an element, use `PUT` from the command catalog or `PRG/LIST/ELEMENTS`. In ALG, use `PUT(array, position, new value)`. In RPN, store a new value directly in a particular element with `4.5` `enter` `'A(3)'` `enter` `K`. Recall the variable with `rightShift` + its name to verify the change. This direct store raises `Invalid Syntax` in ALG.

Use `SIZE` from the command catalog or `PRG/LIST/ELEMENTS` for the vector length. The function `V→` splits a vector into components. ALG returns a list. RPN pushes the components onto the stack and places the length at the bottom. In RPN, `→V2`/`→V3` construct two- and three-dimensional vectors from levels 1/2 or 1/2/3 respectively.

## Basic vector operations

- Negate a vector with `negate` (the change-sign key) to get `[-A1, -A2, -A3]`.
- For addition and subtraction, use `add` / `subtract`. Different vector lengths raise `Invalid Dimension`.
- For scalar multiplication and division, use `multiply` / `divide`, as in `k·A` and `A/k` (equivalent to `(1/k)·A`).
- Applying `ABS` to a vector gives its norm or magnitude, `|A| = sqrt(Ax²+Ay²+Az²)`. A `leftShift` combination also calls this function directly.

## MTH/VECTOR menu

A `leftShift` combination opens MTH, which contains the `VECTOR` submenu. Common functions include the following.

- `ABS` returns the vector norm (magnitude).
- `DOT` returns the scalar dot product of two equal-length vectors, `A·B = |A||B|cosθ`. Different lengths raise `Invalid Dimension`.
- `CROSS` accepts two 2D vectors, two 3D vectors or a 2D and a 3D vector. A 2D input becomes `[Ax, Ay, 0]`. For two 2D inputs, the result points along the z-axis and has the form `[0, 0, Cz]`. A length other than 2 or 3 raises `Invalid Dimension`.
- `→V` separates a vector into components (a list in ALG, individual stack entries in RPN).
- `→V2` / `→V3` construct two- and three-dimensional vectors from stack values in RPN.
- `RECT` / `CYLIN` / `SPHERE` select rectangular (Cartesian), cylindrical (polar) and spherical coordinates.

## Coordinate systems

The coordinate system determines how the calculator displays and interprets vectors. With `RECT`, the top line shows XYZ and the display uses (x,y,z) components. For example, `[3,2,5]` represents `3i+2j+5k`. With `CYLIN`, the top line shows R∠Z and cylindrical vectors appear as `(r, θ, z)`. With `SPHERE`, the top line shows R∠∠ and spherical coordinates appear as `[ρ, θ, φ]`. For cylindrical or spherical input, prefix each angle component with ∠ (a `~` + `rightShift` combination). In cylindrical mode, integer components still display in Cartesian form because the CAS reserves integers for symbolic work. To force polar conversion, enter real components with decimal points, such as `[2., 3., 5.]`.

## Geometric applications

- **Resultant force** Add the force vectors. The three vectors listed in the source, `[3,5,2]`, `[-2,3,-5]` and `[2,0,3]`, sum to [3,8,0]. The reported result `R = [3,8,-6]` uses [2,0,−3] as the third vector, as in the worked example below.
- **Angle between vectors** Use `θ = ACOS(A·B / (|A||B|))`. Compute DOT, find the norms, divide and take the inverse cosine.
- **Moment of a force** Use `M = CROSS(r, F)` with `|M| = |r||F| sinθ`.
- **Equation of a plane** Given a point P0 and a normal vector N, enter `N·(P−P0) = 0` and apply `EXPAND` to obtain the equation.

## Converting between row vectors, column vectors and lists

Enter a column vector with nested brackets, such as `[[1.2],[2.5],[3.2]]`. RPN conversions use `OBJ→` (split an object), `→LIST` (build a list), `→ARRY` (build a vector or matrix) and `DROP` (remove an element, equivalent to the `delete` key). Combine steps in a UserRPL program and store it in a variable, for example `RXC = << OBJ→ 1 + →ARRY >>` for row-to-column conversion. The command catalog also offers `AXL` to convert a vector or matrix to a list. For row ↔ column conversion, use `OBJ→`+`→ARRY`. For list ↔ vector conversion, use `OBJ→`+`→LIST`/`AXL`.

## Worked example

To find a resultant force in RPN, confirm RPN mode and press `on` once to return to the home screen. Then follow this sequence.

```
leftShift multiply three space five space two enter
leftShift multiply two negate space three space five negate enter
leftShift multiply two space zero space three negate enter
add
add
```

After each sequence of keystrokes, use `read_display_text` to check the display. The first two entries should show `[3. 5. 2.]` and `[-2. 3. -5.]` respectively. After the two final `add` operations, the expected top of the stack is `[3. 8. -6.]`, the resultant `R = 3i+8j−6k`. Confirm the actual bracket keys with `get_capabilities().keys` before starting. Use the calculator's reading without substituting mental arithmetic. Once you have checked the result, press `on` once to prepare for another calculation if needed.

For a dot product, cross product or norm, use `DOT`, `CROSS` or `ABS` directly. In MTH/VECTOR, choose the corresponding function with `soft1`–`soft6`.

## Cautions and common pitfalls

- A vector and a one-row matrix are different objects. With `@VEC` cleared, Matrix Writer creates a matrix.
- Addition, subtraction and dot products require equal lengths. A mismatch raises `Invalid Dimension`.
- Cross products accept only vectors of length 2 or 3. Other lengths raise `Invalid Dimension`.
- The current coordinate system governs the default display. In cylindrical or spherical mode, only real components convert to the selected form. Integer components remain Cartesian.
- In ALG, storing directly in an element raises `Invalid Syntax`. Use `PUT` to change an element.
- For cross products, a 2D vector becomes `[Ax, Ay, 0]`. The cross product of two 2D vectors lies along the z-axis.
- Key names are case-sensitive. Consult `get_capabilities().keys`. Check `read_display_text` after each sequence of keystrokes, use `cancel` on error and press `on` once before a new calculation.
