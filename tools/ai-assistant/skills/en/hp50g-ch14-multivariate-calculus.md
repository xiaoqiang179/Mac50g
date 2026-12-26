---
name: hp50g-ch14-multivariate-calculus
description: "Multivariable calculus, including partial derivatives, multiple and nested integrals, and related CAS operations."
whenToUse: "For partial derivatives, multiple integrals, and other multivariable calculus operations"
---

# Multi-variate Calculus Applications

## Scope of this chapter

A multivariable function has two or more variables. This chapter covers **partial derivatives** (first-order, higher-order, and mixed derivatives, the chain rule, and total differentials) and **multiple integrals** (double integrals, changes of coordinates, polar coordinates, and Jacobian determinants). It also uses the Hessian matrix to analyze **extrema of functions of two variables**. Use these methods for symbolic work with functions such as `f(x,y)` and `g(x,y,z)`, to compute `∂f/∂x` and `∂²f/∂y∂x`, to find and classify critical points as maxima, minima, or saddle points with `HESS`, or to evaluate double integrals directly in Equation Writer. The results are symbolic. Use the actual calculator readback.

Check the calculator state with `get_status` first. If `shutdown=true`, press `on` once to turn the calculator on. Before each new calculation, press `on` once to return to the main screen. Check `read_display_text` after each sequence of keystrokes. Use the results read from `read_display_text` / `read_stack`. On error, use `cancel` to release the keys. Verify the menu paths for the CAS commands below in the menus themselves. Do not guess key positions.

## Defining and evaluating multivariable functions

Use **DEFINE** to define a multivariable function. The manual shows `„à`, a left shift combination. Confirm the exact entry in the command catalog. Examples include `f(x,y)=x·cos(y)` and `g(x,y,z)=(x²+y²)^(1/2)·sin(z)`. Evaluate the function as usual. In RPN mode, push the arguments in order and call the function. In ALG mode, enter `f(a,b)` directly. For graphs of functions of two variables, Chapter 12 covers Fast3D, Wireframe, P-Contour, Y-Slice, Gridmap, P-Surface, and other plot types.

## Partial derivatives

The limit definition is `∂f/∂x = lim_{h→0} [f(x+h,y)−f(x,y)]/h`. The definition with respect to y uses an increment k in the same way. **A quick general method** is to apply the ordinary differentiation rules to the variable of interest while holding all other variables constant. For example, `∂/∂x(x·cos(y)) = cos(y)`, `∂/∂y(x·cos(y)) = −x·sin(y)`, and `∂/∂x(y·x²+y²) = 2yx + 0 = 2xy`.

Use `DERVX`, `DERIV`, or `∂` (the partial derivative symbol) from the command catalog. See Chapter 13 for details. **`DERVX` differentiates only with respect to the default CAS variable VX, usually X on the `variable` key.** For other variables use `DERIV` or `∂` with the desired variable. Confirm the entry in the command catalog and use `read_stack` to obtain the actual first partial derivative.

## Higher-order and mixed partial derivatives

The pure second partial derivatives are `∂²f/∂x² = ∂/∂x(∂f/∂x)` and `∂²f/∂y² = ∂/∂y(∂f/∂y)`. The mixed (cross) partial derivatives are `∂²f/∂y∂x = ∂/∂y(∂f/∂x)` and `∂²f/∂x∂y = ∂/∂x(∂f/∂y)`. The order of the variables in the denominator specifies the order of differentiation. When the relevant derivatives are continuous, `∂²f/∂y∂x = ∂²f/∂x∂y`. The same approach extends to third, fourth, and higher orders. On the calculator, **repeat differentiation as many times as needed**, applying each derivative to the preceding result with respect to the desired variable.

## Chain rule and total differentials

