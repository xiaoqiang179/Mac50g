---
name: hp50g-ch05-algebraic-arithmetic
description: "代数对象（表达式/变量/方程）的定义与输入、方程书写器（Equation Writer）、代数加减乘除与化简、赋值给变量。"
whenToUse: "模型需要输入并操作符号表达式、用方程书写器构造公式时"
---

# Algebraic and arithmetic operations

本章讲解「代数对象（algebraic object）」的定义与输入方式，以及在符号层面做加减乘除、化简、整理、代入、赋值等操作。适用场景：需要输入并操作符号表达式（而非算出具体数值）、用方程书写器构造公式、对表达式做展开/因式分解/部分分式、做模运算或操作多项式与分式。所有结果都是符号层面的，以计算器真实读回的文本为准。

## 代数对象是什么
代数对象指可按下述代数规则运算、操作与组合的任意对象，常见三类：
- 数：例如 12.3、15.2_m、'π'、'e'、'i'。
- 变量名：例如 'a'、'ux'、'width'。
- 表达式/方程：例如 'p*D^2/4'、'Q=(Cu/n)*A(y)*R(y)^(2/3)*So^0.5'。

代数对象通常用单引号括起来；出现在栈中是一个符号对象。

## 输入代数对象
两种主要方式：
1. 直接把用单引号括起来的对象降到栈层级 1。手册给出的 RPN 示例是把 'π*D^2/4' 直接送入栈（参考写法 ³„ì*~dQ2/4；实际按键涉及单引号、π、字母变量、平方与除号，具体键名以 get_capabilities().keys 为准）。
2. 用方程书写器（Equation Writer，调出方式见第 2 章）构造对象，再发送到栈。

## 代数对象的基本运算
代数对象可以加、减、乘、除（除零除外）、乘方，也可作为指数、对数、三角、双曲等各种标准函数的自变量，用法与实数/复数相同。RPN 下先输入对象，再按运算符。

**赋值给变量**：把对象存入变量用存值键（store / K）。手册示例把 'π*R^2' 存入 A1 的 RPN 写法：³„ì*~rQ2 ` ~a1 K。存入后用变量菜单（J 键恢复）取出 A1、A2 再运算，例如 RPN 下 A1 加 A2：@@A1@@ @@A2@@ add；另有减、乘、除、平方等对应运算符。

## ALG 菜单（代数菜单）
ALG 菜单用 /4 键的 Shift（手册 ‚×）调出（`rightShift`+`four`）。用 CHOOSE 框（系统 flag 117）显示常用函数，如 COLLECT、EXPAND、FACTOR、LNCOLLECT、LIN、PARTFRAC、SOLVE、SUBST、TEXPAND 等。用法与其它 RPN 函数一致：先输参数，再从 ALG 菜单（或命令目录 `CAT`，`rightShift`+`symbolic`）选函数执行。

各函数用途可看帮助 I L @HELP：输入函数首字母（如 ~c）配上/下方向键定到该条，按 @OK@ 打开；帮助界面的 @SEE1!（EXPAND）、@SEE2!（FACTOR）可跳到相关条目，@ECHO! 把示例复制到栈再按 ` 执行。另可用 TOOL NEXT CASCMD 浏览所有 CAS 命令。

## 表达式代入（substitution）
- SUBST（ALG 菜单）：在表达式中替换某个变量。
- 另一种代入：/I 键的 Shift（手册 ‚¦）。ALG 下把被代值用括号括起，如 x=2 代入 x+x²；RPN 下先输表达式（如 'x+x^2'），再输替换列表 {x 2}，最后按 ‚¦。
- 支持一次替换多个变量；也可把替换表达式先存成变量，再代入到原表达式。

## 用三角/对数函数改写表达式
- TRIG 菜单：/8 键的右 Shift（手册 ‚Ñ）。用三角恒等式把某类三角函数替换成另一类，如 ACOS2S 把 acos(x) 换成用 asin(x) 表示。第一项是 HYPERBOLIC 菜单（见第 2 章）。
- EXP&LN 菜单（手册 ‚Ð）：把表达式用指数/自然对数改写，含 LIN、LNCOLLECT、TEXPAND、EXPLN 等。其中 LIN、LNCOLLECT、TEXPAND 也出现在 ALG 菜单；LNP1、EXPM 在 MTH 的 HYPERBOLIC 菜单。

## ARITHMETIC 菜单（数论/多项式）
用 /1 键的 Shift（手册 „Þ）调出。CHOOSE 形式下选项 5–9（DIVIS、FACTORS、LGCD、PROPFRAC、SIMP2）是作用在整数/多项式上的常用函数；选项 1–4（INTEGER、POLYNOMIAL、MODULO、PERMUTATION）是子菜单：
- INTEGER：EULER、IABCUV、IBERNOULLI、ICHINREM、IDIV2、IEGCD、IQUOT、IREMAINDER、ISPRIME?、NEXTPRIME、PA2B2、PREVPRIME 等整数函数。
- POLYNOMIAL：ABCUV、CHINREM、CYCLOTOMIC、DIV2、EGCD、FACTOR、FCOEF、FROOTS、GCD、HERMITE、HORNER、LAGRANGE、LCM、LEGENDRE、PARTFRAC、PCOEF、PTAYL、QUOT、RESULTANT、REMAINDER、STURM、STURMAB。
- MODULO：ADDTMOD、DIVMOD、DIV2MOD、EXPANDMOD、FACTORMOD、GCDMOD、INVMOD、MOD、MODSTO、MULTMOD、POWMOD、SUBTMOD。
- PERMUTATION 子菜单下为对应函数。

