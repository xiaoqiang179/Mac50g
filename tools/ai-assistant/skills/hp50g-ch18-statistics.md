---
name: hp50g-ch18-statistics
description: "统计数据录入（单/双变量）、统计表、样本统计量、回归分析。"
whenToUse: "模型录入数据、求统计量或做回归分析时"
---
# Statistical Applications

## 本章能力与适用场景

本章介绍计算器内置的**统计应用**：对一组样本做单变量统计（均值、标准差、方差、总和、最值），把数据
分组得到频数分布（频率表 / 直方图），把 (x,y) 数据拟合成函数 y=f(x)（线性、对数、指数、幂，或多重/
多项式拟合并比较优拟合），以及做区间估计（置信区间）与假设检验。这些能力集中在统计应用与 STAT 软
菜单里，适合「录入数据→统计/拟合→读回结果」这类任务。

统计功能入口统一在那个 STAT 组合键上（手册记作 `‚Ù`，是**数字 5 键**的 shift 功能），也就是
`leftShift`+`five`。多数统计应用要求数据以**列向量**形式存放在变量 `ΣDAT` 里，因此本章先讲数据
录入，再讲各应用。开始前先确认状态：`get_status` 若 `shutdown=true` 先按 `on` 开机；每次新计算
先按一次 `on` 回主界面；每步 `press_keys` 后都 `read_display_text` 核对，结果以计算器读回为准。

## 录入数据（存入 ΣDAT）

- **用矩阵书写器**：用 `rightShift` 组合键呼出矩阵书写器（MATRIX WRITER，手册记作 `„²`，键名以
  `get_capabilities().keys` 为准）逐列输入，再用函数 `STOΣ` 把列向量存进变量 `ΣDAT`（`STOΣ` 从命令目录
  `leftShift`+`N` 载入，如 ALG 下 `STOΣ(ANS(1))`）。数据多时较繁琐。
- **用列表转换**：把数据当成列表（见第 8 章），再存程序 `« OBJ→ 1 2 →LIST →ARRY »` 到变量 `LXC`，
  就能把列表一键变成列向量（`OBJ→`/`→LIST`/`→ARRY` 见第 1、10 章）。
- **在统计应用里直接录**：启动某个统计应用（Single-var、Frequencies 或 Summary stats）后按软键 `EDIT`
  打开矩阵书写器，输入数据并在退出时**自动存入 ΣDAT**，最省事。数据可以是**多列**：第一列给 x、第二列
  给 y（作散点/拟合时至少要两列）。

## 单变量统计（1. Single-var）

`leftShift`+`five` 进入 STAT 菜单，按 `enter`（软键 OK）选中 **1. Single-var**，出现 SINGLE-VARIABLE
STATISTICS 输入表单：数据以向量列出，`Col` 字段表示取哪一列（单列时为 1），`Type` 决定按样本还是按
总体计算（默认 Sample）。用 `down` 移到 Mean/Std Dev/Variance/Total/Maximum/Minimum 一行各字段前，按
软键 `CHK` 勾选要输出的统计量，最后按 OK 读出。`Type` 选 Population 则方差、标准差用 n 而非 (n-1) 作分母。

## 频数分布（2. Frequencies）

`leftShift`+`five` `down` `enter`（`‚Ù˜OK`）选中 **2. Frequencies**。输入表单字段：`ΣDAT`（数据矩阵）、
`Col`（看哪列）、`X-Min`（最小类边界，默认 -6.5）、`Bin Count`（类数，默认 13）、`Bin Width`（类宽，
默认 1），这三个参数决定把区间分成等宽的 bin。按 OK 后，RPN 下结果在栈上：**栈层 2 是频数列向量**，
**栈层 1 是两元素行向量**（[低于 X-Min 的离群数, 高于上界的离群数]）。按 `backspace`（ƒ）抛掉离群向量，
剩下的就是频数分布；还可用已存程序 `CFREQ` 在频数列向量上求出累积频数向量。

## 直方图（Histogram）

原始数据在 ΣDAT 时：按 `rightShift` 组合键进 PLOT SETUP（手册记作 `„ô`，键名先由 `get_capabilities().keys`
确认），把 `Type` 改成 Histogram、确认 `Col: 1`，按 OK；再按 `rightShift` 组合键进 PLOT WINDOW–HISTOGRAM
（手册记作 `„ò`，同样先确认键名），设置 `H-View`、`V-View`、`Bar Width`，按软键 `ERASE` `DRAW` 作图；
`CANCEL` 返回上一屏改参数重画。或者把上面算出的**频数列向量**存入 ΣDAT，再把 `Type` 改成 Barplot 作图。
频数对类中值作图即频率多边形，累积频数对上边界作图即累积频数 ogive，把相应数据放进 ΣDAT 两列并把
`Type` 改成 SCATTER 可近似这两种图。

