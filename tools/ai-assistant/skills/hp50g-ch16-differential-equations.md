---
name: hp50g-ch16-differential-equations
description: "常微分方程的输入、求解与初值问题（数值及 CAS 途径）。"
whenToUse: "模型解微分方程或初值问题时"
---
# Differential Equations

本章讲常微分方程（ODE）从**输入**到**求解**再到**验证/可视化**的整套操作：怎么把含导数的方程写进计算器，用符号（CAS）途径求通解与特解，用拉普拉斯变换解线性常系数方程，用数值求解器解一阶/二阶及刚性方程，以及用斜率场/绘图看解。适用场景：需要解 dy/dx、二阶常系数方程、或带初值条件 y(0)、y'(0) 的初值问题时。使用前先看总索引 `hp50g-user-guide`；微分方程的输入与化简常依赖第 5 章的方程书写器与代数函数，数值/图形部分依赖第 12 章的绘图。

## 输入微分方程

导数必须写进方程里。两种等价记法：用 `∂x(y(x))`（偏导记号），或 CAS 更偏好的**变量序索引** `d1`/`d2`——`d1` 表示对第一个自变量求导，`d2` 对第二个。例如二阶 `d2x/dt2`（x=x(t)）写成 `'d1d1x(t)'`，而 `(dx/dt)^2` 写成 `'d1x(t)^2'`。**依赖变量必须带上自变量**（写 `y(x)` 而非 `y`），否则无法求解。

- 用方程书写器输入：`leftShift`+`one`（Equation Writer，见第 5 章）构造带导数的等式，再发送到栈。
- 直接在栈里输入：用 `³` 进入带撇号的代数输入，或逐键键入；键入等号 `=` 用 `rightShift`+`negate`；字母、`∂`、希腊变量用 alpha 输入（具体键名以 `get_capabilities().keys` 为准）。
- 未选 Textbook 显示时，栈里的 `∂x(∂x(u(x)))+…=…` 以一行文本呈现，按 `down` 可去方程书写器看。

## CALC/DIFF 菜单（符号求解核心）

通过 CALC 菜单进「DIFFERENTIAL EQNS..」子菜单（手册 `„Ö`；确切调用键位以 `get_capabilities().keys` 与读屏为准，通常需在菜单里确认）。四个常用函数：`DESOLVE`（解微分方程）、`LDEC`（常系数线性方程/方程组）、`LAP`（拉普拉斯变换）、`ILAP`（逆拉普拉斯变换）。菜单显示形态受系统标志 117 控制（CHOOSE 框或 SOFT 菜单），同一组功能。

## LDEC —— 常系数线性 ODE

`LDEC` 给出**任意阶、常系数**线性 ODE（齐次或非齐次）的通解。入栈两个对象，均需用 CAS 默认自变量（VX，通常 `X`）：

1. 方程右端（齐次填 `zero`，非齐次填右端表达式）；
2. 该 ODE 的**特征方程**。

例如解齐次 `d3y/dx3-4·(d2y/dx2)-11·(dy/dx)+30·y=0`（RPN）：`zero` `enter` 键入 `'X^3-4*X^2-11*X+30'` `enter` 再执行 `LDEC`（化简 `μ`）。非齐次 `…=x^2` 则把右端换成 `'X^2'` 放第一层。解中包含 n 个积分常数 `cC0`…`cC(n-1)`，分别代表初值 `f(0)`…`f^(n-1)(0)`。LDEC 也能解**常系数线性方程组**：把右端向量（如 `[0,0]`）与系数矩阵压栈，执行 `LDEC` 得解向量 `[x1(t), x2(t)]`，按 `down` 进矩阵书写器、按 `EDIT` 看各分量。

## DESOLVE —— 一般微分方程

`DESOLVE` 解某些类型的微分方程，入参为「方程」+「未知函数」，返回可用解。RPN 例：`'d1y(x)+x^2*y(x)=5'` `enter` `'y(x)'` `enter` `DESOLVE`。调用时会生成新变量 `ODETYPE`（软键 `@ODETY`），内含描述方程类型的字符串，如“1st order linear”“Linear w/ cst coeff”，按 `@ODETY` 查看。

带**初值条件**时，把方程与初值做成向量作为第一入参：`['d1d1y(t)+5*y(t)=2*COS(t/2)' 'y(0)=6/5' 'd1y(0)=-1/2']` `enter` `'y(t)'` `enter` `DESOLVE`。初值尽量写成**精确分数**（如 `6/5` 而非 `1.2`）更利于求解；小数转分数可用函数 `→Q`（见第 5 章）。解出后按 `μ` `μ`（化简）得更简形式，长结果用 `down` 展开查看。

## LAP / ILAP —— 拉普拉斯变换