## 模运算（modular arithmetic）
模为 n 的有限环：结果总落在环内（按符号约定可为正负值）。计算器用 {HOME CASDIR} 下的变量 MODULO 记录模块（默认 13），可直接给 MODULO 赋值或用 MODSTO 修改。
- 加减乘除乘方：ADDTMOD、SUBTMOD、MULTMOD、DIVMOD（商）、DIV2MOD（商+余数）、POWMOD。RPN 下先输两个数再按函数，例如 6+6 ≡ 0 (mod 12)。
- INVMOD 求模逆；MOD 算 m mod n（如 15` 8` MOD 得 7）；EXPANDMOD 把数折进环。
- MOD 的编程用途：n mod 2 = 0 判偶数，m mod n = 0 判 m 是 n 的倍数。

## 多项式与分式
常用标识：VX（{HOME CASDIR}，默认 'X'）是代数/微积分优先自变量，别当普通变量用。关键函数：
- GCD、LCM：两个多项式（或两个同长多项式列表）的最大公因式/最小公倍式。
- HORNER：HORNER(P(X),a) 做综合除法，返回 {商, a, P(a)}。
- CHINREM / ICHINREM：中国剩余定理（多项式/整数），输入两个向量 {表达式, 模}。
- EGCD：扩展 GCD，返回 {C,U,V} 使 C=U*A+V*B。
- PCOEF / PROOT：根列→系数列 / 系数列→根。
- PTAYL：PTAYL(P,a) = Q(X-a)，即按 (X-a) 幂展开的 Taylor 多项式。
- QUOT / REMAINDER：多项式相除的商与余。
- PEVAL 求值多项式；EPSX0 把绝对值小于 EPS（默认 1e-10）的系数置 0。PEVAL、EPSX0 不在 ARITHMETIC 菜单，需从命令目录 `CAT`（`rightShift`+`symbolic`）调出。
- TCHEBYCHEFF(n)：契比雪夫多项式（n<0 时为第二类）。
- 分式：EXPAND/FACTOR（ALG 菜单）展开与因式分解；SIMP2 化为最简分子/分母；PROPFRAC 化为「整数+真分式」；PARTFRAC 部分分式分解；FCOEF / FROOTS 按根与极点构造/提取分式。

## CONVERT 菜单与 REWRITE
用 /6 键的 Shift（手册 „Ú）调出，汇总各转换子菜单：UNITS（同 ‚Û，见第 3 章）、BASE（同 ‚ã，见第 19 章）、TRIGONOMETRIC（同 ‚Ñ）、MATRICES（见第 10 章）、REWRITE。
REWRITE 中作用于代数表达式的函数：DISTRIB、EXPLN、EXP2POW、FDISTRIB、LIN、LNCOLLECT、POWEREXPAND、SIMPLIFY。另有 I→R / R→I（整数↔实数，整数不带尾点、实数带尾点）、→NUM（把符号结果转浮点，同 /` 键的 Shift）、→Q（浮点转分数）、→Qπ（浮点转 π 的分数）。

## 实操示例（把 x=2 代入 x+x²，RPN）
参考手册源文按键（OCR 整理，键名按 get_capabilities().keys 确认）：
`³~„x+~„xQ2` `„ä~„x#2` `‚¦``
即：先输入表达式 'x+x^2'，再输入代入列表 {x 2}，最后按 /I 键的 Shift（‚¦）执行代入。完成后：
- 用 read_display_text 看栈顶与底部软键；用 read_stack 读层级 1 取回符号结果。
- 结果应为代入后的表达式（以计算器读回为准，不得心算冒充）。
- 若屏幕异常，先按一次 on 回主界面重来；出错按 cancel；每段连续按键后都必须 read_display_text 核对。

## 注意事项 / 常见坑
- 代数对象必须用单引号括起来；不带引号的字母/数字会被当作数值或变量引用，容易得到意外结果。
- RPN 下务必先输参数再选函数（运算、代入、模运算都遵循），这是最常见的手误。
- 菜单内容随系统 flag 117 变化：CHOOSE 框 或 SOFT 菜单。SOFT 形式下子菜单会显示为独立软键，属正常现象。
- 不少函数彼此重叠（如 LIN、LNCOLLECT、TEXPAND 同时出现在 ALG 与 EXP&LN），选一个入口即可。
- VX 是 CAS 优先自变量变量，编程时避免用 VX 命名自己的变量。
- 模运算做除法并非总是存在（如 mod 12 下 5/6 无定义）；DIVMOD 只给商，DIV2MOD 给商与余数，别混用。
- MOD 结果总在 [0, n-1] 内，用于奇偶/倍数判断很顺手。
- PEVAL、EPSX0 等不在 ARITHMETIC 菜单，需从命令目录 `CAT`（`rightShift`+`symbolic`）调出，别在菜单里找不到就以为没有。
- 手册中 Shift 键符号（‚/„）的左右标注可能因版本而异，调出菜单以实际屏幕为准；不确定时在菜单里确认为妥。每次关键操作都真实读回核对才可下结论。