For `z=f(x,y)`, `x=x(t)`, and `y=y(t)`, the derivative of the composite function with respect to `t` is `dz/dt = (∂z/∂x)(dx/dt) + (∂z/∂y)(dy/dt)`. The example gives calculator output in the form `d1y(t)·d2z(x(t),y(t)) + d1x(t)·d1z(x(y),y(t))`. Here `d1` denotes differentiation with respect to argument 1, as in `d1y(t)=dy/dt`, and `d2` denotes differentiation with respect to argument 2, as in `d2z=∂z/∂y`. Similarly, `d1z=∂z/∂x`. Multiplying both sides by `dt` gives the **total differential** `dz = (∂z/∂x)dx + (∂z/∂y)dy`. For `x=x(u,v)` and `y=y(u,v)`, apply the chain rule separately to `u` and `v`.

## Extrema of functions of two variables

A **necessary condition** for `z=f(x,y)` to have an extremum at a differentiable interior point `(x0,y0)` is that `∂f/∂x=0` and `∂f/∂y=0`. The following **sufficient conditions** apply at a point where both first derivatives vanish. Compute the discriminant `Δ = (∂²f/∂x²)(∂²f/∂y²) − (∂²f/∂x∂y)²`. When `Δ>0`, the point is a local maximum if `∂²f/∂x²<0` and a local minimum if `∂²f/∂x²>0`. When `Δ<0`, it is a **saddle point**, with opposite types of extrema in different directions, for example along x and y. To apply the test, set the gradient equal to zero and solve for the critical points. Substitute each point into the discriminant Δ and `∂²f/∂x²` to classify it.

## Analyzing extrema with HESS

**HESS** takes a function of n variables `φ(x1,…,xn)` and a vector of variables `['x1','x2',…,'xn']`. It returns three objects on the RPN stack, the Hessian matrix `H=[hij]=[∂²φ/∂xi∂xj]`, the gradient `grad φ=[∂φ/∂x1,…,∂φ/∂xn]`, and the variable list `['x1'…'xn']`. RPN mode makes the results easy to inspect. Level 2 contains the gradient, which you set equal to zero to find the critical points. Level 3 contains the matrix of second partial derivatives.

The manual outlines this RPN entry for `f(X,Y)=X³−3X−Y²+5`.

```
'X^3-3*X-Y^2+5'    # Symbolic expression. Use quote for symbolic entry and the variable key or alpha mode for X
['X','Y']          # Vector of variables
HESS               # Compute the Hessian. Select HESS from the command catalog
SOLVE              # Set the gradient to zero and solve for the critical points
μ/lock unpack      # Unpack the solution vector onto the stack. The manual shows μ. Check the menu for OBJ→/→LIST
's1' store  's2' store   # Store the two critical points separately
```

The critical points (X,Y) are `(-1,0)` and `(1,0)`. Substitute each point into the Hessian and read the entries `a11=∂²φ/∂X²`, `a22=∂²φ/∂Y²`, and `a12=a21=∂²φ/∂X∂Y`. Compute `Δ=(a11)(a22)−(a12)²`. In the manual's example, `(-1,0)` gives `Δ=(−6)(−2)=12>0` and `∂²φ/∂X²<0`, a local maximum. At `(1,0)`, `Δ=(6)(−2)=−12<0` indicates a saddle point.

## Multiple integrals

The double integral `∫∫_R φ(x,y)dA` represents the signed volume under the surface `φ(x,y)` over region R. Writing R as `{a<x<b, f(x)<y<g(x)}` or `{c<y<d, r(y)<x<s(y)}` gives the two orders of iterated integration. In **Equation Writer**, enter the integrals one level at a time. For each one, enter the integral sign, the limits, the integrand, and the variable of integration. **Highlight the entire expression** and press `@EVAL` to evaluate it. The manual's example gives `3/2`. To follow the computation, enable **Step/Step** in CAS MODES. Each press of `@EVAL` advances one step and displays the intermediate result.

## Changes of coordinates and the Jacobian determinant

For the transformation `x=x(u,v)`, `y=y(u,v)`, the Jacobian determinant `|J| = det(J)` is the 2×2 determinant `∂(x,y)/∂(u,v)`. Its first row is `∂x/∂u, ∂x/∂v` and its second row is `∂y/∂u, ∂y/∂v`. The change of variables formula is `∫∫_R φ(x,y) dy dx = ∫∫_R′ φ[x(u,v),y(u,v)]·|J| du dv`, where `R′` is the region corresponding to R in (u,v) coordinates.