把含 f(t) 的线性 ODE 化为象域代数方程、解出 F(s)、再逆变换回 f(t)，共三步。做这些例子前把 CAS 设为 Real 与 Exact，默认自变量设为 `X`。

- `LAP`：求 L{f(t)}=F(s)。例 `'EXP(2*X)*SIN(X)'` 执行 `LAP` → `1/(SQ(X-2)+1)`，按 `μ` → `1/(X^2-4X+5)`。
- `ILAP`：逆变换 F(s)→f(t)。例 `'1/X^3'` 执行 `ILAP` `μ` → `X^2/2`。若没有闭式（如 `SIN(X)` 时 `ILAP(SIN(X))` 原样返回），说明不存在初等逆。
- `1` 的变换：`one` `enter` `LAP` → `1/X`（L{1}=1/s）；`one` `enter` `ILAP` → `Delta(X)`（即 δ(t)）。常量 `'U0'` `LAP` → `U0/X`。

几组常用定理（核对方程用）：一阶导 L{df/dt}=s·F(s)-f(0)；二阶导 L{d^2f/dt^2}=s^2·F(s)-s·f(0)-f'(0)；线性 L{a·f+b·g}=a·F+b·G；右移定理 L{f(t-a)}=e^(-as)·F(s)。Heaviside 阶跃在计算器里用 `1` 表示；δ(t) 用 `Delta(X)` 表示，`EXP(-3*X)`（即 e^(-3s)）是 L{δ(t-3)}。注意 `H(X)`、`Delta` 等符号结论是**表示性**的，不能再对它们做运算。

## 验证解（SUBST / EVAL）

把解代回方程核对：用 `SUBST`（见第 5 章）把形如 `'y=f(x)'` 的解代入微分方程，再用 `EVAL` 化简。RPN：把方程与解分别压栈，执行 `SUBST` 再 `EVAL`。能约成 `'0=0'`（或 `'X^2=X^2'` 这类恒等）即解成立；有的需等约十秒。

## 经典特殊方程

- **Cauchy（Euler）方程** `x^2·y''+a·x·y'+b·y=0`：假设 `y=x^n` 代入（`SUBST`），得辅助方程 `n^2+(a-1)n+b=0`。两根不同→`y=K1·x^n1+K2·x^n2`；重根（b=(1-a)^2/4）→`y=(K1+K2·ln x)·x^n`。
- **Legendre**：`LEGENDRE(n)`（命令目录或 ARITHMETIC/POLYNOMIAL 菜单）给第 n 阶勒让德多项式，例 `2` `LEGENDRE` → `(3*X^2-1)/2`。
- **Chebyshev**：`TCHEBYCHEFF(n)`（命令目录）。n>0 第一类，n<0 第二类，例 `2` `TCHEBYCHEFF` → `2*X^2-1`。
- **Hermite**：`HERMITE(n)`（ARITHMETIC/POLYNOMIAL 菜单）给埃尔米特多项式，例 `2` `HERMITE` → `4*X^2-2`。
- **Bessel / Laguerre**：计算器未内置，需把无穷级数截成有限级数后用 `DEFINE`（`leftShift`+`à`，见第 5/12 章）定义成函数再求值，如 `J(x,n,k)` 定义后算 `J(0.1,3,5)`。

## 数值与图形解

解析不了时走数值/图形（第 12 章绘图）。

- **一阶数值解**：把导函数存入 `EQ`，`rightShift`+`seven`（NUM.SLV）进数值求解器，`down` 选微分方程求解器并 `OK`。填独立/依赖变量与初值（如 `dV/dt=-1.5*V^(1/2)`，`V(0)=4`，求 `t=2`），`SOLVE`（等待）再 `EDIT` 读结果（约 `0.25`）。四阶 Runge-Kutta 已预置。要出**数值表**就逐段改 `Init`/`Final` 再 `SOLVE`，逐次读回。
- **一阶图形解**：PLOT SETUP（`leftShift`+`ô`）TYPE 选 `Diff Eq`，填 `F:'EXP(-t^2)'`，`H-VAR:0`、`V-VAR:1`，独立变量 `t`；PLOT WINDOW（`leftShift`+`ò`）设范围与 `Step`，`ERASE` `DRAW`。图不平滑就减小 `Step`（如 0.1）重画。`H-VAR`/`V-VAR` 对应横纵轴的缺省名字（0 与 1）。
- **二阶数值解**：把二阶方程写成向量 `w'=Aw`，`A` 为 2×2 矩阵，初值 `w=[0,6]`。`rightShift`+`seven` 进求解器，`Soln: Init` 填向量，`SOLVE` `EDIT` 读 `w(2)`（如 `[.1672…,-.6271…]`）。
- **刚性（stiff）方程**：解一般较快，但含变化率差异极大分量（如 `C·e^(100t)`）时会显著变慢甚至卡住。在 `SOLVE Y'(T)=F(T,Y)` 屏选 `_Stiff`，并填 `∂f/∂y`、`∂f/∂t`（如 `-100` 与 `100`），再 `SOLVE` 即快。
- **SOLVE/DIFF 编程函数**：RPN 下用 `MENU(74)` 调用 SOLVE 软菜单，`DIFF` 子菜单提供 `RKF`、`RRK`、`RKFSTEP`、`RRKSTEP`、`RKFERR`、`RSBERR` 等。`RKF` 栈按 `{方程与变量表}`、`{容差 步长}`、`xfinal` 组织，解存入变量 `y`；`RRK` 需再附 `∂f/∂x`、`∂f/∂y`；`RKFSTEP`/`RRKSTEP` 给出满足容差的下一步长；`RKFERR`/`RSBERR` 给增量与绝对误差。这些函数适合编程，会让 `x`、`y` 变量残留。

