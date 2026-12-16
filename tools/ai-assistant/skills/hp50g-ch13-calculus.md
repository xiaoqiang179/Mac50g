---
name: hp50g-ch13-calculus
description: "微积分：导数、定积分/不定积分、极限、级数与求和（数值与 CAS）；导数与积分菜单。"
whenToUse: "模型做导数、积分、极限或级数求和时"
---
# Calculus Applications

本章讲解计算器面向微积分的各类运算：极限、导数（含 ∂ 符号与链式法则）、原函数与不定积分、
定积分、以及无穷级数与 Taylor/Maclaurin 展开。这些函数大多挂在 **CALC（微积分）菜单**里，配合
RPN/ALG 输入与 CAS 模式给出结果。适合的时机：需要对表达式求极限、求导、求积分、做级数展开，
或分析函数增减/极值/定义域/符号表时查阅本章。结果都是符号层面的，以计算器真实读回为准。

当要画出函数图形并用导数分析时，会牵涉图形屏与 FCN 菜单（本章只引用其导数分析项）；
微分方程（CALC 第 3 项子菜单）与向量分析函数不在这里讲，另见第 16、15 章。

## CALC（微积分）菜单
- **进入**：CALC 菜单经 `leftShift`+`four`（手册 „Ö，4 键）调出；具体盘位以 `get_capabilities().keys`
  为准，若该组合调出的是别的菜单，就在菜单里确认、或改用命令目录 `CAT`（`rightShift`+`symbolic`）搜索。
- 菜单前四项是子菜单：① 导数与积分（DERIV&INTEG）、② 极限与级数（LIMITS & SERIES）、③ 微分方程
  （第 16 章）、④ 图形（第 12 章）。第 ⑤ 项 **DERVX**、第 ⑥ 项 **INTVX** 直接对 CAS 默认变量求导/求不定积分。
- 默认初值前先按一次 `on` 回主界面；每段连续按键后都要 `read_display_text` 核对再走下一步。

## 极限（Function lim）
- 入参：一个表达式 + 计算极限处的值。ALG 写作 `lim(f(x),x=a)`；RPN 先把函数压栈，再压入表达式
  `'x=a'`，最后执行 `lim`。入口：命令目录 `CAT`（`rightShift`+`symbolic`）搜 `lim`，或 CALC 第 ② 项 `LIMITS & SERIES` 菜单。
- 无穷大：`„è`（0 键的左 Shift），如极限趋向 `x=∞` 就把值写成无穷大。
- 单侧极限：给变量的值加上 `+0`（右极限）或 `-0`（左极限）。例如 `lim(x-1, x=1+0)` 是从右侧逼近 1。
- `LIMITS & SERIES` 菜单另含 `DIVPC`（两多项式相除并展开为级数）、`TAYLR0`、`TAYLR`、`SERIES` 等。

## 实操示例（RPN 计算极限）

真实 ROM 2.15 验证（RPN、`R=`），以 `lim (SIN(X)-X)/X^3`（X→0）为例：

1. 构造表达式：`quote` 进入代数输入，`leftShift`+`subtract` 生成括号 `()`（光标在内），依次 `sine variable right subtract variable right divide variable power three`，屏幕应为 `(SIN(X)-X)/X^3`，按 `enter` 入栈；`read_stack(level=1)` 的 `formula` 应为 `(SIN(X)-X)/X^3`。
2. 构造极限点：`quote variable`，按住 `rightShift` 按 `negate`（输入 `=`），再 `zero enter`；`read_stack(level=1)` 应为 `X=0`。
3. 执行：`leftShift`+`four` 打开 `CALC MENU` → `down` 选中 `2. LIMITS & SERIES...` → `enter` → 菜单中出现 `2. liM`，`down` 选中后 `enter`（或 `two` + 确认键）。
4. 读屏应为精确结果 `-1/6`；`read_stack(level=1)` 现可解码为 `-1/6`。

## 导数（DERIV / DERVX / ∂）
- **DERIV(f, 变量)**：对任意指定变量求导，需给表达式与变量名两个参数；**DERVX(f)**：仅对 CAS 默认变量
  VX（通常 `X`）求导，只需一个参数。两者都在 `CALC/DERIV&INTEG` 子菜单；DERVX 也直接出现在 CALC 第 ⑤ 项。
