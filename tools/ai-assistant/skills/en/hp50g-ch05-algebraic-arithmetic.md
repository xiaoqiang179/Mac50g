---
name: hp50g-ch05-algebraic-arithmetic
description: "Defining and entering algebraic objects (expressions, variables and equations), using Equation Writer, performing arithmetic and simplification, and assigning objects to variables."
whenToUse: "Entering and manipulating symbolic expressions or building formulas in Equation Writer"
---

# Algebraic and arithmetic operations

This chapter explains how to enter algebraic objects, perform symbolic arithmetic, simplify and rearrange expressions, substitute values and assign objects to variables. It covers symbolic work in Equation Writer, expansion, factorization, partial fractions, modular arithmetic, polynomials and rational expressions. Results here are symbolic. Use the text the calculator actually returns.

## What is an algebraic object?
An algebraic object is any object that can be combined or manipulated according to the algebraic rules below. Three types occur frequently.
- Numbers, such as 12.3, 15.2_m, 'π', 'e' and 'i'.
- Variable names, such as 'a', 'ux' and 'width'.
- Expressions or equations, such as 'p*D^2/4' and 'Q=(Cu/n)*A(y)*R(y)^(2/3)*So^0.5'.

Algebraic objects usually appear in single quotes. Each occupies one place on the stack as a symbolic object.

## Entering algebraic objects
There are two main methods.
1. Enter the object in single quotes directly at stack level 1. The manual's RPN example puts 'π*D^2/4' on the stack (reference notation ³„ì*~dQ2/4). The keys include the single quote, π, a letter variable, squaring and division. Check their exact names with get_capabilities().keys.
2. Build the object in Equation Writer (see Chapter 2 for how to open it) and send it to the stack.

## Basic operations on algebraic objects
Like real and complex numbers, algebraic objects support addition, subtraction, multiplication, division (except by zero) and powers. Standard functions such as exponentials, logarithms and trigonometric and hyperbolic functions also accept them as arguments. In RPN, enter the objects before pressing the operator.

**Assigning a value to a variable** Use the store key (store / K). The manual's RPN example stores 'π*R^2' in A1 with ³„ì*~rQ2 ` ~a1 K. Restore the variable menu with J and retrieve A1 and A2 for further calculations. For example, in RPN use @@A1@@ @@A2@@ add to add A1 and A2. Other operators handle subtraction, multiplication, division, squaring and more.

## ALG menu (algebra)
Open ALG with the shifted /4 key (‚× in the manual, `rightShift`+`four`). In CHOOSE format (system flag 117), the menu lists functions such as COLLECT, EXPAND, FACTOR, LNCOLLECT, LIN, PARTFRAC, SOLVE, SUBST and TEXPAND. As with other RPN functions, enter the arguments first and then select a function from ALG or the `CAT` command catalog (`rightShift`+`symbolic`).

