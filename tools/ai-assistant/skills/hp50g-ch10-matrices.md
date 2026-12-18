---
name: hp50g-ch10-matrices
description: "矩阵的创建、编辑、存取、行列显示、矩阵变量管理与基本操作。"
whenToUse: "模型需要录入/编辑矩阵、管理矩阵变量时"
---

# Creating and manipulating matrices

## 本章能力与适用场景

本章讲如何在 HP 50g 上创建矩阵并操作其元素。矩阵是「按行列排布的矩形对象数组」，一个 n 行 m 列的矩阵有 n×m 个元素，用 `aij` 表示第 i 行第 j 列的元素；当行数等于列数（m=n）时为方阵，主对角线是 `aii`。本章覆盖：如何录入矩阵（矩阵编辑器或直接在堆栈输入）、如何存取与拆分元素、如何用函数生成各类矩阵（常数阵/单位阵/随机阵/范德蒙阵/希尔伯特阵等）、如何按列与按行操作矩阵，以及矩阵变量（如 A）的保存与回读。

开始前先确认状态：`get_status` 若 `shutdown=true`（已关机）先按一次 `on` 开机；每次新计算前先按一次 `on` 回到主界面；每段连续按键后都用 `read_display_text` 核对，结果以计算器读回（`read_display_text` / `read_stack`）为准，出错用 `cancel` 释放按键。

## 输入矩阵

**方法一：矩阵编辑器（Matrix Writer）**。真实 ROM 验证入口：`leftShift`+`quote`（键帽 `MTRW`；也可 `apps`→`eight`→`soft6`）。打开后底栏为 `EDIT | VEC | ←WID | WID→ | GO→ | GO↓`，可按 `soft2` 切换 VEC，按 `soft5`/`soft6` 选择 `GO→`/`GO↓`。逐格录入（每格数字可含 `negate`、`decimal`），按 `enter` 提交当前格；**不要假设提交后光标一定前进**，用方向键明确移动：同一行内按 `right` 到下一列，换行时按 `down` 再按 `left`（列数−1）次回到下一行首格。稳定批量写法：`值 enter right 值 enter right ...`，每行最后一个值后 `enter` 不按 `right`，改为 `down` 加若干 `left`。填完最后一个元素并提交后，再按一次 `enter` 把矩阵送回栈（若仍在网格编辑状态可再按一次 `enter`）；用 `read_stack(level=1)` 核对 `objectType=matrix` 与 `formula`。

**方法二：直接在堆栈输入**。打开一组外层方括号 `[`，每一行再用一组内层方括号包住，行内与行间元素用逗号（`rightShift` 相关组合键）分隔，如 `[[1,2,3],[4,5,6],[7,8,9]]`。在 RPN 模式下，第一组内括号之后可以省略后面的内括号，直接写 `[[1 2 3] 4 5 6 7 8 9]`。输入完毕按 `enter` 结束。要长期使用可存入变量：RPN 用 `³` 加变量名（如 `~a`）+ 键 `K`（STO）保存为 `A`，ALG 用 `K~a`；之后按 `J` 再点变量软键即可回读。

**直接输入键位（RPN 实测）**：`leftShift`+`multiply` 插入一对 `[ ]`（光标在内），连按两次得到 `[[ ]]`；元素之间用 `space` 分隔，负号用 `negate`。向量 `[8 -11 -3]` 的完整按键为 `leftShift`+`multiply` → `eight space one one negate space three negate enter`。3×3 矩阵可用 `[[2 1 -1]` → `right`（越过内层 `]`）→ 其余元素以空格分隔 → `enter` 的格式输入，实测读回 `[[2 1 -1] [-3 -1 2] [-2 1 2]]`。较大的矩阵优先用 Matrix Writer。

## 生成矩阵的函数：MAKE / CREATE 菜单

矩阵函数集中在两组菜单里，内容基本一致：`MTH/MATRIX/MAKE`（简称 MAKE）与 `MATRICES/CREATE`（简称 CREATE，经 `rightShift`/`leftShift` 目录组合进入）。两者都含 `GET`、`GETI`、`PUT`、`PUTI`、`SUB`、`REPL`、`RDM`、`RANM`、`HILBERT`、`VANDERMONDE`、`IDN`、`CON`、`→DIAG`、`DIAG→`；CREATE 还带 `COLUMN` 与 `ROW` 子菜单，MAKE 多一个 `SIZE`。系统 flag 117 设为 soft MENU 时，这些函数以底部软键 `soft1`–`soft6` 显示（按 `L` 翻页）；设为 CHOOSE boxes 时是滚动列表。具体函数名与软键位置请在菜单里确认，不要凭记忆写。

