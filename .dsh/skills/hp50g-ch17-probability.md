---
name: hp50g-ch17-probability
description: "概率应用：组合数/排列、常见分布、期望与概率计算。"
whenToUse: "模型做组合、分布、期望等概率计算时"
---
# Probability Applications

## 本章做什么

本章是把计算器现有函数用于**概率分布**的应用程序示例。内容分三层：一是 **MTH/PROBABILITY**
子菜单里现成的组合/排列/阶乘与随机数函数（COMB、PERM、!、RAND、RDZ）；二是如何用 **DEFINE**
自行定义**离散分布**（二项、泊松）与**连续分布**（伽马、指数、贝塔、韦布尔）的概率质量函数（pmf）
、概率密度函数（pdf）与累积分布函数（cdf）；三是用于**统计推断**的四种连续分布（正态、t、卡方、F）
的上尾函数（NDIST、UTPN、UTPT、UTPC、UTPF），以及由这些函数反求**逆累积分布**（求 x 使 P(X<x)=p）。

适用场景：数组合/排列个数、生成并复现随机数、按分布算概率、以及统计推断里由概率反推临界值。
做这些练习前建议先读总索引 `hp50g-user-guide`，了解 RPN/ALG 与菜单、软键、CHOOSE 框基础。

## MTH / PROBABILITY 子菜单

入口为 `leftShift`+对应键（手册 `„´`）打开 MTH 菜单。系统标志 117 设为 CHOOSE 框时，MTH 列出
若干选项，其中**第 7 项 PROBABILITY…**（选项号与软键以 `read_display_text` 读回为准）含本章函数：

- 第一部分：`COMB`、`PERM`、`!`（阶乘）、`RAND`、`RDZ`。
- 第二部分（统计推断用）：`NDIST`、`UTPN`、`UTPT`、`UTPC`、`UTPF`。

若标志 117 为 SOFT 菜单，则改用底部软键 `soft1`–`soft6`（`leftShift`+对应键或 `L` 翻页）导航。

## 组合、排列与阶乘

- `COMB(n,r)`：n 个中取 r 个的**组合数** C(n,r) = n!/[r!(n−r)!]。
- `PERM(n,r)`：n 个中取 r 个的**排列数** P(n,r) = n!/(n−r)!。
- `n!`：非负整数阶乘；对非整数 x 返回 Γ(x+1)。阶乘符号也可用 `alpha`+`rightShift`+`two`
  （手册 `~‚2`）直接输入。

它们都可用在公式里，例如再乘幂/除等组合成概率表达式。

## 随机数

- `RAND`：产生一个 (0,1) 均匀分布的伪随机实数。若给 RAND 一个列表参数，则返回「该列表 + 一个
  追加的随机数」。
- `RDZ(n)`：设定发生器**种子**为 n。同一种子再调用 RDZ 可复现同一序列，例如
  `RDZ(0.25)` 后连续三次 `RAND()` 得 0.75285…、0.51109…、0.085429…；重做 `RDZ(0.25)` 再
  三次 `RAND()` 得完全相同序列。
- `SEQ(RAND(),j,1,5,1)`（ALG）生成 5 个随机数；RPN 用程序
  `« n « 1 n FOR j RND NEXT n »LIST »` 存入变量（如 `RLST`）可产生一列随机数列表。
- `RNDM(n,m)`：生成 n×m 矩阵，元素为 −1 与 1 之间的随机整数（见第 10 章）。

## 离散分布（自行定义 pmf/cdf）

建议在 `HOME\STATS\DFUN` 子目录，用 `DEFINE`（`leftShift`+对应键，手册 `„à`）定义：

- 二项 pmf：`pmfb(n,p,x)=COMB(n,x)*p^x*(1-p)^(n-x)`；cdf：`cdfb(n,p,x)=Σ(k=0,x,pmfb(n,p,k))`。
- 泊松 pmf：`pmfp(λ,x)=EXP(-λ)*λ^x/x!`；cdf：`cdfp(λ,x)=Σ(k=0,x,pmfp(λ,x))`。

命名中 `b` 指二项、`p` 指泊松；`m` 为概率质量函数、`cdf` 为累积分布函数。Σ 求和写法以计算器
Equation Writer 的输入为准，按需进菜单核对。

## 连续分布（自行定义 pdf/cdf）

建议创建 `CFUN`（Continuous FUNctions）子目录，**先切到 Approx 模式**，用 `DEFINE` 定义：

- 伽马 pdf：`gpdf(x)=x^(α-1)*EXP(-x/β)/(β^α*GAMMA(α))`；cdf：`gcdf(x)=∫(0,x,gpdf(t),t)`。
- 贝塔 pdf：`βpdf(x)=GAMMA(α+β)*x^(α-1)*(1-x)^(β-1)/(GAMMA(α)*GAMMA(β))`；cdf：`βcdf(x)=∫(0,x,βpdf(t),t)`。
- 指数 pdf：`epdf(x)=EXP(-x/β)/β`；cdf：`ecdf(x)=1-EXP(-x/β)`。
- 韦布尔 pdf：`Wpdf(x)=α*β*x^(β-1)*EXP(-α*x^β)`；cdf：`Wcdf(x)=1-EXP(-α*x^β)`。