- **∂ 符号**：`‚¿`（T 键）用于在栈或方程书写器（EQW）里写导数。按 ∂ 后紧接自变量，再跟一对括号括住
  被导函数，如 `d(sin(r),r)`。EQW 里按 `‚¿` 会出现 ∂/∂(…)，光标停在分母处先填变量，再用 `™` 到括号间
  填函数；用 `—` 上移四次选中整式后按 `@EVAL` 求值。
- 注意：∂ 形式上表示偏导，但计算器不区分常/偏导数，都用同一符号；把结果誊到纸上时要自行区分。
- 链式法则：`d{f[g(x)]}/dx = (df/dg)·(dg/dx)`；计算器用 `d1`（首页面版写为 d1）表示明确自变量下的
  一阶导数。
- 对「方程」求导：用 DERIV 或 ∂ 时保留等号；用 DERVX 时会把所有项移到等号左边并去掉等号（隐式视为 =0）。
- 高阶导数：对同一表达式重复应用求导函数即可，如二阶导先求一次再对结果再求一次。

## 原函数与不定积分（INT / INTVX / RISCH / SIGMA / SIGMAVX）
- 不定积分 `∫f(x)dx = F(x)+C`（C 为常数）。函数：`INT`（任意变量，需表达式+变量名+求值点）、`RISCH`
  （任意变量，需表达式+变量名）、`SIGMA`（任意变量，面向含阶乘等取整函数的被积函数）、`INTVX`（仅 VX，
  只要表达式）、`SIGMAVX`（仅 VX，面向取整函数）。都在 `CALC/DERIV&INTEG` 菜单；INTVX 也在 CALC 第 ⑥ 项。
- SIGMA/SIGMAVX 的输出是「离散导数」，只在整数上有意义（如含 `!` 阶乘的被积式）。
- **分部积分**：`IBP(u(X)*v'(X), v(X))` 返回 `u(X)*v(X)` 与 `-v(X)*u'(X)` 两项（分部积分公式右端），
  下一步需自行处理。积分的快捷算法：`PREVAL(f(x),a,b)` 直接返回 `f(b)-f(a)`（x 取 VX）。
- 部分分式：`PARTFRAC`（见第 5 章）把复杂分式拆成简单分式，便于逐项积分；章节示例即先拆再积。

## 定积分
- 定积分 `∫ₐᵇf(x)dx = F(b)-F(a)`。直接对栈上四参数求值用 **`rightShift`+`tangent`**（`∫` 命令；
  注意 `leftShift`+`tangent` 是 `ATAN(`）。该命令立即按下限、上限、被积函数、积分变量的顺序从
  栈顶取四个参数，ALG 和 RPN 下都可用栈运算准备这四个对象；参数不足四个会报 `Too Few Arguments`。
- 也可先用 `INTVX`/`INT` 求原函数，再用 `PREVAL(f,a,b)` 代入上下限；EQW 的 `‚Á` 可插入积分模板，
  占位符依次为下限、上限、被积函数、积分变量。
- 若 `X` 已被数值赋值，`variable`+`enter` 会得到数值而非符号；用 `quote`+`variable`+`enter` 压入 `'X'`，
  必要时用 TOOL 菜单 `PURGE` 清除旧的 `X` 变量。
- **分步求值**：在 CAS MODES（第 1 章）打开 Step/Step 后，按 `@EVAL` 会逐步展示链式法则、有理化、化简等
  中间步骤，直到再次求值不再改变为止。

## 无穷级数与 Taylor / Maclaurin
- 无穷级数形如 `Σ n=0..∞ h(n)(x−a)ⁿ`，每项系数 h(n) 依赖指数 n。Taylor 展开在 x=x₀：`f(x)=Σ f⁽ⁿ⁾(x₀)/n!·(x−x₀)ⁿ`；
  x₀=0 时称 Maclaurin 级数。实际通常用 k 阶 Taylor 多项式 P_k(x) 近似，余项 R_k(x) 记为 `O(h^(k+1))`，
  h=x−x₀ 很小时项越多余项越小。
- **TAYLR0**（手册亦有 TAYLOR0）：对 VX 表达式在 X=0 附近做 Maclaurin 展开，最高/最低幂差为 4；
  在 `CALC/LIMITS & SERIES` 菜单。**TAYLR(f(x−a),x,k)**：对任意变量 x 在点 a 附近做 k 阶 Taylor 展开。
