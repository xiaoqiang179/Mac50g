---
name: hp50g-ch11-matrix-linear-algebra
description: "Matrix multiplication and transposition, determinants, inverses, rank, eigenvalues and eigenvectors, linear systems, and other linear algebra operations."
whenToUse: "For matrix operations, determinants, inverses, eigenvalues, and other linear algebra calculations"
---

# Matrix Operations and Linear Algebra

## Scope and applications

This chapter covers addition and subtraction, multiplication by a scalar, matrix products, elementwise products, real powers, transposes and conjugate transposes, determinants, inverses, traces, and ranks on the HP 50g. It describes how to characterize a matrix using the Frobenius, spectral, row, and column norms, the spectral radius, and the condition number. It also covers solving linear systems, finding eigenvalues and eigenvectors, factoring and diagonalizing matrices, and reducing quadratic forms. Use these operations to evaluate matrix expressions and investigate matrix properties.

Check the calculator state first. If `get_status` reports `shutdown=true`, press `on` once to turn the calculator on. Press `on` once to return to the main screen before each new calculation. After each sequence of keystrokes, check `read_display_text`. Base the result on the calculator's own readback (`read_display_text` / `read_stack`). On error, use `cancel` to release the keys. Match the case of key names in `get_capabilities().keys`. For a menu item, softkey, or function, check its location in the appropriate menu before using it.

## Generating and storing matrices

Use `RANM` to generate a random matrix. In RPN mode, enter a dimension list such as `{2,2}`, press `enter`, call `RANM`, and store the result in a variable such as `'A22'`. The source names matrices by appending the row count and then the column count, as in A22, B22, A23, B23, A32, B32, A33, and B33. For the list braces, the `RANM` command, the store operation, and the variable name, check the exact keys in `get_capabilities().keys`. Read the display first if unsure.

Use `IDN` (Chapter 9) to create the identity matrix I, which satisfies A·I = I·A = A.

## Addition, subtraction, and multiplication

- Use `add` / `subtract` on matrices with the same numbers of rows and columns. The result has entries cᵢⱼ = aᵢⱼ ± bᵢⱼ.
- For scalar multiplication, use `multiply`. In k·A, each entry is multiplied by k. Use `negate` to obtain the negative of a matrix (-A = (-1)·A). Scalar multiplication lets you form linear combinations of matrices of the same size or multiply by an imaginary number to produce a complex matrix.
- For the matrix product C = A·B, the number of columns of the first factor must equal the number of rows of the second. Each entry is the sum of the pairwise products of row i of A and column j of B. Matrix multiplication is noncommutative. In general, A·B ≠ B·A, and only one of these products may exist.
- To multiply a matrix by an n×1 column vector, the number of columns must equal the vector length. The calculator does not define a vector times a matrix. You can enter a row vector (1×m) in double brackets and use ordinary matrix multiplication.
- `HADAMARD` multiplies corresponding entries of two matrices of equal dimensions. Find it in the command catalog or the MATRICES/OPERATIONS submenu.
- Use the power key (`power`) to raise a matrix to an integer or nonintegral real power. A negative power is equivalent to 1/matrix^ABS(exponent).

## Transposes and inverses

- `TRAN` (equivalent to `TRN`, Chapter 10) returns the transpose of a real matrix or the conjugate transpose of a complex matrix.
- `INV` (the `Y` key in the manual, the inverse function corresponding to `1/x`) gives the inverse, which satisfies A·A⁻¹ = A⁻¹·A = I. Only nonsingular square matrices have inverses. If det(A)=0, the matrix is singular and has no inverse.

## Matrix properties in the NORM menu

The usual route is through the NORM (NORMALIZE) submenu of MTH/MATRIX. The manual uses a `leftShift` combination and requires system flag 117 to be set to CHOOSE boxes. The most common functions are listed below.

