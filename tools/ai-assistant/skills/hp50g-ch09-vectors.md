---
name: hp50g-ch09-vectors
description: "向量输入、点积/叉积、范数/单位化、向量运算与几何应用。"
whenToUse: "模型处理向量、计算点积叉积或范数时"
---

# Vectors

## 本章能力与适用场景

本章介绍 HP 50g 上向量的输入与运算。这里的「向量」既指数学上由两个或更多元素排成的行或列数组（如 `[1, -3, 5, 2]`），也指物理上表示位置、速度、加速度、力、力矩、角动量等量的二/三维向量（如 `A = [Ax, Ay, Az]`）。它覆盖：如何输入向量，如何存取与拆分其元素，如何做点积/叉积/范数，如何在矩形/柱坐标/球坐标三种系统间切换，以及合力、向量夹角、力臂力矩、平面方程等几何应用。

开始前先确认计算器状态：`get_status` 若 `shutdown=true`（已关机），先按一次 `on` 开机；每次新计算前先按一次 `on` 回到主界面；每步 `press_keys` 后都调用 `read_display_text` 核对，结果以计算器读回（`read_display_text` / `read_stack`）为准，出错用 `cancel` 释放按键。

## 输入向量

方法一：在堆栈直接输入。按下组合键打开方括号 `[`，逐个输入分量，分量间用逗号（`rightShift` 相关组合键）或空格分隔。ALG 模式用逗号分隔，RPN 模式可用逗号或空格。输入完毕按 `enter`，计算器会把元素用空格分隔回显。方括号与逗号的具体键位以 `get_capabilities().keys` 为准，不确定先读屏确认。

方法二：使用 Matrix Writer（`leftShift` 组合进入，菜单项 `MTRW`）。它像一个行列电子表格，输入向量只需填最上面一行。首层软键有 `@EDIT`、`@VEC`、`@GO→`、`@GO↓`，第二层有 `@+ROW`、`@-ROW`、`@+COL`、`@-COL`、`@→STK`、`@GOTO`。要点：始终让 `@VEC` 与 `@GO→` 选中，否则生成的是「一行多列」矩阵而非向量；`@GO↓` 选中时向下生成「多行一列」。每个分量后按 `enter`，最后按两次 `enter` 关闭。

方法三：函数 `→ARRY`（函数目录 `leftShift` + 目录键，或 `PRG/TYPE` 菜单）。RPN 下先按期望顺序压入 n 个元素，再压入元素个数 n，调用 `→ARRY` 把栈上这些对象合成一个 n 元向量，栈顶上方第一个对象成为第一元素。

## 存取与拆分元素

把向量存入变量 `A` 后，可用索引 `A(i)`（i 为不超过向量长度的整数）取第 i 个元素。ALG 模式直接输入 `A(3)`；RPN 模式输入 `'A(3)'` 后 `enter`。也可用方程书写器（`leftShift` 组合）写出含元素的表达式。

改元素用 `PUT`（命令目录或 `PRG/LIST/ELEMENTS`）：ALG 为 `PUT(array, 位置, 新值)`。RPN 模式可给特定元素重新存值：`4.5` `enter` `'A(3)'` `enter` `K`，再用 `rightShift` + 变量名读回验证。此类「直接存值」在 ALG 模式会报 `Invalid Syntax`。

向量长度用 `SIZE`（命令目录或 `PRG/LIST/ELEMENTS`）。函数 `V→` 把向量拆成分量：ALG 返回一个列表，RPN 把各分量压栈并在栈底放长度。`→V2`/`→V3` 在 RPN 下分别用栈层 1/2 或 1/2/3 的值构建二维、三维向量。

## 向量基本运算

- 取负：`negate`（变号键），得 `[-A1, -A2, -A3]`。
- 加减：直接 `add` / `subtract`，要求两向量长度相同，否则报 `Invalid Dimension`。
- 标量乘除：`multiply` / `divide`，如 `k·A` 与 `A/k`（等同 `(1/k)·A`）。
- 范数：函数 `ABS` 作用于向量得模长 `|A| = sqrt(Ax²+Ay²+Az²)`；也可由 `leftShift` 组合键直接调用。

## MTH/VECTOR 菜单

`leftShift` 组合进入 MTH 菜单，内含面向向量的子菜单 `VECTOR`。常用函数：