## Double integrals in polar coordinates

The conversion from polar to Cartesian coordinates uses `x(r,θ)=r·cosθ` and `y(r,θ)=r·sinθ`. Its Jacobian is `|J| = r`, since the determinant is `cosθ·r·cosθ − (−r·sinθ)(sinθ) = r`. In polar coordinates, `∫∫_R′ φ(r,θ)dA = ∫∫ φ(r,θ)·r dr dθ`, where the region `R′` takes the form `{α<θ<β, f(θ)<r<g(θ)}`. **Include the Jacobian `|J|=r` in the integrand** or the result will be missing a factor.

## Worked example of classifying extrema of a two-variable function with HESS in RPN mode

Use `f(X,Y)=X³−3X−Y²+5`. Press `on` once to return to the main screen (if the calculator is off, first press `on` to power it up). Confirm RPN mode.

```
on
quote            # Start symbolic entry, then enter X^3-3*X-Y^2+5. Use the variable key or alpha mode for X
enter
leftShift/brackets   # Enter the vector ['X','Y']. Use a leftShift combination for [ ] and a rightShift combination for the comma
enter
(HESS)           # Select HESS from the command catalog. Check the menu for the actual path
```

- **Check the HESS output.** Immediately use `read_display_text` / `read_stack`. Level 3 should contain the Hessian matrix of second partial derivatives, level 2 the gradient vector `[∂f/∂X, ∂f/∂Y]`, and level 1 the variable list `['X','Y']`. Check the entries of the matrix and the gradient against the readback.
- **Check the critical points.** Run `SOLVE` from the command catalog to set the gradient equal to zero. With `read_stack`, the critical points should be `(-1,0)` and `(1,0)`. If the result is nested, use the appropriate unpack or vector decomposition command after checking the menu.
- **Check the classification.** Substitute the critical points into the Hessian and use the discriminant `Δ=(a11)(a22)−(a12)²`. The manual gives `(-1,0)` with `Δ=12>0` and `∂²φ/∂X²<0` (a local maximum), and `(1,0)` with `Δ=−12<0` (a saddle point). **These are the manual's expected values. Confirm each with `read_display_text`/`read_stack`. Never substitute a mental calculation for readback.**

## Precautions and common pitfalls

- **`DERVX` differentiates only with respect to VX (X).** For partial derivatives with respect to Y, Z, or another variable, use `DERIV` or specify the variable with `∂`. The default variable used by `DERVX` does not change automatically.
- **Hold the other variables constant.** This is the basis of partial differentiation and explains why the choice between `DERIV`/`∂` and `DERVX` matters.
- **Check continuity before interchanging mixed derivatives.** The identity `∂²f/∂y∂x = ∂²f/∂x∂y` assumes the requisite continuous differentiability here. Check the continuity assumptions before computing higher-order or mixed partials.
- **Use the discriminant to classify extrema.** For `Δ>0` use the sign of `∂²f/∂x²` to distinguish a maximum from a minimum. A point with `Δ<0` is a saddle point. The case `Δ=0` needs further analysis, which this chapter does not cover. Do not guess.
- **Read the HESS outputs by level.** The gradient is on level 2, the matrix on level 3, and the variable list on level 1. Set the gradient equal to zero to obtain the critical point equations. The matrix holds the second derivatives.
- **Include the Jacobian in multiple integrals.** Polar coordinates require `|J|=r`. In general, a coordinate transformation requires the factor `|J|=det(J)`. Omitting it changes the volume or integral.
- **Integrating in Equation Writer.** Highlight the **entire** expression before pressing `@EVAL`. Highlighting only the integrand gives an intermediate result. For the steps, enable Step/Step in CAS MODES.
- **Entering symbols and letters.** Use `quote` to enter expressions or variables symbolically. For letters such as Y and Z, use `alpha` mode or the `variable` key. Check `get_capabilities().keys` for the actual assignments. Inspect any unfamiliar menu before choosing a key.
- **General checks.** Key names are case-sensitive. Use `get_capabilities().keys` as the reference. After each sequence of keystrokes, check `read_display_text`. Use `cancel` on error and press `on` once before each new calculation.
