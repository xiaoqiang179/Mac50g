---
name: hp50g-ch10-matrices
description: "Creating, editing, storing and retrieving matrices, displaying rows and columns, managing matrix variables and performing basic operations."
whenToUse: "Entering or editing matrices or managing matrix variables"
---

# Creating and manipulating matrices

## What this chapter covers and when to use it

This chapter covers creating matrices and working with their elements on the HP 50g. A matrix is a rectangular array of objects arranged in rows and columns. A matrix with n rows and m columns has n×m elements, with `aij` denoting the element in row i, column j. When m=n the matrix is square, and the elements `aii` form its main diagonal. Topics include entry in Matrix Writer or directly on the stack, storing, retrieving and separating elements, functions for generating constant, identity, random, Vandermonde and Hilbert matrices, column and row operations, and storing and recalling matrix variables such as A.

Check the calculator before starting. If `get_status` reports `shutdown=true`, press `on` once to turn it on. Before each new calculation, press `on` once to return home. Check `read_display_text` after each sequence of keystrokes. Use the calculator's actual readings (`read_display_text` / `read_stack`). On error, release keys with `cancel`.

## Entering matrices

**Method 1. Matrix Writer** The shortcut verified on the actual ROM is `leftShift`+`quote` (key legend `MTRW`). Another route is `apps`→`eight`→`soft6`. The bottom row shows `EDIT | VEC | ←WID | WID→ | GO→ | GO↓`. Press `soft2` to toggle VEC and `soft5`/`soft6` to select `GO→`/`GO↓`. Enter one cell at a time, using `negate` and `decimal` as needed. Press `enter` to commit the cell. **Do not assume the cursor advances after entry.** Move explicitly with the arrows. Press `right` for the next column in the same row. To start a new row, press `down` and then `left` (number of columns − 1) times to reach the first cell. A reliable pattern for repeated entry is `value enter right value enter right ...`. After the last value in each row, press `enter` and skip `right`. Use `down` followed by the required number of `left` presses. After committing the final element, press `enter` once more to send the matrix to the stack. If the editor still shows the active grid, press `enter` again. Use `read_stack(level=1)` to check `objectType=matrix` and `formula`.

**Method 2. Direct stack entry** Start with an outer opening bracket `[` and enclose each row in another pair of brackets. Separate elements within rows and the rows themselves with commas (a `rightShift` combination), as in `[[1,2,3],[4,5,6],[7,8,9]]`. In RPN, only the first row needs inner brackets. You can enter `[[1 2 3] 4 5 6 7 8 9]`. Press `enter` to finish. For later use, store the matrix in a variable. In RPN, enter `³` followed by the variable name (for example, `~a`) and press `K` (STO) to save it as `A`. In ALG, use `K~a`. To recall it, press `J` and then the variable's soft key.

**Direct entry keys (tested in RPN)** Press `leftShift`+`multiply` to insert `[ ]` with the cursor inside. Repeat the combination to obtain `[[ ]]`. Use `space` between elements and `negate` for a minus sign. The complete sequence for the vector `[8 -11 -3]` is `leftShift`+`multiply` → `eight space one one negate space three negate enter`. For a 3×3 matrix, enter `[[2 1 -1]` → `right` (move past the inner `]`) → the remaining elements separated by spaces → `enter`. The recorded readback was `[[2 1 -1] [-3 -1 2] [-2 1 2]]`. Prefer Matrix Writer for larger matrices.

## Matrix creation functions in MAKE and CREATE

Two menus share most matrix functions, `MTH/MATRIX/MAKE` (MAKE) and `MATRICES/CREATE` (CREATE, accessed through the `rightShift`/`leftShift` catalog combinations). Both include `GET`, `GETI`, `PUT`, `PUTI`, `SUB`, `REPL`, `RDM`, `RANM`, `HILBERT`, `VANDERMONDE`, `IDN`, `CON`, `→DIAG` and `DIAG→`. CREATE also has `COLUMN` and `ROW` submenus. MAKE adds `SIZE`. When system flag 117 selects soft MENU, the functions appear on the bottom soft keys `soft1`–`soft6` (press `L` to change pages). CHOOSE boxes show a scrolling list. Verify the function names and soft-key positions in the actual menu.

## Accessing elements with GET / PUT / GETI / PUTI