## 数据拟合（3. Fit data）

`leftShift`+`five` `down` `down` `enter`（`‚Ù˜˜OK`）选中 **3. Fit data**，需要 ΣDAT 里**至少两列**（列 1
为 x、列 2 为 y）。输入表单给出已载入的 ΣDAT；按要求设好参数（例如线性拟合）后按 OK。RPN 下结果在
栈上三层：**层 3** 拟合方程（如 `'0.195238095238 + 2.00857142857*X'`）；**层 2** 相关系数
`Correlation`（样本相关系数 r 在 -1~1 间，越靠近 ±1 拟合越好）；**层 1** 协方差 `Covariance`（样本
协方差 sxy）。

`Fit data` 的拟合类型可线性化：线性 `y=a+bx`；对数 `y=a+b·ln(x)`；指数 `y=a·e^(bx)`（对 x,ln(y) 线性）；
幂 `y=a·x^b`（对 ln(x),ln(y) 线性）。`BESTFIT` 会自动选出拟合最好的一种（指数例子得
`3.99504833324*EXP(-.579206831203*X)`）。

## 汇总统计（4. Summary stats）

`leftShift`+`five` `down` `down` `down` `enter`（`‚Ù˜˜˜OK`）选中 **4. Summary stats**。输入表单字段：
`ΣDAT`（数据矩阵）；`X-Col`、`Y-Col`（ΣDAT 超过两列时指定哪列是 x、哪列是 y，默认列 1=x、列 2=y）；
以及一组可选汇总统计 `_ΣX_ ΣY…`。用 `down` 移过去按 `CHK` 勾选想要的汇总量，按 OK 读出，例如 `ΣX: 24.2,
ΣY: 11.72, ΣX2: 148.54, ΣY2: 26.6246, ΣXY: 12.602, NΣ: 8`。它与 3. Fit data 配套，直接给出两变量的
`ΣX`/`ΣY`/`ΣX²`/`ΣY²`/`ΣXY`/`NΣ`。

## 区间估计（6. Conf Interval）

在 STAT 菜单中用方向键（下/右）导航到第 **6. Conf Interval**（手册记作 `‚Ù—OK`），按 OK 选择它。它提供六个
选项（前 4 个 Z、后 2 个 T）：**Z-INT: 1 μ**（方差已知或大样本的单总体均值）、**Z-INT: μ1−μ2**、**Z-INT:
1 p**（大样本总体比例）、**Z-INT: p1−p2**；**T-INT: 1 μ**（方差未知的小样本单总体均值）、**T-INT: μ1−μ2**。
之后 `down`+`enter` 选目标项，在表单里输入均值/标准差/样本量（或成功次数/试验次数）与 α（显著性
水平），按 OK 得置信区间；`HELP` 看说明、`GRAPH` 看图（含 ±zα/2 或 ±tα/2、均值与上下限）、`TEXT` 回
结果屏。2、4、6 号「差值」选项若要按“合并/相等方差”处理，把 `_pooled` 勾上。

## 假设检验（5. Hypoth tests）

在 STAT 菜单中用方向键（下/右）导航到第 **5. Hypoth tests**（手册记作 `‚Ù——OK`），按 OK 选择它。同样六个
选项：**Z-Test: 1 μ** / **Z-Test: μ1−μ2** / **Z-Test: 1 p** / **Z-Test: p1−p2** / **T-Test: 1 μ** / **T-Test:
μ1−μ2**。`down`+`enter` 选目标项，填 μ0/均值/标准差/样本量、α，按 OK 后还要**选择备择假设**（如
`μ ≠150` 两尾或 `μ >150` 单尾），再按 OK。结果给出检验统计量 z0 或 t0、P-value、临界值 ±zα/2 或
±tα/2 及临界范围；判据为 **P-value < α 则拒绝 H0**（`GRAPH` 看图）。统计量选择：小样本且 σ 未知用 t
（ν=n−1）；σ 已知或大样本用 z。两总体方差/F 检验及线性回归系数检验可用概率函数 `UTPN`/`UTPT`/`UTPC`/`UTPF`。

