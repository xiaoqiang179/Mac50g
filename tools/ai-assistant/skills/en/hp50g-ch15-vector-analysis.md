---
name: hp50g-ch15-vector-analysis
description: "Vector analysis and applications to fields, including gradients, divergence, and curl."
whenToUse: "For vector analysis operations such as finding gradients, divergence, and curl"
---

# Vector Analysis Applications

## Scope and applications

This chapter covers vector analysis on the HP 50g. The DERIV&INTEG submenu of CALC provides four main functions, `CURL` (curl), `DIV` (divergence), `HESS` (Hessian matrix), and `LAPL` (Laplacian). The command catalog (‚N) also contains `POTENTIAL` (scalar potential) and `VPOTENTIAL` (vector potential).

The two types of fields are scalar fields φ(x,y,z), such as temperature, density, or voltage near an electric charge, and vector fields F(x,y,z)=f i+g j+h k. The del or nabla operator ∇ gives four operations. The gradient ∇φ maps a scalar field to a vector field, the divergence ∇·F maps a vector field to a scalar field, the curl ∇×F maps a vector field to a vector field, and the Laplacian is ∇²φ=∇·∇φ. This chapter also covers directional derivatives, the Hessian matrix, and how to find scalar and vector potentials. The criteria used here are “irrotational field (∇×F=0) ⟺ existence of a scalar potential” and “∇·F=0 ⟺ a vector potential may exist.” The manual recommends switching the angle setting to radians before trying these exercises.

Begin by checking `get_status`. If `shutdown=true`, press `on` once to turn the calculator on. Before each new calculation, press `on` once to return to the main screen. After each sequence of keystrokes, check `read_display_text`. Base the result on actual calculator readback (`read_display_text`/`read_stack`). Never substitute a mental calculation. On error, use `cancel` to release the keys. In RPN mode, the usual procedure for the four main functions is to push the scalar expression or vector before choosing the appropriate function from the menu.

## Gradients and directional derivatives

- **Gradient grad φ = ∇φ.** The gradient of a scalar field is a vector field. Compute it directly with `DERIV` in CALC. The RPN arguments correspond to `DERIV(expression, [X,Y,Z])`.
- **Gradient program.** Store the UserRPL program in a variable named `GRADIENT`. The program is `<< X Y Z 3 →ARRY DERIV >>`. It works only for scalar functions in the base variables X, Y, and Z. Other sets of variables require a different program. Enter the program in RPN mode, then switch to ALG mode to call `GRADIENT` like a function.
- **Finding the gradient with HESS.** The CALC function `HESS` takes a function of n variables φ(x1,…,xn) and a variable vector `['x1' 'x2' … 'xn']`. It returns three objects, the Hessian matrix H=[∂²φ/∂xi∂xj], the gradient grad f=[∂φ/∂x1,…,∂φ/∂xn], and the variable list `['x1' … 'xn']`.
- **Directional derivative Du φ = u·∇φ.** The dot product of the gradient with a given unit vector u measures the rate of change in that direction. The maximum rate occurs in the gradient direction (u=∇φ/|∇φ|) and equals |∇φ|. The gradient at a point on the level surface φ=0 is normal to the surface, so you can use it to write the tangent plane equation at that point by the method in Chapter 9.
- For φ(X,Y,Z)=X²+XY+XZ, `HESS` gives the gradient `[2X+Y+Z, X, X]`. The same result follows from `DERIV(X^2+X*Y+X*Z,[X,Y,Z])`.

## Divergence

- **div F = ∇·F = ∂f/∂x + ∂g/∂y + ∂h/∂z.** The dot product of del with a vector field gives a scalar. Use `DIV` in CALC/DERIV&INTEG. For example, given F(X,Y,Z)=[XY, X²+Y²+Z², YZ] in ALG mode, apply `DIV` directly to the vector to obtain `4Y`.

## Laplacian

- **∇²φ = ∇·∇φ = ∂²φ/∂x² + ∂²φ/∂y² + ∂²φ/∂z².** Taking the divergence of the gradient gives the Laplacian. Applied to a scalar function, it returns a scalar. Use `LAPL` in CALC/DERIV&INTEG. For example, enter φ(X,Y,Z)=(X²+Y²)cos(Z) and apply `LAPL`. The equation ∇²φ=0 is Laplace's equation.

## Curl

- **curl F = ∇×F.** The cross product of del with a vector field, computed by expanding a determinant, gives a vector field. Use `CURL` in CALC/DERIV&INTEG. For example, enter F(X,Y,Z)=[XY, X²+Y²+Z², YZ] and apply `CURL` to find the curl.