与离散函数不同，这些连续函数**定义里不含参数** α/β，因此算时不需把它们放进显示；但必须在定义前
**先把 α、β 存成变量**（如 `one K ~‚a enter`、`two K ~‚b enter`）。伽马/贝塔的 cdf 因含积分，
需把 DEFINE 生成的程序改成加 `NUM` 的形式（如 `« x 'NUM(∫(0,x,gpdf(t),t))' »`）存回对应变量。
定义完成后用 `ORDER({'α','β','gpdf',…,'Wcdf'})` 排好菜单标签。cdf 数值积分可能出现变量 `IERR`，
属正常。

## 统计推断用的连续分布（MTH/PROBABILITY）

正态、t、卡方、F 的上尾函数在 MTH/PROBABILITY 菜单里，均为**上尾**（P(X>x)）定义：

- `NDIST(μ,σ²,x)`：正态 pdf 值 f(μ,σ²,x)。例：`NDIST(1.0,0.5,2.0)=0.20755374`。
- `UTPN(μ,σ²,x)`：正态上尾 P(X>x)。注意第二参是**方差 σ²**（不是标准差）。例：`UTPN(1.0,0.5,0.75)=0.638163`。
- `UTPT(ν,t)`：t 分布上尾，参数为自由度 ν。例：`UTPT(5,2.5)=2.7245…E-02`。
- `UTPC(ν,x)`：卡方上尾。例：`UTPC(5,2.5)=0.776495…`。
- `UTPF(νN,νD,F)`：F 分布上尾，νN 分子自由度、νD 分母自由度、F 为值。例：`UTPF(10,5,2.5)=0.161834…`。

由「上尾」可推出其它概率：P(X<a)=1−UTP(…,a)；P(a<X<b)=UTP(…,a)−UTP(…,b)；P(X>c)=UTP(…,c)。

## 逆累积分布（由概率反求 x）

对 cdf 有闭式解的指数/韦布尔，可直接由公式解 x。对**正态/t/卡方/F**，把
`p=1-UTPN(μ,σ²,x)`、`p=1-UTPT(ν,t)`、`p=1-UTPC(ν,x)`、`p=1-UTPF(νN,νD,F)` 存入变量（如
`EQNA/EQTA/EQCA/EQFA`），再配合数值求解器（见 ch06）对 x 求解，或把方程放进 EQ 字段解。对伽马/贝塔，
其 cdf 是积分、无线解表达式，数值求解器不可行，用**作图求根**（见 ch12）找零点；作图时把 CAS 设为
Approx，并提前存好 α、β、p。

## 实操示例（RPN，算 C(5,2)）

目标：算组合数 C(5,2)=10。按键序列（键名以 `get_capabilities().keys` 为准）：

1. `on` 回主界面（若 `get_status().shutdown=true` 先 `on` 开机）。确认 RPN 模式。
2. `leftShift`+对应键（手册 `„´`）打开 MTH；`read_display_text` 核对 CHOOSE 框。
3. 选第 7 项 PROBABILITY…；`read_display_text` 核对函数列表，选中 `COMB`（软键名以读回为准）。
4. 压入参数并执行：`five enter two`（n=5、r=2），再按 `enter` 执行 COMB。
5. 验证：`read_stack(level=1)` 应读回 `10`，`read_display_text` 核对屏幕显示的算式与结果。

```text
press_keys(["on"])
press_keys(["leftShift", <MTH键>])               # 打开 MTH（手册 „´）
read_display_text()                              # 核对选项
press_keys(["seven"])                            # 选 7 = PROBABILITY…
read_display_text()                              # 核对函数列表
press_keys(["soft6"])                            # 选中 COMB（以 read_display_text 确认软键）
press_keys(["five","enter","two"])               # 压入 n=5、r=2
press_keys(["enter"])                            # 执行 COMB
read_stack(level=1)                              # 读回 10
read_display_text()                              # 核对屏幕
```

若执行后结果不在预期栈层，以 `read_display_text`/`read_stack` 读回为准，必要时 `cancel` 释放按键。

## 注意事项 / 常见坑

- 键名**区分大小写**，以 `get_capabilities().keys` 为准；每次 `press_keys` 后都要 `read_display_text`
  核对再走下一步；出错按 `cancel`；开始新计算前先按一次 `on` 回主界面。
- **UTP 函数都是上尾**：P(X<…) 需用 1−UTP(…) 换算，别直接拿 UTP 当左尾。
- `UTPN` 第二个参数是**方差 σ²**，不是标准差 σ，传错会得错误概率。
- 小写希腊字母 **ν（nu）在计算器上没有**，可用 γ（gamma）代替（字符集 `rightShift`+± 键，手册 `‚±`）。
- 连续分布要**先切 Approx 模式**；cdf 含积分时需给定义加 `NUM`，数值积分会记 `IERR`，属正常。
- 连续函数定义不含 α/β：**必须先把 α、β 存成变量**，否则算不了；它们可 `ORDER` 排进菜单。
- 伽马/贝塔的逆 cdf 无闭式，**数值求解器不可行**，改成作图求根（见 ch12）；作图前存好 α、β、p。
- `RAND` 是**伪**随机：同一种子经 `RDZ` 可完整复现序列，否则序列大周期后重复。
- 定义函数/存变量会在目录生成对象，用完可用 `PURGE` 清理（见第 24/26 章）。

---
*本文仅依据 HP 50g User's Guide 第 17 章归纳，未逐字照抄。键名与菜单名最终以计算器读回与
`get_capabilities().keys` 为准。*
