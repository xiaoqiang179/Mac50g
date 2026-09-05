---
name: hp50g-ch03-real-numbers
description: "实数输入方式、RPN/ALG 中的四则与乘幂、常用数值函数（三角/对数/双曲）、数值格式与精度、取整取舍。"
whenToUse: "模型做普通数值四则、函数求值，或需要控制显示格式/精度时"
---

# Calculation with real numbers

## 本章做什么

本章给出 HP 50g 上普通实数的输入、四则与乘幂、以及常用数值函数（三角函数、对数/指数、双曲）的
操作方式，并说明如何设置与读懂显示格式、精度和取整取舍。这些能力是物理、工程等日常计算的主体，
因此是高频、按需加载的技能。前置条件：已了解 RPN/ALG 输入模式、菜单与 CHOOSE 框、以及变量操作
（见总索引的 ch01/ch02）。

## 关键操作

### 先确认设置与模式
- 主界面**顶行**显示七个设置项：`RAD XYZ DEC R = ‘X’` 依次表示 角度制(RAD/还 DEC 为角度单位)、
  坐标系(XYZ/R∠Z/R∠∠)、数制(HEX/DEC/OCT/BIN)、实数或复数(R/C)、精确或近似(=/~)、默认自变量。
  例如 `DEG R∠Z HEX C ~ ‘t’` = 度制、极坐标、十六进制、允许复数、近似结果、默认变量 t。
- RPN 模式屏幕左侧有序号栈层（1/2/3…）；ALG 模式无序号栈层，顶行右侧出现 **ALG**。两者输入风格不同。
- 实数计算建议把模式设为 **R（实数）+ =（精确）**；若某操作出现复数结果，计算器会提示切换到 Complex。
  角度制（DEG/RAD/GRD）与数制没有强制偏好，用当前设置即可。