## Irrotational fields and scalar potentials

- **Scalar potential φ.** If there is a function φ such that F=∇φ, so that f=∂φ/∂x, g=∂φ/∂y, and h=∂φ/∂z, then φ is a scalar potential for F. All three equalities ∂f/∂y=∂g/∂x, ∂f/∂z=∂h/∂x, and ∂g/∂z=∂h/∂y must hold. If any one fails, there is no scalar potential and `POTENTIAL` reports an error. Find `POTENTIAL` in the command catalog (‚N). For example, F=xi+yj+zk has potential φ=(x²+y²+z²)/2. The field F=(x+y)i+(x−y+z)j+xz k has no potential because ∂f/∂z≠∂h/∂x.
- **Irrotational field ⟺ existence of a potential.** The three conditions above are equivalent to ∇×F=0. A field with curl 0 is irrotational and admits a scalar potential under the assumptions of this chapter. Check with `CURL`. For F=(x+y)i+(x−y+z)j+xz k, the curl differs from 0 (a rotational field). For F=xi+yj+zk, the curl is 0 (an irrotational field).

## Vector potential

- **Vector potential Φ.** If a vector function Φ=φ i+ψ j+η k satisfies F=∇×Φ, then Φ is a vector potential for F. The component relations are f=∂η/∂y−∂ψ/∂x, g=∂φ/∂z−∂η/∂x, and h=∂ψ/∂x−∂φ/∂y. The condition for existence is ∇·F=0 (∂f/∂x+∂g/∂y+∂h/∂z=0). If it fails, no vector potential exists and `VPOTENTIAL` reports an error. Use `VPOTENTIAL` in the command catalog (‚N). For example, F=−(yi+zj+xk) gives Φ=(−x²/2)j+(−y²/2+zx)k.
- **Nonuniqueness.** A field F may have several vector potentials. For example, applying `CURL` to Φ1=[X²+Y²+Z², XYZ, X+Y+Z] gives F=[1−XY, 2Z−1, ZY−2Y]. Applying `VPOTENTIAL` to this F gives Φ2=[0, ZYX−2YX, Y−(2ZX−X)]. The two potentials differ but yield the same F. For F=[X+Y, X−Y, Z²], the command reports an error because ∇·F≠0.

## Worked example of finding a gradient with HESS in RPN mode

Find the gradient of φ(X,Y,Z)=X²+XY+XZ. Press `on` once to return to the main screen and confirm RPN mode.

```
on
rightShift single-quote  X rightShift square  add  X multiply  Y  add  X  multiply  Z  closing-quote  enter
rightShift opening-bracket  X space  Y space  Z  closing-bracket  enter
(Select from CALC/DERIV&INTEG or the command catalog) HESS
```

Use `read_display_text` after each sequence of keystrokes. The first entry should display an expression containing `X^2+X*Y+X*Z`. The second should show the vector `[X. Y. Z.]` or `[X Y Z]`, depending on the system. After `HESS`, use `read_stack` to locate the gradient vector `[2X+Y+Z, X, X]`. The other levels hold the Hessian matrix and the variable list `['X' 'Y' 'Z']`. Determine the gradient's actual level from `read_stack`. Do not assume a fixed level or supply a calculated value in place of a reading. Alternatively, use a single `DERIV` command. Press `round` to open the command catalog, select `DERIV`, and supply `'X^2+X*Y+X*Z'` and `[X,Y,Z]`. The two methods should give the same gradient and provide a cross-check. Once verified, press `on` once to return to the starting screen before another calculation.

## Precautions and common pitfalls

- `HESS` returns three objects at once, the Hessian matrix, the gradient, and the variable list. Check each level with `read_stack`. Do not assume a fixed stack level for the gradient.
- Find `POTENTIAL`/`VPOTENTIAL` in the command catalog (‚N) and `CURL`/`DIV`/`HESS`/`LAPL` in CALC/DERIV&INTEG. Menu paths may differ by firmware. Check the menu if unsure and avoid guessing softkeys.
- The existence tests are essential. A scalar potential requires equality of three pairs of mixed partial derivatives (equivalent to ∇×F=0), and a vector potential requires ∇·F=0. If a test fails, the function reports an error. Recheck the field itself.
- Keep scalar and vector potentials distinct. They impose different conditions on F. A scalar potential gives F through a gradient, and a vector potential gives F through a curl.
- Key names are case-sensitive. Use `get_capabilities().keys` as the reference. Check `read_display_text` after each sequence of keystrokes, use `cancel` on error, and press `on` once before each new calculation.