A matrix needs a list of two indices `{row, column}` to locate an element. Lists and vectors use one index.

- `GET` retrieves the element at `{row,col}`. In RPN, put the matrix and the position list on the stack and call `GET`. An equivalent method is to enter `(row,col)` and press `enter`.
- `PUT` writes a new value at a position. Supply the matrix, the position `{row,col}` and the new value in that order, then call `PUT`.
- `GETI` / `PUTI` support repeated reads and writes in RPL programs by maintaining and incrementing the index automatically. **The column index increments first**, for example `{2,2}` → `{2,3}`. `GETI` places the retrieved value at level 1 and the incremented index at the next level. `PUTI` writes the new value at the specified position, leaving the matrix at level 2 and the incremented index at level 1.

## Dimensions and transposition with SIZE / TRN

- `SIZE` returns a two-element list `{rows, columns}` at stack level 1. In RPN, use `@A@ SIZE`.
- `TRN` gives the conjugate transpose (transpose followed by conjugation). For a real matrix this equals the ordinary transpose. For a transpose without conjugation, use `TRAN` in the `MATRICES/OPERATIONS` submenu. The RPN sequence for the conjugate transpose is `@A@ TRN`.

## Constant and identity matrices with CON / IDN

- `CON` takes `{rows,cols}` and a constant to create a rows×cols matrix with that value in every position. In RPN, `{4,3} enter 1.5 negate enter CON` gives a 4×3 matrix filled with −1.5.
- `IDN` creates an identity matrix with ones on the main diagonal and zeros elsewhere. Supply a single integer or an existing **square matrix** to create an identity matrix of the same dimensions. In RPN, use `4 enter IDN` or `@A@ IDN`. A nonsquare matrix raises an error.

## Reshaping arrays and generating random matrices with RDM / RANM

- `RDM` reshapes arrays, including conversions between vectors and matrices. Supply the original vector or matrix and a dimension list. A single element `{n}` gives an n-element vector. Two elements `{rows,cols}` give a rows×cols matrix. In RPN, `[1,2,3,4,5,6] enter {2,3} enter RDM` gives a 2×3 matrix. Applying `{3,2} enter RDM` to that matrix gives a 3×2 matrix. Applying `{6} enter RDM` converts the six-element matrix back into a six-element vector.
- `RANM` takes `{rows,cols}` and generates a random integer matrix. Supplying a matrix generates a new matrix of the same dimensions. In RPN, use `{2,3} enter RANM`. According to printed page 3-191 of the *Advanced User’s Reference Manual*, entries are integers from −9 to 9. Zero has probability 0.1 and each other integer has probability 0.05.

## Submatrices with SUB / REPL

- `SUB` extracts a submatrix from a starting position `{r1,c1}` to an ending position `{r2,c2}`. In RPN, `{1,2} enter {2,3} enter SUB` extracts a 2×2 submatrix covering rows 1–2 and columns 2–3.
- `REPL` inserts a small matrix into a larger one, replacing the corresponding entries. Supply the target matrix, the starting position {r,c} and the small matrix in that order. For the RPN example, put the 2×2 submatrix and the 3×3 matrix on the stack, use the swap key (`™`) to exchange their levels and enter `{1,2} enter ™ REPL`.

## Working with diagonals using →DIAG / DIAG→

- `→DIAG` extracts the main diagonal of an n×n square matrix as an n-element vector. In RPN, call `→DIAG` with the matrix on the stack.
- `DIAG→` takes a vector and `{rows,cols}` to construct a matrix with the vector's entries on the main diagonal. In RPN, `[1,-1,2,3] enter {3,3} enter DIAG→` gives a 3×3 diagonal matrix. The sequence `[1,2,3,4,5] enter {3,2} enter DIAG→` gives a 3×2 diagonal matrix. In a rectangular matrix the main diagonal runs from (1,1) through (2,2), (3,3)… and ends as soon as either rows or columns run out.

## Vandermonde and Hilbert matrices with VANDERMONDE / HILBERT

- `VANDERMONDE` takes a list `{x1,x2,…,xn}` and generates a Vandermonde matrix of order n, the length of the list. In RPN, use `{1,2,3,4} enter VANDERMONDE`.
- `HILBERT` takes a dimension n and produces an n×n Hilbert matrix with entries `h(j,k)=1/(j+k−1)`. Such matrices are often used in numerical linear least-squares fitting. In RPN, use `n enter HILBERT`.