## 元素存取：GET / PUT / GETI / PUTI

与列表/向量不同，矩阵元素需用两个索引 `{行, 列}` 的列表定位。

- `GET`：给定位置 `{row,col}` 取出该元素。RPN 下把矩阵、位置列表放在栈上，调用 `GET`。等价做法是直接输入 `(row,col)` 后 `enter`。
- `PUT`：把新值写入某个位置。参数依次为矩阵、位置 `{row,col}`、新值，调用 `PUT`。
- `GETI` / `PUTI`：供 RPL 程序重复取/放用，会自动维护并递增索引。注意递增方向是**按列优先**（如 `{2,2}` → `{2,3}`），`GETI` 同时把取出的值放在栈层 1、递增后的索引留在下一层；`PUTI` 则把新值写入给定位，矩阵在栈层 2、递增后的索引在栈层 1。

## 尺寸与转置：SIZE / TRN

- `SIZE`：返回 `{行数, 列数}` 的两元素列表，放在栈层 1。RPN：`@A@ SIZE`。
- `TRN`：求共轭转置（转置后再取共轭）。若输入是实矩阵，结果即为普通转置；需要纯转置用 `TRAN`（位于 `MATRICES/OPERATIONS` 子菜单）。RPN：`@A@ TRN`。

## 生成常数阵与单位阵：CON / IDN

- `CON`：`{rows,cols}` + 一个常数 → 以该常数为所有元素的 rows×cols 矩阵。RPN：`{4,3} enter 1.5 negate enter CON` 得到 4×3、元素全为 −1.5 的矩阵。
- `IDN`：给定尺寸生成单位阵（主对角线全 1、其余为 0）。参数可以是单个整数，也可以是已存在的**方阵**（取其行列数生成同尺寸单位阵）。RPN：`4 enter IDN`，或 `@A@ IDN`。若传入非方阵（矩形）矩阵会报错。

## 重定维度与随机阵：RDM / RANM

- `RDM`：重新定维度（向量↔矩阵互转）。输入为原向量/矩阵 + 一个尺寸列表：单元素 `{n}` 表示转成 n 元向量，两个元素 `{rows,cols}` 表示转成 rows×cols 矩阵。RPN：`[1,2,3,4,5,6] enter {2,3} enter RDM` 得 2×3 矩阵；对已有矩阵 `{3,2} enter RDM` 变 3×2；`{6} enter RDM` 把 6 元矩阵变回 6 元向量。
- `RANM`：`{rows,cols}` → 随机整数矩阵，也可传入矩阵以生成相同尺寸的新矩阵。RPN：`{2,3} enter RANM`。根据《Advanced User’s Reference Manual》印刷页 3-191，元素为 −9 至 9 的整数，0 的概率为 0.1，其余各整数的概率为 0.05。

## 子矩阵：SUB / REPL

- `SUB`：从原矩阵取出一个子矩阵，需给起始 `{r1,c1}` 与终止 `{r2,c2}` 两个位置。RPN：`{1,2} enter {2,3} enter SUB` 取出第 1–2 行、第 2–3 列的 2×2 子矩阵。
- `REPL`：把一个小矩阵插入/替换进一个更大矩阵，参数依次为「目标矩阵、插入起始位置 {r,c}、要插入的小矩阵」。RPN 下需先把 2×2 子矩阵与 3×3 大矩阵分别摆好，用交换键（`™`）调换栈层顺序，再 `{1,2} enter ™ REPL`。

## 对角化：→DIAG / DIAG→

- `→DIAG`：把 n×n 方阵的主对角线取出来，做成 n 元向量。RPN：矩阵在栈上直接调 `→DIAG`。
- `DIAG→`：参数为一个向量 + `{rows,cols}`，生成对角线为向量主对角线元素的矩阵。RPN：`[1,-1,2,3] enter {3,3} enter DIAG→` 得 3×3 对角阵；`[1,2,3,4,5] enter {3,2} enter DIAG→` 得 3×2 对角阵。注意矩形矩阵的主对角线从 (1,1) 起沿 (2,2)、(3,3)… 走，直到行或列被耗尽为止；行与列哪个先耗尽就只取到哪个位置。

## 范德蒙阵与希尔伯特阵：VANDERMONDE / HILBERT

- `VANDERMONDE`：给定数据列表 `{x1,x2,…,xn}` 生成 n 阶范德蒙矩阵，n 即列表长度。RPN：`{1,2,3,4} enter VANDERMONDE`。
- `HILBERT`：给定维度 n 生成 n×n 希尔伯特矩阵，其元素 `h(j,k)=1/(j+k−1)`，常用于数值线性最小二乘拟合。RPN：`n enter HILBERT`。