## STAT 软菜单（软键）

RPN 下用 `96 MENU`（或存 `« 96 MENU »` 为 `@STATm` 一键调用）激活 STAT 软菜单，按软键进子菜单。
**DATA**：`Σ+`（栈 1 行加到 ΣDATA 末尾）、`Σ-`（删末行放回栈 1）、`CLΣ`（清空）、`ΣDAT`（调回栈 1）、
`„ΣDAT`（把栈 1 矩阵存进 ΣDATA）。**ΣPAR**：`XCOL`/`YCOL`（设 x/y 用哪列）、`ΣPAR`/`INFO`（看参数）、
`RESET`（复位），其下 **MODL** 有 `LINFIT`/`LOGFIT`/`EXPFIT`/`PWRFIT`/`BESTFIT`。**1VAR**：`TOT` `MEAN`
`SDEV` `MAXΣ` `MINΣ` `VAR` `PSDEV`（以 n 为分母）`PVAR` `BINS`。**PLOT**：`BARPL` `HISTP` `SCATR`（拟合
方程存 `EQ`）。**FIT**：`ΣLINE` `LR` `PREDX` `PREDY` `CORR` `COV` `PCOV`。**SUMS**：`ΣX` `ΣY` `ΣX²` `ΣY²`
`ΣX*Y` `NΣ`。

用法：存矩阵 `@)`DATA `„ΣDAT`；`@)`STAT @)1VAR @TOT` 得各列和；`@)`STAT @)SUMS @ΣX` 得 x 列和；作图
`@)`STAT @PLOT @SCATR` 后 `@STATL` 画拟合直线；`@)`STAT @)FIT @ΣLINE` 得方程、`3 @PREDX` 由 y=3 求 x。
返回：`@)`STAT` 回 STAT 菜单，按 `J` 回变量菜单。

## 实操示例

用单变量统计求样本 `{2.1 1.2 3.1 4.5 2.3}` 的均值/标准差，假设已切成 RPN 模式：

```
on                                  # 回到主界面（若 shutdown=true 先 on 开机）
leftShift five                      # 打开 STAT 菜单（„Ù）
enter                               # OK 选 1. Single-var（读屏确认「1. Single-var」高亮）
rightShift <矩阵书写器键>               # 打开矩阵书写器，输入数据（键名先用 get_capabilities().keys 确认）
   2.1  1.2  3.1  4.5  2.3 ...         # 逐格录数据；输入完用软键回到输入表单（自动存 ΣDAT）
down                                # 移到 Mean/Std Dev/Variance 一行前
[soft ]                             # 依 read_display_text 用 soft1..soft6 点 CHK 勾选统计量
enter                               # OK 执行
read_display_text()                 # 核对 Mean/Std Dev/Variance/Total/Max/Min
read_stack(level=1)                 # 读回栈顶统计结果
```

数据录入与软键（OK/EDIT/CHK）的具体键名、矩阵书写器里的方向键与确认键，先由 `get_capabilities().keys`
确认并从 `read_display_text` 核对屏幕软键 F1–F6 后再注入；`down`/`right` 作 CHOOSE 内导航，`enter` 为确认。

## 注意事项 / 常见坑

- 数据必须先进变量 `ΣDAT`（列向量），多数统计应用才认；忘了 `STOΣ` 会算不出或取到旧数据。
- `Type: Sample`（样本，分母 n−1）与 `Type: Population`（总体，分母 n）的方差/标准差不一样，求之前
  先想好是样本还是总体。
- `Fit data` 要求 ΣDAT 至少两列（x、y）；单列时会因缺 y 列而无意义。
- 频数分布的 `X-Min`/`Bin Count`/`Bin Width` 共同决定分组，默认 `X-Min=-6.5`、`Bin Count=13`、
  `Bin Width=1`，要做整段分组（如 (10,90) 分 8 类、宽 10）记得改这仨。
- RPN 下频数结果**栈层 1 是「离群数」向量**，栈层 2 才是频数列；别把离群向量当成频数。
- 拟合优度看 `Correlation`（越靠近 ±1 越好）与 `BESTFIT`；多项式/多重拟合还可用 SSE 与残差图判优。
- 键名区分大小写，以 `get_capabilities().keys` 为准；每步 `press_keys` 后都要 `read_display_text` 核对，
  出错用 `cancel`，开始新计算先按一次 `on`。菜单/软键名不确定时读屏确认或用稳妥措辞，不要臆造。