### 输入负数与倒数
- 负号用 `negate`（手册符号 `\`）：ALG 模式先按 `negate` 再输数（`negate two point five` → -2.5）；
  RPN 模式先输数再按 `negate`（`two point five negate` → -2.5）。无命令行时，`negate` 对栈顶对象取反（NEG）。
- 倒数/逆用 `inverse`（手册符号 `Y`，即 1/x）：ALG 模式 `inverse two` → 0.5；RPN 模式 `four enter inverse` → 0.25。

### 四则与乘幂（ALG / RPN）
- ALG：按 操作数 运算符 操作数 的顺序输入整条式子，再按 `enter` 求值。如 `3.7 + 5.2 enter`。
- RPN：先输第一个操作数按 `enter`，再输第二个，最后按运算符（也可用空格分隔）。如 `three decimal seven enter five point two add`。
- 乘方用 `power`（手册符号 `Q`，x^y）：RPN 模式 `base enter 指数 power`；ALG 模式 `base power 指数`。
- 开方用 `squareRoot`（手册符号 `R`）：RPN `数 squareRoot`；ALG `squareRoot 数`。
- 平方 `SQ`：`leftShift` + 对应键；绝对值 `ABS`：`leftShift` + 对应键。RPN 模式先输数再按函数。
- 括号 `leftShift`+对应键（手册 `„Ü`）用于分组：ALG 模式一般需要；RPN 模式可直接在栈上运算，通常不需要括号。

### 常用数值函数
- 常用 10 的对数/指数：LOG `rightShift`+对应键；ALOG（反 log）`leftShift`+对应键；LN `rightShift`+对应键；
  EXP（e^x）`leftShift`+对应键。RPN 模式先输参数再按函数，ALG 模式先函数后参数。
- 科学记数法输入（如 -4.5×10⁻²）：用 `eex`（手册符号 `V`）输入指数部分。
- 三角：`sine`/`cosine`/`tangent`（手册 S/T/U），参数按当前角度制解释。反正弦/反余弦/反正切对应
  `leftShift`+对应键（手册 ASIN/ACOS/ATAN），其结果按当前角度制给出。
- 这些函数可与 `+ - * /` 组合成更复杂表达式；表达式构造用方程书写器（见 ch05）更直观。

### MTH 数学菜单
- 入口 `leftShift`+对应键（手册 `„´`）。默认 CHOOSE 框（系统标志 117）下列出 11 项：
  1 VECTOR…、2 MATRIX…、3 LIST…、4 HYPERBOLIC…、5 REAL…、6 BASE…、7 PROBABILITY…、
  8 FFT…、9 COMPLEX…、10 CONSTANTS…、11 SPECIAL FUNCTIONS…。
- 快速选号：直接按数字键即可，如按 `4` 进 HYPERBOLIC…，再按 `OK`（soft1）。若标志 117 设为 SOFT 菜单，
  则用底部软键（`soft1`–`soft6`，按 `leftShift`+对应键 `„«` 或 `L` 翻页）。

### 双曲与实数函数（MTH 4/5 项）
- HYPERBOLIC…：`sineh`/`cosh`/`tanh`（SINH/COSH/TANH）及反双曲 ASINH/ACOSH/ATANH，
  另有 `EXPM(x)=e^x-1`、`LNP1(x)=ln(x+1)`，第 9 项 MATH 回到 MTH 菜单。
- REAL…：百分比 `%`、`%CH`、`%T`；`MIN`/`MAX`；`MOD`（注意是**运算符**，写法 `y MOD x` 而非 `MOD(y,x)`）；
  `ABS`/`SIGN`/`MANT`/`XPON`/`IP`/`FP`；取整取舍 `RND`/`TRNC`/`FLOOR`/`CEIL`；角度换算 `D→R`/`R→D`。
  这些函数多为两个参数（先 x 后 y 入栈）。
- SPECIAL FUNCTIONS…：GAMMA、PSI、Psi；阶乘可用 `~`(alpha) + `rightShift` + `2`（或经 PROBABILITY… 菜单）。

### 取整、取舍与精度
- `RND(x,y)` 把 y 四舍五入到 x 位小数；`TRNC(x,y)` 截断到 x 位小数；`FLOOR(x)` 返回 ≤x 的最大整数；
  `CEIL(x)` 返回 ≥x 的最小整数。例如 RND(1.4567,2)=1.46，TRNC(1.4567,2)=1.45，FLOOR(2.3)=2，CEIL(2.3)=3。
- `D→R(x)` 度转弧度（D→R(45)=0.78539），`R→D(x)` 弧度转度（R→D(1.5)=85.943669）；也会随角度制显示。

## 一个可实操示例（RPN，验证算术优先级）

用 RPN 计算 `(5+3.2)/(7-2.2)`，按键序列（键名以 `get_capabilities().keys` 为准）：

```
five  enter  three decimal two  add  seven  enter  two decimal two  subtract  divide
```

执行后：栈顶为 8.2/4.8 = 1.708333…。验证方式：
- `read_stack`（`level 1`）应读回 `1.70833333333…`；
- `read_display_text` 应看到分母除以分子的算式与底部结果行，确认顶行设置（角度/数制/实复/精近似）无误。

例如要算 `sin(30°)`（需先确认顶行为 DEG）：`three zero sine`，`read_stack` 读回 `0.5`。

## 注意事项 / 常见坑

- **键名以 `get_capabilities().keys` 为准**：本文按手册符号映射（负号 `\`→`negate`、倒数 `Y`→`inverse`、
  `R`→`squareRoot`、`Q`→`power`、`V`→`eex`、`S/T/U`→`sine/cosine/tangent`、`„`→`leftShift`、`‚`→`rightShift`、
  `~`→`alpha`、底部 `soft1`–`soft6`）。个别菜单/软键的确切键位需在计算器上按 `get_capabilities().keys` 确认。
- **每次 `press_keys` 后**都要 `read_display_text` 或 `read_stack` 核对，结果以计算器读回为准；出错用 `cancel` 释放按键。
- **开始新计算先按一次 `on`**：清掉残留输入/菜单回主界面；关机态（`get_status().shutdown=true`）先按 `on` 开机。
- 函数与运算符不同：函数对单个参数前置（如 `ABS(x)`），运算符（`+ - * /`）置于两操作数之间，`!`（阶乘）置于单操作数之后。
  `MOD` 是运算符（`15 MOD 4`=3），不是函数。
- 三角函数结果随角度制变化：若 `sine 30` 不是 0.5，先查顶行是否 DEG；结果异常先查设置。
- **带单位的数不能当函数参数**：如 `LN(10_m)` 会报 `Bad Argument Type`；带单位四则时乘法/除法要把带单位量用括号括起来。
- 给数附单位时**不要忘下划线**：`5_N` 是 5 牛顿，漏掉下划线会被当成 `5*N`（变量 N）。下划线用 `rightShift`+对应键（手册 `‚Ý`）。
- 取整区分：`RND` 是舍入、`TRNC` 是截断，第二参数为小数位数；`FLOOR`/`CEIL` 返回相邻整数，注意与小数位参数的区别。
- 复数/单位/物理常量是本章后续小节（ch03 后半部分）的能力，核心四则与函数求值用本页即可；需复数见 ch04。

---
*本文仅依据 HP 50g User's Guide 第 3 章归纳，未逐字照抄。键名与菜单名最终以计算器读回与 `get_capabilities().keys` 为准。*