- `ABS` gives the Frobenius norm ||A||F = √(ΣΣaᵢⱼ²). For a row or column vector this is the vector's magnitude. A `leftShift` combination also calls it directly.
- `SNRM` gives the spectral norm (Euclidean norm), the largest singular value of the matrix.
- `RNRM` gives the row norm, the largest sum of absolute values in any row.
- `CNRM` gives the column norm, the largest sum of absolute values in any column.
- `SRAD` gives the spectral radius, the largest absolute value among the eigenvalues.
- `COND` gives the condition number ||A||·||A⁻¹||, using ||A||=max(RNRM,CNRM) and ||A⁻¹||=min(RNRM,CNRM). A singular matrix has infinite condition number. For a nonsingular matrix, a larger condition number indicates greater proximity to singularity.
- `RANK` gives the largest number of linearly independent rows or columns. For a square matrix of order n, rank(A)=n means it is nonsingular and invertible. If rank(A)<n, it is singular and has no inverse.

## Worked example of matrix rank in RPN mode

Verified with ROM 2.15.

1. Enter the matrix and put it on the stack. `read_stack(level=1)` should return `objectType=matrix` with a readable `formula`. See Chapter 10 for matrix entry. For large matrices, use Matrix Writer (`leftShift`+`quote`).
2. Open MTH with `leftShift`+`symbolic` (key legend `MTH`). In the CHOOSE or soft menu, press a number key and confirm with `soft6` (OK). Select `2. MATRIX...` → `2. NORM` → `7. RANK` → `soft6` to execute. The observed menu showed `1.ABS 2.SNRM ... 7.RANK 8.DET...`.
3. Read the result with `read_stack(level=1)`. It returns an integer, `3` for the 4×5 example matrix.
   Alternatively, use `rightShift`+`symbolic` to open the `CAT` command catalog. You can also latch `alpha`, spell out `RANK`, and press `enter` (R=`squareRoot`, A=`soft1`, N=`evaluate`, K=`store`). Be careful with `rightShift`+`four`. It opens the `ALG` menu. Use the combination above for the command catalog.
- `DET` gives the determinant. For a 2×2 matrix, take the difference of the two diagonal products. For a 3×3 matrix, copy the first two columns to the right and use the extended diagonals. For larger matrices use cofactor expansion, which is inefficient, or Gaussian elimination, which is more common in numerical work. A matrix with det(A)=0 is singular.
- `TRACE` gives the sum of the main diagonal entries.

## Additional matrix functions in OPER and other menus

The MATRICES/OPERATIONS menu (a `leftShift` combination) includes several NORM functions (ABS, CNRM, COND, DET, RANK, RNRM, SNRM, TRACE, TRAN) as well as the following functions.

- `SIZE` gives the dimensions of a matrix (Chapter 10).
- `AXL` converts between arrays (matrices) and lists.
- `AXM` converts an array of integers or fractions to decimal (approximate) form.
- `LCXM` builds a matrix by calculating aᵢⱼ as a function of (i,j). Supply integers n and m and a program that takes i and j as inputs. Place n, m, and the program on levels 3, 2, and 1 respectively. The command is available in the catalog.

## Solving linear systems

Write the system as A·x = b, where A is the n×m coefficient matrix, x is a column vector of m unknowns, and b is a column vector of n constants.

- Open the numerical solver with a `leftShift` combination and select "4. Solve lin sys..". Enter the matrix and vector in the A: and B: fields. With the cursor at X:, press `@SOLVE`. The solution appears in X: and is copied to stack level 1. Use Matrix Writer to enter a matrix, `˜` to move between fields, `@EDIT` to inspect a vector, and `@CALC` to copy to the stack.
- A square system has as many equations as unknowns and usually has a unique solution.
- An underdetermined system has more unknowns than equations and no unique solution. The solver uses least squares (minimizing the sum of squared distances to the planes) and returns a solution of minimum Euclidean length.
- An overdetermined system has more equations than unknowns and usually has no exact solution. The solver returns an approximate point closest to the lines, minimizing the residual.
- `LSQ` in the command catalog takes vector b first and then matrix A. It returns the exact solution for a nonsingular square matrix, a minimum-length solution for an underdetermined system, and a minimum-residual solution for an overdetermined system.
- The inverse method gives x = A⁻¹·b when A is square and invertible.
- Matrix division has no formal definition. The `/` key evaluates b/A, which the manual interprets as A⁻¹·b. This gives the same solution as the inverse method.
- For several systems with the same coefficients, write A·X = B. Push B first and then A. Press `divide` to obtain all columns of solution vectors at once.

