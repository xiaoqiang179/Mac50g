---
name: hp50g-ch04-complex-numbers
description: "复数的直角/极坐标表示、输入与显示切换、复数四则与函数、共轭/幅值/相角。"
whenToUse: "模型处理复数输入、复数运算或坐标形式转换时"
---

# Calculations with complex numbers

## 本章能力与适用场景

本章讲述在 HP 50g 上处理复数的输入与运算：把复数 `z = x + iy` 以直角（Cartesian）形式输入、
用 `(x,y)` 有序对显示与输入；切换到极坐标（polar/cylindrical）并来回转换；对复数做四则运算、
取负、求共轭；用 CMPLX 菜单里的函数求实部/虚部、幅值（模）、辐角、单位化与共轭；以及把实数
章节里常见的函数（乘幂、根、对数、三角、双曲、特殊函数等）直接施加到复数上。适合在「遇到的数
带上虚部 i、或结果的显示想按幅角形式呈现」时查阅。

先确认计算器状态：`get_status` 若 `shutdown=true`（已关机），先按一次 `on` 开机；每次新计算前
先按一次 `on` 回到主界面；每步 `press_keys` 后都用 `read_display_text` 核对，结果以计算器读回
（`read_display_text` / `read_stack`）为准，不要心算冒充；出错用 `cancel` 释放按键。

## 定义速览

- 复数 `z = x + iy`，其中 `x = Re(z)` 为实部、`y = Im(z)` 为虚部，`i` 满足 `i² = −1`。可视为平面
  上一点 `P(x,y)`，x 轴为实轴、y 轴为虚轴。
- 直角（Cartesian）表示两种写法：`x + iy`，或有序对 `z = (x,y)`。
- 极坐标表示 `z = r·e^(iθ) = r·cosθ + i·r·sinθ`，其中幅值（模）`r = |z| = √(x²+y²)`，辐角
  `θ = Arg(z) = arctan(y/x)`。二者关系由欧拉公式 `e^(iθ) = cosθ + i·sinθ` 联结。
- 共轭 `z̄ = x − iy`（关于实轴的镜像），取负 `−z = −x − iy`（关于原点）。

## 设置 COMPLEX 模式

处理复数前可把计算器设为复模式，方法：按 `mode`（M）打开模式设置，进入 CAS 屏幕（相关软键
`CAS`），用方向键把 `_Complex` 选项打上勾（用相应软键如 `CHK` 切换勾选），然后按确认软键两次回到
栈。具体屏幕布局与勾选软键以 `get_capabilities().keys` 与实际读屏为准，不确定先读屏确认。

## 输入复数

- **有序对 *x + iy* 形式**（如 `(3.5,-1.2)`）：在栈中打开圆括号 `(`，输入实部、逗号 `,`、虚部，
  关闭圆括号 `)`，按 `enter`。括号由左 Shift 组合键（`leftShift` 相关键）、逗号由右 Shift 组合键
  （`rightShift` 相关键）输入——这两个键位先由 `get_capabilities().keys` 确认，不确定读屏。结果
  计算器恒以有序对 `(x,y)` 形式返回。
- **ALG 模式**：按书写顺序直接输入，如 `3.5 - 1.2* i`，用 `subtract` 表减号、`multiply` 表乘号。
- **单位虚数 i**：组合键 `leftShift` + `toolbox`（即 TOOL 键的左移位 `i`）在表达式中插入 `i`。
  CAS 为 APPROX 时 `i` 以有序对 `(0,1)` 进入，EXACT 时以符号 `i` 进入。
- **RPN 模式的变号顺序**：输 `(3.5,-1.2)` 时变号键 `negate` 放在 `1.2` 之后（与 ALG 的 `-1.2`
  顺序相反）。
- 若输入的是单引号包住的代数式（`quote` 相关组合键进入），需用 `evaluate`（EVAL）求值即得复数。

## 坐标系统（极坐标 ↔ 直角）

- 用函数 `CYLIN` 把坐标系统切到柱/极坐标，复数即以 `(r ∠θ)` 幅角形式显示；用 `RECT` 回到直角
  （Cartesian）。`CYLIN`、`RECT` 以及设角度为弧度的 `RAD` 都在命令目录里（目录键 `‚N`）。
- 极坐标下幅值在前、角符号 `∠` 在后；`∠` 角符号用 `~` 加右 Shift 组合键输入。极坐标复数可写成
  `(r ∠θ)` 形式输入，如 `5.2e^(1.5i)` 输入为 `(5.2 ∠1.5)`；若当前是直角系统，输入会自动换算成
  直角 `x = r·cosθ`、`y = r·sinθ`。
- 反过来，在圆柱/极坐标系统（先 `CYLIN`）下输入一个实数有序对 `(3.,2.)`，会以极坐标形式显示。
  角度单位由当前选择决定：弧度用 `RAD` 得到。手册示例默认弧度制。

## 复数四则与基础函数

- 四则 `add`/`subtract`/`multiply`/`divide` 与实数一致，遵循代数规则，但始终用 `i² = −1`。如
  `(3+5i)+(6-3i)` 实部 `3+6`、虚部 `5-3` 分别相加，得有序对 `(9,2)`。