## Fourier 级数/变换

`FOURIER`（CALC 菜单 DERIV 子菜单）给复形式傅里叶级数的系数 `cn`，调用前须把周期 T 存入 CAS 变量 `PERIOD`（在 {HOME CASDIR} 下）。用这些系数配合求和（Σ）可拼出有限傅里叶级数再求值/绘图。傅里叶正弦/余弦/完备变换及 FFT 在本章仅给出定义与积分表达式，用积分与绘图完成；FFT/逆 FFT 在 `MTH/FFT` 菜单（`@ΣDAT FFT`，数据点数须为 2 的幂）。

## 实操示例：解 `dy/dx + x^2·y(x) = 5`（RPN）

前置：若 `get_status().shutdown=true` 先按 `on` 开机；确认处于 RPN 模式，否则按 `mode`（H）→ `@CHOOS` 切到 RPN → `@OK`。

按键序列（字母、`∂`/`d1`、等号等需用 alpha 或函数目录键入，`=` 用 `rightShift`+`negate`；确切键名以 `get_capabilities().keys` 为准）：

```text
press_keys(["on"])
press_keys(["rightShift"])                        # 打开 CAS/代数，或用 ³ 进入带撇号输入
press_keys([... "d1y(x)+x^2*y(x)" ...])            # 键入 'd1y(x)+x^2*y(x)=5' 的等号部分
press_keys(["rightShift","negate"])                # 键入 '='
press_keys(["five"])                               # 键入 '5'
press_keys(["enter"])                              # 把 'd1y(x)+x^2*y(x)=5' 压栈
press_keys(["rightShift"])                         # 键入 'y(x)'（带撇号）
press_keys([... "y(x)" ...])
press_keys(["enter"])
press_keys(["soft1"])                              # 以 read_display_text 确认 DESOLVE 软键位置
read_display_text()                                # 核对方程/未知函数是否在栈
read_stack(level=1)                                # 读回解（含 INT/EXP 的表达式）
```

结果是一个含 `INT`、`EXP`、积分常数 `cC0` 的表达式；按 `down`/进方程书写器看全。调用后软键区出现 `@ODETY`，按它（读屏确认软键位置）查看类型串“1st order linear”。

## 注意事项 / 常见坑

- 键名区分大小写，权威列表为 `get_capabilities().keys`（例 `rightShift`、`leftShift`、`negate`、`multiply`、`enter`、`soft1`–`soft6`、`up`/`down`/`left`/`right`、`cancel`、`on`）；每次 `press_keys` 后必须 `read_display_text` 核对，读回空白/陌生界面先按一次 `on` 再读。出错或按键卡住用 `cancel` 释放；开始新计算先按 `on` 回主界面；关机态先按 `on` 开机。
- 依赖变量必须带自变量：写成 `y(x)` 或 `u(t)`，`d1y(x)` 不能省略 `(x)`。这是解不出方程的最常见原因。
- LAP/ILAP 与 LDEC 前先把 CAS 设为 Real、Exact，默认自变量设 `X`；L{·}、L^(-1){·} 结果都是 `X` 的函数，别和原自变量 `t` 混。
- 初值条件用**精确分数**（`6/5`、`-1/2`）而非小数，`→Q` 可把小数转分数，简化求解。
- `H(X)`、`Delta(X)` 是表示性符号，不能再用 LAP/ILAP/LDEC 直接处理；要用本章给的定理（如 L{1}=1/s、e^(-as)·F(s) 右移定理）手算。
- ODETYPE、LDEC 的输出常数 `cC0`…、DIFF 函数残留的 `x`/`y`/`EQ` 变量都会写进目录，用完用 `PURGE` 清掉，避免干扰后续计算。
- 长表达式（向量解、含多个积分常数）只在第一屏显示部分，务必用 `down`/Equation Writer 展开核对，别只按首屏下结论。
- 结果以计算器真实读回为准，不得心算冒充；菜单项/软键位置因系统标志 117 或版本而异，不确定时在菜单里确认为妥。
