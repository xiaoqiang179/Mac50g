---
name: hp50g-ch15-vector-analysis
description: "向量分析：梯度、散度、旋度等场论运算与应用。"
whenToUse: "模型做梯度/散度/旋度等向量分析时"
---

# Vector Analysis Applications

## 本章能力与适用场景

本章介绍 HP 50g 上的场论（vector analysis）运算，覆盖来自 CALC 菜单（其 DERIV&INTEG 子菜单）的四个核心函数：`CURL`（旋度）、`DIV`（散度）、`HESS`（Hess 矩阵）、`LAPL`（拉普拉斯算子），另有命令目录（‚N）中的 `POTENTIAL`（标量势）与 `VPOTENTIAL`（矢量势）。

它针对两类对象：标量场——三元函数 φ(x,y,z)，如温度、密度、电荷附近的电压；矢量场——F(x,y,z)=f i+g j+h k。围绕「del / nabla」算子 ∇，给出四类运算：梯度 ∇φ（把标量场变矢量场）、散度 ∇·F（矢量场变标量场）、旋度 ∇×F（矢量场变矢量场）、拉普拉斯 ∇²φ=∇·∇φ。同时覆盖方向导数、Hess 矩阵、标量势与矢量势的求解，以及「无旋场（∇×F=0）⟺ 存在标量势」「∇·F=0 ⟺ 可能存在矢量势」这两条等价判据。本书建议本章练习先把角度制改为弧度。

动手前先确认计算器状态：`get_status` 若 `shutdown=true`（已关机）先按一次 `on` 开机；每次新计算先按一次 `on` 回主界面；每步 `press_keys` 后调用 `read_display_text` 核对，结果以计算器读回（`read_display_text`/`read_stack`）为准，不得心算冒充；出错用 `cancel` 释放按键。这四个函数在 RPN 下通常先压入标量表达式或矢量，再在菜单里选对应函数。

## 梯度与方向导数

- **梯度 grad φ = ∇φ**：标量场的梯度是矢量场。求梯度可直接用函数 `DERIV`（CALC 菜单）。RPN 下形如 `DERIV(表达式, [X,Y,Z])`。
- **梯度程序**：可用 UserRPL 程序封装，存入变量 `GRADIENT`：`<< X Y Z 3 →ARRY DERIV >>`。它只对以 X、Y、Z 为基变量的标量函数生效，其他基变量不适用；RPN 模式输入该程序，切到 ALG 后即可像函数一样调用 `GRADIENT`。
- **HESS 亦可得梯度**：`HESS`（CALC 菜单）输入一个 n 元函数 φ(x1,…,xn) 与变量向量 `['x1' 'x2' … 'xn']`，返回三项：Hess 矩阵 H=[∂²φ/∂xi∂xj]、梯度 grad f=[∂φ/∂x1,…,∂φ/∂xn]、变量列表 `['x1' … 'xn']`。
- **方向导数 Du φ = u·∇φ**：梯度与给定单位向量 u 的点积，表示函数沿该向量的变化率。最大变化率方向是梯度方向（u=∇φ/|∇φ|），其值 =|∇φ|。梯度在某点垂直于等值面 φ=0，据此可写该点切平面方程（用第 9 章方法）。
- 例：φ(X,Y,Z)=X²+XY+XZ，`HESS` 得梯度 `[2X+Y+Z, X, X]`；与 `DERIV(X^2+X*Y+X*Z,[X,Y,Z])` 结果相同。

## 散度 Divergence

- **div F = ∇·F = ∂f/∂x + ∂g/∂y + ∂h/∂z**：把 del 算子与矢量场做「点积」，结果是标量。用函数 `DIV`（CALC 菜单/DERIV&INTEG）。例如 F(X,Y,Z)=[XY, X²+Y²+Z², YZ]，其散度在 ALG 模式下直接对矢量调用 `DIV` 得到 `4Y`。

## 拉普拉斯 Laplacian

- **∇²φ = ∇·∇φ = ∂²φ/∂x² + ∂²φ/∂y² + ∂²φ/∂z²**：散度作用于梯度得到拉普拉斯算子，作用于标量函数得标量。用函数 `LAPL`（CALC 菜单/DERIV&INTEG）。例：φ(X,Y,Z)=(X²+Y²)cos(Z)，对之调用 `LAPL`。方程 ∇²φ=0 称为拉普拉斯方程（Laplace's equation）。

## 旋度 Curl

- **curl F = ∇×F**：把 del 算子与矢量场做「叉积」（用行列式展开），结果是矢量场。用函数 `CURL`（CALC 菜单/DERIV&INTEG）。例：F(X,Y,Z)=[XY, X²+Y²+Z², YZ]，对之调用 `CURL` 求旋度。