- 取负：`negate`（变号键），如 `−(5−3i) = −5+3i`。
- 之除以共轭：除法把分子分母同乘分母的共轭来化简；倒数函数 `INV` 由 `1/X` 键触发（`reciprocal`）。
- 幅值、辐角、实部、虚部、共轭等函数集中在 CMPLX 菜单，见下节。

## CMPLX 菜单

计算器提供两个 CMPLX 菜单：

- **MTH 菜单里的 CMPLX**：`leftShift` 组合键进入 MTH 菜单（具体键位以 `get_capabilities().keys`
  为准），其含 CMPLX 子菜单。若系统 flag 117 设为 CHOOSE boxes（滚动列表），进入后滚动到 CMPLX 并
  确认；若设为 soft MENU，则各函数直接以底部软键呈现。选中变「软菜单」还是「滚动列表」由 flag 117
  控制，改变后按 `enter` 两次返回主界面。

  常用函数（选项 1～10）：
  - `RE(z)`：取实部；`IM(z)`：取虚部；`C→R(z)`：拆成实部与虚部（返回一个列表，如 `{3. 5.}`）。
  - `R→C(x,y)`：由两个实数合成复数 `(x,y)`。
  - `ABS(z)`：复数幅值（模），或实数的绝对值。求幅值时显示成 `|3.+5.·i|` 这种符号。
  - `ARG(z)`：辐角（角度），以当前角度单位返回（弧度下 `ARG(3.+5.·i)≈1.0303…`）。
  - `SIGN(z)`：单位幅值复数 `z/|z|`；`CONJ(z)`：取共轭；`NEG`：取负。
- **键盘上的 CMPLX**：`rightShift` + `one`（1 键的右移位 `CMPLX`）。与 MTH 内的 CMPLX 相似，含
  `ARG`、`ABS`、`CONJ`、`IM`、`NEG`、`RE`、`SIGN`，并额外含函数 `i`（等效于 `leftShift` +
  `toolbox` 的组合键，用于在表达式中插入单位虚数）。flag 117 设为 CHOOSE 时以滚动列表呈现。

## 把函数应用到复数

实数章节中的许多键盘函数可直接用于复数，得到另一个复数：乘幂、开方 `squareRoot`、`LN`、指数
`e^x`、`LOG`、`10^x`、`SIN`、`COS`、`TAN`、`ASIN`、`ACOS`、`ATAN`，以及 MTH 菜单里的双曲函数
及其反函数、`GAMMA`、`PSI`、`Psi`（特殊函数）。注意两点：

- 三角及其反函数用于复数时，参数不再是角，故当前角度单位对这些函数无影响。
- 函数 `EXPM` 与 `LNP1` 不适用于复数；`GAMMA`、`PSI`、`Psi` 接受复数。

## DROITE：两点直线方程

函数 `DROITE` 以两个复数（两点）为参数，返回过这两点的直线方程 `y = a + bx`。例如连接点
`A(5,-3)` 与 `B(6,2)` 的直线，在 ALG 模式用 `DROITE(5−3i, 6+2i)` 求出。`DROITE` 在命令目录
（目录键 `‚N`）里；配合 `EVAL`（其对 ANS(1) 求值）可把结果化简。

## 实操示例

以 RPN 模式求复数 `3.5−1.2i` 的幅值与辐角为例。

```
leftShift（打开圆括号 `(`） three decimal five
rightShift（输入逗号 ,）  one decimal two negate（输入 -1.2）
[leftShift 关闭圆括号 `)`]  enter      → 栈顶得 (3.5,-1.2)
leftShift，divide（ABS 幅值函数）       → read_display_text/read_stack 读回 3.7
[mode 下角度单位确认，或 RAD 设弧度]
leftShift 组合（或 rightShift+one 的 CMPLX 菜单）取 ARG → 读回 ≈0.33029…
```

每次 `press_keys` 后调用 `read_display_text` 核对：圆括号与逗号的精确键位先由
`get_capabilities().keys` 确认再执行；`ABS` 幅值结果以计算器读回为准（本例读回 `3.7`，与手册的
`r=3.7` 一致），不要心算冒充。读回确认后如需再算，按一次 `on` 清场。

## 注意事项 / 常见坑

- 复数存储恒为直角（Cartesian）坐标，显示形式才受当前坐标系统影响；只有现实数分量才自动换算成
  极坐标形式，字符串/代数式等不含在里面。
- `ABS` 既有实数的绝对值也有复数的幅值，注意区分；`ARG` 返回的角度单位取决于当前角度设置，先确认
  是弧度还是角度，需要弧度用 `RAD`。
- flag 117 决定 CMPLX 是滚动列表（CHOOSE boxes，默认）还是底部软键（soft MENU）；改回后注意按
  `enter` 两次返回。MTH/CMPLX 与 CYLIN/RECT/DROITE 等入口的层级与键位不同，不确定先读屏。
- 三角函数用于复数时参数不再是角，角度单位的设置对这些函数没有影响；`EXPM` 与 `LNP1` 不支持复数。
- 键名区分大小写，以 `get_capabilities().keys` 为准；每步 `press_keys` 后都要 `read_display_text`
  核对，出错用 `cancel`，开始新计算先按一次 `on`；关机态先按一次 `on` 开机。