- **SERIES**：入参为被展开函数 f(x)、变量名（Maclaurin）或 `'变量=值'`（Taylor 展开点）、以及阶数。
  返回**两个输出对象**：一个含 4 项的列表（①展开点处双向极限 ②a 附近等价式 ③Taylor 多项式表达式 ④余项阶数），
  以及 h=x−a 的表达式（当第二参是 `'x=a'` 时）。输出量大，建议在 RPN 下用；按 `ƒ` 丢栈层 1，
  再按 `μ` 解包列表看明细。

## 图形与导数分析（FCN 菜单）
在图形屏里可对 y=f(x) 做导数分析：`FCN` 菜单含 **SLOPE**（切线斜率）、**EXTR**（极值）、**F'**（导函数）、
**TANL**（切线方程）。流程示例（以 y=TAN(X)）：`„ô` 进 PLOT SETUP，TYPE 设 FUNCTION、`'TAN(X)'`、独立变量
`X`、`@@OK@@`；`„ò` 进 PLOT，H-VIEW 设 −2..2、V-VIEW 设 −5..5，`@ERASE@DRAW`；`@TRACE@(X,Y)@` 移光标到某点，
`@FCN@ @SLOPE` 得斜率（示例约 4.45），`@TANL` 得切线方程并同图绘制。斜率与切线会写进栈。

## 分析辅助（DOMAIN / TABVAL / SIGNTAB / TABVAR）
- **DOMAIN**（命令目录 `CAT`，`rightShift`+`symbolic`）：给出函数的**定义域**，用一组数与说明表示（`+` 为有定义，`?` 为无定义）。
- **TABVAL(f(X), {a,b})**（函数目录或 CALC 的 GRAPH 子菜单）：对给定定义域列表返回输入值与对应值域。
- **SIGNTAB(f)**（命令目录 `CAT`，`rightShift`+`symbolic`）：给出函数在定义域上的**符号表**（正/负），如 TAN(X) 在 −π/2..0 为负、0..π/2 为正；
  主定义域之外可能不给出信息。
- **TABVAR(f(VX))**（函数目录或 CALC 的 GRAPH 子菜单）：返回**变分表**。RPN 下层 3 是函数、层 2 是两张列表
  （独立变量 / 因变量的增减变化）、层 1 是展示如何计算变分表的**图形对象**。看完按 `˜` 展开、`$` 复原、
  `ƒ` 逐层丢栈。章节示例：分析 `Y=X³-4X²-11X+30`，得 X∈(−∞,−1) 增、X=−1 极大 36，递减至 X=11/3、极小 −400/27，此后递增到 +∞。

## 用导数求极值
f'(x)=0 处为驻点；f''(x)<0 为局部极大、f''(x)>0 为局部极小；区间端点另需比较。示例：
对 `X³-4X²-11X+30` 求导并解 f'(x)=0 得两驻点 x=11/3 与 x=−1；f''(11/3)=14>0 为极小，f''(−1)=−14<0 为极大，
再由 f(−1)>f(11/3) 验证。

## 实操示例（RPN 用 DERVX 对 `X³-4X²-11X+30` 求导）
1. `get_capabilities` 取权威键名，`get_status` 确认未关机（`shutdown=true` 先按 `on` 开机）。
2. 先按一次 `on` 回主界面，清残留输入/菜单。
3. 把待导函数送入栈。RPN 需用单引号括起，例如输入代数对象 `'X^3-4*X^2-11*X+30'`（字母 `X`、乘幂 `^`、
   单引号等具体键名以 `get_capabilities().keys` 为准），按 `enter`。
4. 打开 CALC 菜单：`press_keys(["leftShift","four"])`；`read_display_text` 确认菜单后选第 ⑤ 项 **DERVX**
   （CHOOSE 框里用 `down`/`ok` 定位并确认）。
5. 验证：`read_display_text` 看结果；`read_stack(level=1)` 读回应为 `'3*X^2-8*X-11'`——只报告计算器读回的值，
   不要心算冒充。结果不符就 `cancel` 释放按键，回到第 3 步重来。

```
press_keys(["on"])
press_keys(["'", "X", "power", "three", "subtract", ...])   # 待导函数，键名以 get_capabilities 为准
press_keys(["leftShift", "four"])                            # CALC 菜单
read_display_text()   # 核对菜单标签，定位 5. DERVX
press_keys(["softN", ...])                                   # 以 read_display_text 实际标签为准
read_stack(level=1)   # 预期 '3*X^2-8*X-11'
```

## 实操示例（ALG 用 DERVX 对 X² 求导）

