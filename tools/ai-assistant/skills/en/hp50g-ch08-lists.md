---
name: hp50g-ch08-lists
description: "Creating, storing and retrieving list objects, elementwise arithmetic and list functions including SIZE, REVLIST and addition."
whenToUse: "Working with lists of data or performing elementwise operations on lists"
---

# Operations with lists

## What this chapter covers and when to use it

This chapter covers creating, storing, retrieving and manipulating lists on the HP 50g. A list is a sequence of objects enclosed in `{ }`. Use spaces between elements in RPN or commas in ALG (both modes accept commas). Elements can be numbers, letters, strings, variable names or operators. This chapter focuses on numerical lists. Lists are useful for applying one operation to many values and for programming. Topics include creating and storing lists, splitting them into elements and recombining them, and applying operations element by element. These operations include negation, arithmetic, real functions on the keyboard and in the MTH menu, and elementwise addition with `ADD`. The chapter also covers the list functions in MTH/LIST and PRG/LIST (`ΣLIST`, `ΔLIST`, `ΠLIST`, `SORT`, `REVLIST`, `SIZE`, `GET/PUT/POS/HEAD/TAIL`, `SEQ` and `MAP`) and some statistical applications.

Check the calculator before starting. If `get_status` reports `shutdown=true`, press `on` once to turn it on. Before each new calculation, press `on` once to return home. Check `read_display_text` after every sequence of keystrokes. Use the calculator's actual readings (`read_display_text` / `read_stack`). On error, release keys with `cancel`.

## Creating and storing lists

- **ALG mode** Press the braces key (`„ä` in the manual, a shifted combination on the `+` key), then enter elements separated by commas. To store `{1 2 3 4}` in `L1`, use `braces 1 comma 2 comma 3 comma 4 then finish and store` (enter `~L1` and press the store key `K`). The display shows commas between elements until you confirm storage. Spaces then replace the commas.
- **RPN mode** Start with the same braces key. Use spaces (`#` in the manual) between elements in place of commas. For `{1 2 3 4}`, use `braces 1 space 2 space 3 space 4 finish`.

Check the exact key names for braces, comma and space with `get_capabilities().keys`. Read the display first if unsure.

## Splitting and assembling lists (RPN only)

- **Splitting** Use `OBJ→` (`OBJ▸`) to split a list on the RPN stack into its elements. Level 1 shows the element count. In a three-element example, levels 4 through 2 hold the elements in order. In ALG, `OBJ→` simply reproduces the list and appends its length, leaving the elements together.
- **Assembling** In RPN, push the elements in order, then push the list length and call `→LIST`. Select the function in `Catalog`, locate it with the `up`/`down` arrows (`—˜`) and press `soft` to confirm. The number supplied to `→LIST` determines how many elements the calculator combines.

## Numerical operations on lists

- **Negation** The `negate` key changes the sign of every element in a numerical list.
- **Multiplication and division by a scalar** Multiplying by a number applies the factor to every list element. Dividing by a number works the same way (`list ÷ number`).
- **List − scalar** Subtracts the same number from each element.
- **List + scalar** Appends the number to the list. Unlike subtraction, this leaves existing elements unchanged.
- **− / × / ÷ on equal-length lists** These operations pair elements and return a list of the same length. For example, `L4/L3` produces an infinite term because `L3` contains 0.
- **Unequal list lengths** Elementwise operations on lists of different lengths raise `Error: Invalid Dimension`.
- **The `+` operator concatenates lists.** It joins two lists end to end.
- **Use `ADD` for elementwise addition.** In the command catalog (`Catalog`), select `ADD` to sum corresponding elements of two equal-length lists.

## Real functions on the keyboard

The keyboard functions `ABS`, `e^x` (EXP), `LN`, `10^x`, `LOG`, `SIN`, `x²` (SQ), `√`, `COS`, `TAN`, `ASIN`, `ACOS`, `ATAN` and `y^x` operate directly on lists, evaluating each element separately. The reciprocal function `1/x` (INVERSE) works on lists as well.

## Real functions in the MTH menu

- The **HYPERBOLIC** submenu includes `SINH`, `ASINH`, `COSH`, `ACOSH`, `TANH` and `ATANH`.
- The **REAL** submenu includes `%`, `%CH`, `%T`, `MIN`, `MAX`, `MOD`, `SIGN`, `MANT`, `XPON`, `IP`, `FP`, `RND`, `TRNC`, `FLOOR`, `CEIL`, `D→R` and `R→D`.
- Single-argument functions evaluate each list element directly.
- **Two-argument functions (for example, `%`)** When one argument is a list, the function pairs each element with the other argument. For example, `%({10,20,30},1) = {%(10,1),%(20,1),%(30,1)}` and `%(5,{10,20,30}) = {%(5,10),%(5,20),%(5,30)}`. For two equal-length lists, it pairs corresponding elements, as in `%({10,20,30},{1,2,3}) = {%(10,1),%(20,2),%(30,3)}`. This is the general evaluation rule for two-argument functions with one or two list arguments.

## Lists of complex numbers and algebraic objects

Combine two lists of equal length, one for real parts and one for imaginary parts, with `L1 ADD i*L2`. Functions such as `LN`, `EXP` and `SQ` apply to the resulting complex list. Applying `RE` (real part), `IM` (imaginary part), `ABS` (magnitude) or `ARG` (argument) to complex numbers gives a list of real numbers. Functions such as `SIN` also work on lists of algebraic objects. For example, enter the list and then apply `SIN`.