For help on a function, use I L @HELP. Enter its initial letter (for example, ~c), locate the entry with the up/down arrows and press @OK@ to open it. In help, @SEE1! (EXPAND) and @SEE2! (FACTOR) jump to related entries. Use @ECHO! to copy the example to the stack and press ` to run it. TOOL NEXT CASCMD also lets you browse all CAS commands.

## Substitution in expressions
- SUBST in the ALG menu replaces a variable in an expression.
- Another method uses the shifted /I key (‚¦ in the manual). In ALG, enclose the substitution in parentheses, as when substituting x=2 into x+x². In RPN, first enter the expression (for example, 'x+x^2'), then the replacement list {x 2}, and finally press ‚¦.
- Several variables can be replaced at once. You can also store the replacement expression in a variable before substituting it into the original expression.

## Rewriting expressions with trigonometric and logarithmic functions
- Open TRIG with right Shift on /8 (‚Ñ in the manual). The functions use trigonometric identities to express one function in terms of another. For example, ACOS2S rewrites acos(x) in terms of asin(x). The first item is the HYPERBOLIC menu (see Chapter 2).
- The EXP&LN menu (‚Ð in the manual) rewrites expressions using exponentials and natural logarithms. Its functions include LIN, LNCOLLECT, TEXPAND and EXPLN. ALG also includes LIN, LNCOLLECT and TEXPAND. Find LNP1 and EXPM in the HYPERBOLIC submenu of MTH.

## ARITHMETIC menu (number theory and polynomials)
Open this menu with the shifted /1 key („Þ in the manual). In CHOOSE format, items 5–9 (DIVIS, FACTORS, LGCD, PROPFRAC and SIMP2) are common integer and polynomial functions. Items 1–4 (INTEGER, POLYNOMIAL, MODULO and PERMUTATION) are submenus.
- INTEGER includes EULER, IABCUV, IBERNOULLI, ICHINREM, IDIV2, IEGCD, IQUOT, IREMAINDER, ISPRIME?, NEXTPRIME, PA2B2, PREVPRIME and other integer functions.
- POLYNOMIAL includes ABCUV, CHINREM, CYCLOTOMIC, DIV2, EGCD, FACTOR, FCOEF, FROOTS, GCD, HERMITE, HORNER, LAGRANGE, LCM, LEGENDRE, PARTFRAC, PCOEF, PTAYL, QUOT, RESULTANT, REMAINDER, STURM and STURMAB.
- MODULO includes ADDTMOD, DIVMOD, DIV2MOD, EXPANDMOD, FACTORMOD, GCDMOD, INVMOD, MOD, MODSTO, MULTMOD, POWMOD and SUBTMOD.
- The PERMUTATION submenu contains the corresponding permutation functions.

## Modular arithmetic
In a finite ring modulo n, every result stays in the ring. Its representative may be positive or negative depending on the sign convention. The calculator stores the modulus in MODULO under {HOME CASDIR}. The default is 13. Assign a new value directly to MODULO or use MODSTO.
- For arithmetic and powers, use ADDTMOD, SUBTMOD, MULTMOD, DIVMOD (quotient), DIV2MOD (quotient and remainder) and POWMOD. In RPN, enter the two numbers before selecting the function. For example, 6+6 ≡ 0 (mod 12).
- INVMOD finds a modular inverse. MOD computes m mod n (for example, 15` 8` MOD gives 7). EXPANDMOD reduces a number to a representative in the ring.
- In programs, n mod 2 = 0 tests whether n is even, and m mod n = 0 tests whether m is a multiple of n.

## Polynomials and rational expressions
VX in {HOME CASDIR} specifies the preferred independent variable for algebra and calculus. Its default is 'X'. Reserve VX for this purpose. The following functions cover common operations.
- GCD and LCM give the greatest common divisor and least common multiple of two polynomials or two polynomial lists of equal length.
- HORNER(P(X),a) performs synthetic division and returns {quotient, a, P(a)}.
- CHINREM / ICHINREM apply the Chinese remainder theorem to polynomials and integers respectively. Supply two vectors of the form {expression, modulus}.
- EGCD computes the extended GCD and returns {C,U,V} satisfying C=U*A+V*B.
- PCOEF / PROOT convert a list of roots to coefficients or a list of coefficients to roots, respectively.
- PTAYL(P,a) = Q(X-a) gives the Taylor polynomial in powers of (X-a).
- QUOT / REMAINDER return the quotient and remainder of polynomial division.
- PEVAL evaluates a polynomial. EPSX0 sets coefficients with magnitude below EPS (default 1e-10) to 0. Neither PEVAL nor EPSX0 appears in ARITHMETIC. Use the `CAT` command catalog (`rightShift`+`symbolic`).
- TCHEBYCHEFF(n) gives a Chebyshev polynomial, of the second kind when n<0.
- For rational expressions, EXPAND/FACTOR in ALG expand and factor. SIMP2 reduces the numerator and denominator to lowest terms. PROPFRAC gives an integer plus a proper fraction. PARTFRAC gives a partial fraction decomposition. FCOEF / FROOTS construct a rational expression from roots and poles or extract them from it.

## CONVERT menu and REWRITE
Open CONVERT with the shifted /6 key („Ú in the manual). It groups the conversion submenus UNITS (also ‚Û, see Chapter 3), BASE (also ‚ã, see Chapter 19), TRIGONOMETRIC (also ‚Ñ), MATRICES (see Chapter 10) and REWRITE.
REWRITE functions for algebraic expressions include DISTRIB, EXPLN, EXP2POW, FDISTRIB, LIN, LNCOLLECT, POWEREXPAND and SIMPLIFY. Other conversions include I→R / R→I (integer ↔ real, with a trailing decimal point for reals only), →NUM (symbolic result to floating point, also the shifted /` key), →Q (floating point to a fraction) and →Qπ (floating point to a fractional multiple of π).

## Worked example (substituting x=2 into x+x² in RPN)
The following key sequence comes from OCR of the manual. Confirm key names with get_capabilities().keys.
`³~„x+~„xQ2` `„ä~„x#2` `‚¦``
Enter the expression 'x+x^2', then the substitution list {x 2}. Press the shifted /I key (‚¦) to perform the substitution. Check the result as follows.
- Use read_display_text to inspect the top of the stack and the bottom soft keys. Use read_stack to retrieve the symbolic result at level 1.
- Expect the expression after substitution. Rely on the calculator's reading and avoid substituting mental arithmetic.
- If the display looks wrong, press on once to return home and try again. On error, press cancel. Check read_display_text after every sequence of keystrokes.

## Cautions and common pitfalls
- Enclose algebraic objects in single quotes. Unquoted letters and digits can produce unexpected results because the calculator treats them as variable references or numbers.
- In RPN, always enter arguments before choosing the function. Reversing this order is a common mistake in arithmetic, substitution and modular operations.
- System flag 117 controls whether menus appear as CHOOSE boxes or SOFT menus. In SOFT mode, submenus normally appear as separate soft keys.
- Some functions have multiple entry points. LIN, LNCOLLECT and TEXPAND appear in both ALG and EXP&LN. Either path works.
- VX holds the CAS preferred independent variable. Avoid naming a program variable VX.
- Modular division may be undefined. For example, 5/6 has no value modulo 12. DIVMOD returns only the quotient. DIV2MOD returns both quotient and remainder.
- MOD returns a result in [0, n-1], which makes it convenient for parity and divisibility tests.
- Functions such as PEVAL and EPSX0 are available through the `CAT` command catalog (`rightShift`+`symbolic`) even though they are absent from ARITHMETIC.
- Manuals may differ in how they label the left and right Shift symbols (‚/„). Check the actual menu on the display when in doubt. Verify each critical operation from the calculator's readings before drawing conclusions.