### Worked example of a three-variable system using b/A in RPN mode

Verified in RPN mode with ROM 2.15.

1. Enter the right-hand side b. Press `leftShift`+`multiply` for `[ ]` and separate the entries inside the brackets with `space`. Use `negate` for a minus sign. For example, enter `[8 -11 -3]` and press `enter` to push it onto the stack.
2. Enter the coefficient matrix A. Press `leftShift`+`multiply` twice for `[[ ]]`. Enter the first row with `space` between entries. Press `right` to move past the inner `]`, enter the remaining rows, and press `enter`. Alternatively, enter the 3×3 matrix directly in Matrix Writer. The display should show a 3×3 matrix.
3. With b below A and A at the top of the stack, press `divide` (b/A = A⁻¹·b). The solution vector `[2 3 -1]` appears at the top of the stack, giving x=2, y=3, z=-1. Use `read_stack(level=1)` to check the `formula` field.

## Gaussian and Gauss–Jordan elimination

Use the ROW operations menu (a `leftShift` combination, `@MATRX`/`@ROW`) on the augmented matrix. `@RCI` multiplies an entire row by a constant. `@RCIJ` adds a constant multiple of one row to another and replaces the latter. `@RSWP` swaps rows, and `@CSWP` swaps columns. Reduce the coefficient matrix to upper triangular form by forward Gaussian elimination and back-substitute, or continue row reduction to the identity matrix using Gauss–Jordan elimination. For partial or complete pivoting, look first for the largest absolute entry in the column. Swap rows or columns as needed and keep track of permutations with a permutation matrix P. If the variable order changes, recover the original order after solving by using P·x = b′.

With step-by-step mode enabled in the CAS, `/` can display Gauss–Jordan elimination one step at a time. You can also follow matrix inversion step by step on the augmented matrix [A|I]. When the left side is diagonal, divide each row by its diagonal pivot to obtain the inverse on the right.

## Functions for linear systems

The MATRICES/LINEAR SYSTEMS menu (a `leftShift` combination) provides the following functions.

- `LINSOLVE` takes an array of equations and a vector of variable names and returns a symbolic solution, as in LINSOLVE([X-2*Y+Z=-8,…],[X,Y,Z]).
- `REF` reduces the augmented matrix to upper triangular (echelon) form.
- `RREF` produces reduced row echelon form. When the coefficient matrix reduces to the identity, the extra column of the augmented matrix gives the solution.
- `rref` returns a list of pivots and an equivalent row-reduced matrix with diagonal coefficients.
- `SYST2MAT` converts a system of equations to its equivalent augmented matrix.
- `RSD` computes the residual vector e = b − A·x₀.

## Eigenvalues and eigenvectors

The MATRICES/EIGEN menu (a `leftShift` combination) provides the following functions.

- `PCAR` generates the characteristic polynomial in the variable VX, usually X.
- `EGVL` gives the eigenvalues. For some matrices an exact solution is unavailable in exact mode and `EGVL` may return an empty list. Switch the CAS to Approx and try again.
- `EGV` returns eigenvalues and eigenvectors. The columns of the returned matrix are the eigenvectors, and the components of the vector are the corresponding eigenvalues.
- `JORDAN` diagonalizes A or computes its Jordan decomposition. In RPN mode the outputs include the minimal polynomial, the characteristic polynomial, a list of eigenvectors associated with the eigenvalues, and a vector of eigenvectors. Read the calculator stack to confirm the actual output order.
- `MAD` (in OPER) provides information about the adjugate matrix, including the determinant, formal inverse, polynomial coefficients, and characteristic polynomial.

## Matrix factorizations in the FACT menu

A `leftShift` combination opens FACT, which contains `LQ`, `LU`, `QR`, `SCHUR`, `SVD`, and `SVL`. In RPN mode the outputs are as follows.