- `ABS`：向量的范数（模长）。
- `DOT`：同长两向量的点积（标量），`A·B = |A||B|cosθ`；不同长报 `Invalid Dimension`。
- `CROSS`：两维×两维、三维×三维、或二维×三维向量的叉积。二维按 `[Ax, Ay, 0]` 处理，结果沿 z 方向（形如 `[0, 0, Cz]`）；长度非 2 或 3 报 `Invalid Dimension`。
- `→V`：把向量拆成分量（ALG 回列表，RPN 压栈）。
- `→V2` / `→V3`：RPN 下用栈值构建二/三维向量。
- `RECT` / `CYLIN` / `SPHERE`：切换矩形（Cartesian）、柱坐标（极坐标）、球坐标系统。

## 坐标系统

坐标系决定向量的显示与解释。选 `RECT` 时顶部显示 XYZ 字段，按 (x,y,z) 分量显示，如 `[3,2,5]` 表示 `3i+2j+5k`。选 `CYLIN` 时顶部显示 R∠Z 字段，柱坐标向量按 `(r, θ, z)` 显示；选 `SPHERE` 时顶部显示 R∠∠ 字段，球坐标按 `[ρ, θ, φ]` 显示。输入柱/球向量时分量前加角度字符 ∠（`~` + `rightShift` 组合）。注意：柱坐标系统激活时输入整数分量，计算器仍按 Cartesian 显示（整数是为 CAS 保留的）；要强制转极坐标，请把分量写成带小数点的实数，如 `[2., 3., 5.]`。

## 几何应用示例

- **合力**：把各力向量相加，如 `[3,5,2]`、`[-2,3,-5]`、`[2,0,3]` 求和得 `R = [3,8,-6]`。
- **向量夹角**：`θ = ACOS(A·B / (|A||B|))`，先 DOT、再取范数、相除、反余弦。
- **力臂力矩**：`M = CROSS(r, F)`，`|M| = |r||F| sinθ`。
- **平面方程**：给定点 P0 与法向量 N，用 `N·(P−P0) = 0` 后接 `EXPAND` 得到方程。

## 行向量 / 列向量 / 列表转换

列向量用「外层括号套内层括号」输入，如 `[[1.2],[2.5],[3.2]]`。RPN 下用 `OBJ→`（拆对象）、`→LIST`（建列表）、`→ARRY`（建向量/矩阵）、`DROP`（删元素，等同 `delete` 键）完成转换；也可把这些步骤合成 UserRPL 程序存入变量，如行向量转列向量的 `RXC = << OBJ→ 1 + →ARRY >>`。向量（或矩阵）转列表用函数 `AXL`（命令目录）。其转换关系：行↔列用 `OBJ→`+`→ARRY`，列表↔向量用 `OBJ→`+`→LIST`/`AXL`。

## 实操示例

以 RPN 模式求合力为例。先确认 RPN 模式并按一次 `on` 回到主界面，之后逐步：

```
[leftShift 开启向量括号] three five two [rightShift 闭合括号] enter
[leftShift] negate two three negate five [rightShift 闭合括号] enter
[leftShift] two zero negate three [rightShift 闭合括号] enter
add
add
```

每次 `press_keys` 后调用 `read_display_text` 核对：两处回车后应分别回显 `[3. 5. 2.]` 与 `[-2. 3. -5.]`；最后两次 `add` 后栈顶应显示 `[3. 8. -6.]`（即合力 `R = 3i+8j−6k`）。方括号具体键位请先由 `get_capabilities().keys` 确认再执行，不要心算冒充结果；读回确认后如需再算，可按一次 `on` 清场。

一点题：点积/叉积/范数可直接用函数 `DOT`、`CROSS`、`ABS`，在 MTH/VECTOR 菜单里按 `soft1`–`soft6` 选择对应函数。

## 注意事项 / 常见坑

- 向量与「一行多列」矩阵是不同对象：Matrix Writer 里未选中 `@VEC` 时生成的是矩阵。
- 加减与点积要求两向量长度相同，否则 `Invalid Dimension`。
- 叉积只接受长度为 2 或 3 的向量，否则 `Invalid Dimension`。
- 向量显示按当前坐标系默认呈现：柱/球坐标系统下只有实数分量才转换成相应坐标形式，整数分量保持 Cartesian。
- ALG 模式不能对元素直接存值（`Invalid Syntax`），改元素请用 `PUT`。
- 二维向量参与叉积时按 `[Ax, Ay, 0]` 处理，结果为沿 z 方向的向量。
- 键名大小写敏感，以 `get_capabilities().keys` 为准；每步 `press_keys` 后都要 `read_display_text` 核对，出错用 `cancel`，开始新计算先按一次 `on`。