## 无旋场与标量势

- **标量势 φ**：若存在 φ 使 F=∇φ，即 f=∂φ/∂x、g=∂φ/∂y、h=∂φ/∂z，则 φ 是 F 的（标量）势函数。判据：∂f/∂y=∂g/∂x、∂f/∂z=∂h/∂x、∂g/∂z=∂h/∂y 三式均成立；任一不成立则势不存在，`POTENTIAL` 会报错误信息。用函数 `POTENTIAL`（命令目录 ‚N）。例：F=xi+yj+zk，势为 φ=(x²+y²+z²)/2；而 F=(x+y)i+(x−y+z)j+xz k 因 ∂f/∂z≠∂h/∂x 而无势。
- **无旋场 ⟺ 存在势**：上述三条件等价于 ∇×F=0。旋度为 0 的场称无旋场（irrotational），必然存在标量势。用 `CURL` 验证：F=(x+y)i+(x−y+z)j+xz k 的旋度非 0（有旋场），F=xi+yj+zk 旋度为 0（无旋场）。

## 矢量势 Vector potential

- **矢量势 Φ**：若存在矢量函数 Φ=φ i+ψ j+η k 使 F=∇×Φ，则 Φ 是 F 的矢量势。分量关系：f=∂η/∂y−∂ψ/∂x、g=∂φ/∂z−∂η/∂x、h=∂ψ/∂x−∂φ/∂y。存在条件 ∇·F=0（∂f/∂x+∂g/∂y+∂h/∂z=0）；不满足则该势不存在，`VPOTENTIAL` 报错。用函数 `VPOTENTIAL`（命令目录 ‚N）。例：F=−(yi+zj+xk) 得 Φ=(−x²/2)j+(−y²/2+zx)k。
- **不唯一**：一个 F 可有多个矢量势。例：`CURL` 作用于 Φ1=[X²+Y²+Z², XYZ, X+Y+Z] 得 F=[1−XY, 2Z−1, ZY−2Y]，而对该 F 用 `VPOTENTIAL` 得 Φ2=[0, ZYX−2YX, Y−(2ZX−X)]，二者不同但都给出同一 F。例：F=[X+Y, X−Y, Z²] 因 ∇·F≠0 而报错。

## 实操示例（RPN，用 HESS 求梯度）

以 φ(X,Y,Z)=X²+XY+XZ 求梯度为例。先按一次 `on` 回主界面并确认处于 RPN 模式，然后：

```
on
rightShift 单引号  X rightShift 平方  add  X multiply  Y  add  X  multiply  Z  右单引号  enter
rightShift 方括号  X 空格  Y 空格  Z  右方括号  enter
（在 CALC/DERIV&INTEG 菜单或命令目录中调用）HESS
```

每次 `press_keys` 后调用 `read_display_text` 核对：第一行回车后应回显含 `X^2+X*Y+X*Z` 的表达式，第二行回车后回显矢量 `[X. Y. Z.]`（或 `[X Y Z]`，视当前系统而定）。调用 `HESS` 后用 `read_stack` 读数：能找到梯度矢量 `[2X+Y+Z, X, X]`，另有 Hess 矩阵与变量列表 `['X' 'Y' 'Z']` 在栈的其他层——梯度具体位于栈的哪一层由 `read_stack` 实际读回决定，不要按固定层号心算。也可改用单个 `DERIV`：按 `round` 进入命令目录选 `DERIV`，入参 `'X^2+X*Y+X*Z'` 与 `[X,Y,Z]` 得同一梯度，两种结果互为验证。核对通过后如需再算，按一次 `on` 清场。

## 注意事项 / 常见坑

- `HESS` 一次返回三项对象（Hess 矩阵、梯度、变量列表），务必用 `read_stack` 逐层确认，不要默认梯度在某一固定栈层。
- `POTENTIAL`/`VPOTENTIAL` 位于命令目录（‚N），`CURL`/`DIV`/`HESS`/`LAPL` 位于 CALC/DERIV&INTEG；菜单路径因固件可能有差异，不确定时在菜单里确认，不要臆造软键。
- 势存在性有硬判据：标量势需三组混合偏导相等（等价于 ∇×F=0），矢量势需 ∇·F=0；不满足时函数直接报错，此时应回头检查场本身。
- 混用「标量势」与「矢量势」：二者对 F 的假设不同（一个用梯度、一个用旋度），别混淆。
- 键名大小写敏感，以 `get_capabilities().keys` 为准；每步 `press_keys` 后都 `read_display_text` 核对，出错用 `cancel`，开始新计算先按一次 `on`。