- `LU` returns lower triangular L, upper triangular U, and permutation matrix P on levels 3, 2, and 1. They satisfy P·A = L·U (Crout factorization with partial pivoting).
- `SVD` returns U, V, and the singular value vector s on levels 3, 2, and 1. In A = U·S·Vᵗ, s contains the main diagonal entries of S.
- `SVL` returns only the singular value vector.
- `SCHUR` returns Q and T on levels 2 and 1. In A = Q·T·Qᵗ, Q is orthogonal and T is triangular.
- `LQ` returns L, Q, and P on levels 3, 2, and 1, with P·A = L·Q.
- `QR` returns Q, R, and P on levels 3, 2, and 1, with A·P = Q·R.

## Quadratic forms in the QUADF menu

A `leftShift` combination opens QUADF, which contains `AXQ`, `CHOLESKY`, `GAUSS`, `QXA`, and `SYLVESTER`.

- `AXQ` constructs the quadratic form x·A·xᵗ from a matrix and a vector of variables.
- `QXA` recovers the symmetric matrix A from a quadratic form and a vector of variables.
- `SYLVESTER` takes a symmetric matrix A and returns a vector of diagonal entries of D and a matrix P such that Pᵗ·A·P = D.
- `GAUSS` gives a diagonal representation of x·A·xᵗ. It returns the array of coefficients of D, the matrix P, the diagonalized quadratic form, and the list of variables on levels 4, 3, 2, and 1.

## LINEAR APPLICATIONS menu

A `leftShift` combination opens LINEAR APPLICATIONS, with the functions `IMAGE`, `ISOM`, `KER`, and `MKISOM`. Consult the calculator's help facility for details and examples of each function. Check help before proceeding if you are unsure.

## Worked example

Consider the square linear system A·x = b in RPN mode, with A = [[2,3,-5],[1,-3,8],[2,-2,4]] and b = [13,-13,-6]. The documented solution is x = [1,2,-1]. Confirm RPN mode and press `on` once to return to the main screen.

```
[Enter vector b = 13,-13,-6 in single brackets] enter
[Enter matrix A = 2,3,-5 / 1,-3,8 / 2,-2,4 in double brackets or use Matrix Writer] enter
divide
```

The division is b/A, so push b first, then A. After `divide`, the solution is at the top of the stack. Check `get_capabilities().keys` for the bracket and comma keys, or use Matrix Writer (a `leftShift` combination, `MTRW`) to enter A and press the completion key to return it to the stack. Check `read_display_text` after each sequence of keystrokes. After `divide`, read the solution vector at the top with `read_display_text` / `read_stack`. It should match x = [1,2,-1]. Report the actual readback. Never substitute a mental calculation for the calculator's result. If the result differs from the expected value, press `on` once to clear the current operation and try again. Use `cancel` on error.

## Precautions and common pitfalls

- Addition and subtraction require equal dimensions. In matrix multiplication, the number of columns of the first factor must equal the number of rows of the second. The calculator reports an error if they differ.
- Matrix multiplication is noncommutative. A·B and B·A may differ, and one of them may be undefined.
- Only square matrices have an inverse, determinant, trace, or eigenvalues. A square matrix with det(A)=0 is singular and has no inverse.
- For underdetermined or overdetermined systems, the numerical solver and `LSQ` return a minimum-length or minimum-residual solution. This does not establish a unique exact solution. An underdetermined system may have infinitely many solutions.
- Using `/` to solve A·x=b via b/A is a convention that extends algebraic division. It agrees with the inverse method only under the interpretation A⁻¹·b. Check the meaning before using division in an unfamiliar context.
- A pivot of 0 prevents division. Use partial or complete pivoting to interchange rows or columns. Keep track of changes in variable order with a permutation matrix P and restore the original order afterward.
- For eigenvalue and factorization functions (PCAR, EGVL, EGV, JORDAN, MAD, LU, LQ, QR, SCHUR, SVD, SVL, and others), the number and order of outputs depend on RPN/ALG mode and the exact-mode setting. Consult the help facility if unsure.
- In exact mode, `EGVL` may return an empty list. Switch the CAS to Approx and repeat the calculation.
- Key names are case-sensitive. Use `get_capabilities().keys` as the reference. Check `read_display_text` after each sequence of keystrokes, use `cancel` on error, and press `on` before a new calculation.