## Column operations with →COL / COL→ / COL+ / COL− / CSWP

- `→COL` splits a matrix into column vectors. The first column occupies the highest numbered stack level and level 1 holds the original column count. The operation consumes the original matrix. In RPN, use `@A@ →COL`.
- `COL→` reverses `→COL` by combining n equal-length vectors and a count n into a matrix of columns. In RPN, place the vectors at levels n+1…2 and the count n at level 1, then call `COL→`.
- `COL+` takes a matrix, a vector whose length equals the number of rows and a column number n. It inserts the vector as column n.
- `COL−` takes a matrix and a column position n. It returns the matrix with column n removed and the extracted column vector.
- `CSWP` exchanges two columns. In RPN, place the matrix at level 3 and the two column indices at levels 1 and 2, then call `CSWP` to swap columns i and j.

## Row operations with →ROW / ROW→ / ROW+ / ROW− / RSWP / RCI / RCIJ

- `→ROW` splits a matrix into row vectors. The first row occupies the highest numbered stack level and level 1 holds the row count. The operation consumes the original matrix. In RPN, use `@A@ →ROW`.
- `ROW→` takes n equal-length vectors and a count n and combines the vectors as rows of a matrix. In RPN, place the vectors at levels n+1…2 and the count n at level 1.
- `ROW+` takes a matrix, a vector whose length equals the number of columns and a row number n. It inserts the vector as row n.
- `ROW−` takes a matrix and a row position n. It returns the matrix with row n removed and the extracted row vector.
- `RSWP` exchanges two rows. In RPN, place the matrix at level 3 and the two row indices at levels 1 and 2.
- `RCI` multiplies row i by a constant and replaces it in place. In RPN, place the matrix at level 3, the constant at level 2 and the row number at level 1, then call `RCI`.
- `RCIJ` multiplies row i by a constant C and adds the result to row j, replacing row j. This is a common step in Gaussian elimination. In RPN, supply the matrix, constant, row number to multiply and row number to replace in that order, then call `RCIJ`.

## Worked example

Use `CON` in RPN to create a 4×3 matrix filled with −1.5. Confirm RPN mode and press `on` once to return to the home screen. Then follow this sequence.

```
[leftShift open brace {] four [comma key] three [rightShift close brace }] enter
one decimal five negate enter
[open the MAKE/CREATE menu and select CON]
```

After each sequence of keystrokes, check `read_display_text`. The first sequence should display the list `{4 3}` (or `{4,3}`). The second should show the constant `-1.5`. Applying `CON` should place a 4×3 matrix containing only −1.5 on the stack. Use `read_stack` at level 1 to confirm a 4×3 matrix object whose entries are all −1.5. Before starting, check the exact keys for braces, comma and menu access with `get_capabilities().keys`. Use the actual reading without substituting mental arithmetic. After confirming the result, press `on` once to prepare for another calculation if needed.

## Cautions and common pitfalls

- Matrix elements use two indices `{row,col}`. Lists and vectors use a single index.
- `GETI`/`PUTI` increment the **column index first**, then the row index.
- `TRN` gives the ordinary transpose for a real matrix and the conjugate transpose for a complex matrix. Use `TRAN` for a transpose without conjugation.
- `IDN` accepts only a single integer or a **square matrix**. A rectangular, nonsquare matrix raises an error.
- Generators such as `CON`/`DIAG→` require a dimension list `{rows,cols}`. The form `[rows,cols]` uses brackets for a vector or matrix. Lists use braces.
- `COL→`/`ROW→` require the vectors at levels n+1…2 and the count n at level 1. Reversing the order assembles the matrix incorrectly. Splitting with `→COL`/`→ROW` consumes the original matrix.
- `RCI` scales a row in place. `RCIJ` scales one row and adds it to another. Keep the argument order straight (matrix, constant, row to multiply, row to replace).
- MAKE and CREATE provide nearly identical sets of matrix functions. System flag 117 selects a CHOOSE list or soft MENU. Check `get_capabilities().keys` and the current menu for the exact mapping.
- Key names are case-sensitive. Consult `get_capabilities().keys`. After each sequence of keystrokes, check `read_display_text`. Use `cancel` on error and press `on` once before a new calculation. If the calculator is off, press `on` once to turn it on first.