在 `ALG` 主屏且 CAS 默认变量为 `X` 时，可直接在当前模式求导。

1. 按住 `leftShift` 后按 `four` 打开 `CALC MENU`，释放 Shift 并读屏。
2. 菜单首项 `DERIV. & INTEG.` 高亮时，按四次 `down` 移到第 5 项 `DERVX`，再按 `enter`。输入行应显示 `DERVX(`。
3. 按 `variable`、`power`、`two` 输入 `X^2`，按 `enter` 求值。另一个带括号的表达式同样应先核对输入行。
4. 真实 LCD 的结果为 `X·2`，与 `2*X` 等价。读取 level 1 时优先使用已解码的代数对象。

## 实操示例（ALG 模式用栈参数计算定积分）

真实 ROM 2.15 验证（`ALG` 模式、精确模式 `R=`），以 `X^4*(1-X)^4/(1+X^2)` 在 0 到 1 的定积分为例：

1. `get_status` 确认已开机；关机先按 `on`。读屏确认顶栏为 `ALG` 与 `R=`。
2. 确保 `X` 是符号变量：若 `variable`+`enter` 得到数值，先 `quote`+`variable`+`enter` 压入 `'X'`，
   再打开 `toolbox` 按 `soft5`（PURGE）清除旧 `X` 变量，重新 `variable`+`enter` 读回应为 `'X'`。
3. 清栈（`soft6` = CLEAR），压入积分限：`zero` `enter`、`one` `enter`；栈底到栈顶为 `0, 1`。
4. 用栈运算构造被积函数并压入变量：
   - `variable` `enter` → `'X'`，`four` `enter`，`power` → `X^4`；
   - `one` `enter`，`variable` `enter`，`subtract`，`four` `enter`，`power` → `(1-X)^4`，
     `multiply` → `X^4*(1-X)^4`；
   - `one` `enter`，`variable` `enter`，`two` `enter`，`power`，`add` → `1+X^2`，
     `divide` → `X^4*(1-X)^4/(1+X^2)`；
   - `variable` `enter` 压入 `'X'`。四项顺序为 `0, 1, 被积函数, 'X'`。
5. 按住 `rightShift` 按 `tangent` 释放：精确结果读回为 `-(7·π−22)/7`（即 `22/7−π`），
   `read_stack(level=1)` 的 formula 为 `-((7*π-22)/7)`。
6. 数值核对（可选）：再 `enter` 复制结果，按 `rightShift`+`enter` 把顶栏 `R=` 切为 `R~`，
   按 `evaluate` 得 `1.26448927143E-3`；再按 `rightShift`+`enter` 回到 `R=`，用 STACK 菜单 `DROP`
   删除复制件。`rightShift`+`enter` 是精确/近似模式切换，不会直接把栈顶对象转成数值。

## 注意事项 / 常见坑
- **无穷大**用 `„è`（0 键 Shift）；单侧极限靠给变量加 `+0`/`-0`，别漏。
- 求导/积分对象必须用单引号括起（RPN），否则字母会被当数值或变量引用。
- RPN 一律**先输参数再选函数**（lim、DERIV、INT、IBP、SERIES 等都如此），参数顺序搞反易得意外结果。
- DERVX 只针对 CAS 默认变量 VX；要对其余变量求导用 DERIV（需给变量名）。区分 ∂ 的常/偏导语义。
- SIGMA/SIGMAVX 结果只在整数上有意义（离散导数）；INVX/SIGMAVX 只认 VX 表达式。
- 定积分带单位：**下限单位会带进最终结果**，上限单位须与下限一致，否则返回未求值积分；被积函数也可带单位，
  二者兼有时按积分规则组合。EXACT 模式下带单位可能被要求改用 Approx 模式且显示格式不同。
- SERIES 输出量大、含两对象，建议 RPN + `μ` 解包；别只看第一屏。
- 菜单按系统 flag 117 会显示为 CHOOSE 框或底部软键，两者正常；菜单标签/键位若不确定，先在菜单里确认
  （手册 Shift 符号 „/‚ 左右可能因版本而异）。
- 变分表结果之一是个**图形对象**，需 `˜` 展开、`$` 复原、`ƒ` 丢栈，别把图形对象误当列表。
- 每段连续按键后都要 `read_display_text` 核对；结果以计算器读回为准；出错用 `cancel`；
  开始新计算先按一次 `on`；关机态先按 `on` 开机。