## MTH/LIST menu

MTH includes dedicated list functions. System flag 117 selects a CHOOSE box or a SOFT menu.
- `ΔLIST` computes differences between consecutive elements.
- `ΣLIST` sums the elements.
- `ΠLIST` multiplies the elements together.
- `SORT` sorts in ascending order.
- `REVLIST` reverses the list.
- `ADD` adds corresponding elements of two equal-length lists.

Combine `SORT` with `REVLIST` for descending order. In RPN, type `l3` and press Enter to put `L3` on the stack, then select an operation such as `ΔLIST` from MTH.

## PRG/LIST submenu

The PRG (programming) menu includes a `LIST` submenu. Its `ELEMENTS..` and `PROCEDURES..` sections provide element operations and functions for list processing.

- **SIZE** (in `ELEMENTS`) gives the length of a list, as in `SIZE(L1)`.
- **GET** retrieves an element given a list and a position, as in `GET(list, position)`.
- **PUT** inserts or replaces an element given a list, a position and a new value, as in `PUT(list, position, value)`.
- **GETI / PUTI** (in `ELEMENTS`) are mainly for programming. `GETI` takes the same arguments as `GET` and returns the list, the position incremented by 1 and the element at the original position. The chapter describes `PUTI` as taking the same arguments as `GET` and returning the list and its size.
- **POS** finds the position of an element given the list and the element to locate.
- **HEAD** extracts the first element.
- **TAIL** removes the first element and returns the rest of the list.
- **REVLIST / SORT** are described above and appear under `PROCEDURES`.
- **DOLIST / DOSUBS / NSUB / ENDSUB / STREAM** provide list operations for RPN programming.
- **SEQ** evaluates an expression at each index value and returns the results as a list. Supply the expression, index name, start, end and step using `SEQ(expression, index, start, end, increment)`. For index=n, start=1, end=4, increment=1 and expression=n², the result is `{1², 2², 3², 4²}`.
- **MAP** is available in the command catalog. It takes a list of numbers and a function `f(X)` or a program of the form `<< a … >>`, applies it to each number and returns a list of the results. For example, map `{1,2,3}` through `SIN(X)`.

## Defining functions that use lists

Functions defined with `DEFINE` (`„à` in the manual) accept list arguments. **For addition in the function body, use `ADD` in place of `+`.** Functions without addition work directly on lists. For example, `F(X,Y)=(X-5)*(Y-2)` works with `L1` and `L2`. A function that uses the plus sign, such as `G(X,Y)=(X+3)*Y`, fails on list arguments. Edit the variable `G`, replace the plus sign with `ADD` and store it again. Alternatively, define `'G(X,Y)=(X ADD 3)*Y'` from the start or write `G(X,Y)=(X--3)*Y`.

## Applications (statistics with lists)

Consider the sample list `S = {1,5,3,1,2,1,3,4,2,1}`.

- **Harmonic mean** Take each reciprocal with `INV(S)` → sum with `ΣLIST` → divide by `n` → apply `INV` again.
- **Geometric mean** Compute the product with `ΠLIST(S)` and use `XROOT(x,y)` (`‚»`) to take its `n`th root.
- **Weighted mean** Given a weight list `W`, compute `ΣLIST(S*W)` and `ΣLIST(W)`, then `ANS(2)/ANS(1)`. Here `ANS(1)` is the latest result and `ANS(2)` is the preceding one.
- **Grouped data** Store class midpoints in `S` and frequencies in `W`. Use the weighted mean above. The variance is `ΣLIST(W*(S-mean)²)/ΣLIST(W)`. Take its square root for the standard deviation.

## Worked example

In RPN, create the list `{1 2 3 4}`, store it in `L1` and find its size. Confirm RPN mode and press `on` once to return to the home screen. Then follow the sequence below.

```
[braces key leftShift/+ combination] one space two space three space four enter
   # the screen should show {1 2 3 4}
~ L1 enter        # enter the variable name L1
K                 # store the list in L1
~ L1 enter        # recall L1 to the stack
[leftShift to open the command catalog] select SIZE ... enter
```

After each sequence of keystrokes, use `read_display_text` to check the display. The new list should appear as `{1 2 3 4}` at the top of the stack. For `L1`, applying `SIZE` should leave `4` (the list length) at the top. Before starting, check the exact keys for braces, space, the command catalog and `SIZE` with `get_capabilities().keys`. Use the calculator's reading and confirm it before continuing.

## Cautions and common pitfalls

- For lists, `+` means **concatenation**. Use `ADD` for elementwise addition.
- `list + scalar` appends the scalar. `list − scalar` subtracts it from each element.
- Operating element by element on lists of different lengths raises `Error: Invalid Dimension`.
- For functions created with `DEFINE`, replace `+` with `ADD` to avoid evaluation errors on lists.
- `OBJ→` splits lists only in RPN. In ALG, it reproduces the list and appends its length.
- The braces key shares the `+` key. Check `get_capabilities().keys` for the exact key names for braces and separators (space in RPN / comma in ALG). Read the screen first if unsure.
- Key names are case-sensitive. Consult `get_capabilities().keys`. Check `read_display_text` after every sequence of keystrokes, use `cancel` on error and press `on` once before a new calculation.