## 按列操作：→COL / COL→ / COL+ / COL− / CSWP

- `→COL`：把矩阵拆成若干个列向量。分解后第一个列占据最高栈层，栈层 1 是原矩阵的列数；原矩阵不再存活于堆栈。RPN：`@A@ →COL`。
- `COL→`：与 `→COL` 相反，给定 n 个等长向量与个数 n，把向量作为列拼成矩阵。RPN 下把 n 个向量放在栈层 n+1…2、个数 n 放在栈层 1，调用 `COL→`。
- `COL+`：参数为矩阵、与行数同长的向量、列号 n，把该向量插入为第 n 列。
- `COL−`：参数为矩阵、列位置 n，返回「去掉第 n 列后的矩阵」与「被抽出的列向量」。
- `CSWP`：交换两列。RPN 下矩阵在栈层 3、两个列索引在栈层 1 与 2，调用 `CSWP` 交换第 i、j 列。

## 按行操作：→ROW / ROW→ / ROW+ / ROW− / RSWP / RCI / RCIJ

- `→ROW`：把矩阵拆成行向量。第一个行占据最高栈层，栈层 1 是行数；原矩阵不再存活。RPN：`@A@ →ROW`。
- `ROW→`：给定 n 个等长向量与个数 n，把向量作为行拼成矩阵。RPN 下向量放栈层 n+1…2、个数 n 放栈层 1。
- `ROW+`：参数为矩阵、与列数同长的向量、行号 n，把该向量插入为第 n 行。
- `ROW−`：参数为矩阵、行位置 n，返回「去掉第 n 行后的矩阵」与「被抽出的行向量」。
- `RSWP`：交换两行。RPN 下矩阵在栈层 3、两个行索引在栈层 1 与 2。
- `RCI`：把第 i 行乘一个常数并替换原位。RPN 下矩阵在栈层 3、常数在栈层 2、行号在栈层 1，调用 `RCI`。
- `RCIJ`：第 i 行乘常数 C 后加到第 j 行，替换第 j 行（高斯消元常用的行操作）。RPN 参数依次为矩阵、常数、被乘的行号、被替换的行号，调用 `RCIJ`。

## 实操示例

以 RPN 模式用 `CON` 生成一个 4×3、元素全为 −1.5 的矩阵为例。先确认处于 RPN 模式并按一次 `on` 回到主界面，之后逐步：

```
[leftShift 开启大括号 {] four [逗号键] three [rightShift 闭合大括号 }] enter
one decimal five negate enter
[打开 MAKE/CREATE 菜单，选择 CON]
```

每段连续按键后调用 `read_display_text` 核对：第一段应回显列表 `{4 3}`（或 `{4,3}`），第二段应显示常数 `-1.5`，应用 `CON` 后堆栈应出现一个 4×3 矩阵，全部元素为 −1.5。用 `read_stack` 读取 level 1：应读回一个 4×3 的矩阵对象（元素均为 −1.5）。大括号、逗号与菜单入口的具体键位请先由 `get_capabilities().keys` 确认再执行，不要心算冒充结果；读回确认后如需再算，按一次 `on` 清场。

## 注意事项 / 常见坑

- 矩阵元素用 `{row,col}` 两个索引定位，与列表/向量的单索引不同。
- `GETI`/`PUTI` 的索引递增方向是**按列优先**（先增列再增行），别按行方向理解。
- `TRN` 对实矩阵就是转置；对复矩阵是「转置+共轭」，需纯转置时用 `TRAN`。
- `IDN` 只能接受单个整数或**方阵**，传入矩形（非方阵）矩阵会报错。
- `CON`/`DIAG→` 等生成函数的尺寸列表要写成 `{rows,cols}`，别写成 `[rows,cols]`（方括号是向量/矩阵，大括号才是列表）。
- `COL→`/`ROW→` 要求把向量放在栈层 n+1…2、个数 n 放栈层 1，顺序颠倒会拼错；`→COL`/`→ROW` 分解后原矩阵不再存活。
- `RCI` 是「乘常数替换本职行」，`RCIJ` 是「乘常数加到另一行」，参数顺序别弄反（矩阵、常数、被乘行、被替换行）。
- 矩阵功能在 MAKE 与 CREATE 菜单中各有一个入口，内容几乎相同；系统 flag 117 决定它显示为 CHOOSE 列表还是 soft MENU 软键，具体以 `get_capabilities().keys` 与菜单为准。
- 键名大小写敏感，以 `get_capabilities().keys` 为准；每段连续按键后都要 `read_display_text` 核对，出错用 `cancel`，开始新计算先按一次 `on`，关机态先按一次 `on` 开机。
