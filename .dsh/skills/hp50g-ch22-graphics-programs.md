---
name: hp50g-ch22-graphics-programs
description: "用程序做图形（GROB）操作、绘制、图形叠加与屏幕对象处理。"
whenToUse: "模型用程序处理图形对象、绘制或叠加图形时"
---

# Programs for graphics manipulation

## 本章能力与适用场景

本章讲如何**用程序（而非纯交互）操作图形的对象（GROB）**，包括绘制、叠加、标注与屏幕对象的处理。相比第 12 章用预置输入表单做交互式图形，本章的重点是：把图形命令写进 RPL 程序，用来在数值结果之外补充图形，例如给一个函数画图、给统计矩阵 ΣDAT 画柱状图，或做图形叠加与动画。建议按第 21 章的方式使用 RPN 模式，并把系统 flag 117 设为 SOFT MENU（软菜单标签）。

开始前先确认状态：`get_status` 若 `shutdown=true`（已关机）先按一次 `on` 开机；每次新计算前先按一次 `on` 回到主界面；每步 `press_keys` 后都用 `read_display_text` 核对，结果以计算器读回（`read_display_text` / `read_stack`）为准，出错用 `cancel` 释放按键。

## 进入 PLOT 菜单

绘图命令集中在 PLOT 菜单。手册给出的入口为：先打开 MODES/菜单（`„°L@)MODES @)MENU@ @@MENU@`，此类 `„°…` 记法指左/右 Shift 组合打开的目录菜单，具体键位请先由 `get_capabilities().keys` 确认再执行）。更省事的做法是**用户定义键 C**：在堆栈输入列表 `{ S << 81.01 MENU >> 13.0 }`，用 `STOKEYS`（`„°L@)MODES @)KEYS @@STOK@`）把这个可执行程序挂到键 C；此后按 `„Ì`（同 `~` 组合）再按 `C` 即打开 PLOT 菜单。要触发用户定义键，必须先按 `„Ì`（与 `~` 同一个键）。用 `@RCLKE` / `@RCLK` 可回读已存的键定义（默认只有 `{S}`）。含软键的多层菜单用 `L` 翻到下一页。

## 二维图参数：PPAR 菜单

PLOT 菜单（软键 `@PPAR` 进入）里的命令会写进变量 PPAR，格式为 `{ (xmin, ymin) (xmax, ymax) indep res axes ptype depend }`。

- `INDEP` / `DEPND`：指定自变量/因变量名与（可选）取值范围，默认分别为 `'X'`、`'Y'`。取值可以是变量名 `'Vel'`、列表 `{ Vel }`、`{ Vel 0 20 }`、`{ 0 20 }` 或两个数 `0 20`。
- `XRNG` / `YRNG`：指定 x/y 轴的取值范围，输入最小与最大两个数。默认 x 为 −6.5…6.5，y 为 −3.1…3.2。
- `RES`：分辨率，独立变量取值的间隔；可用用户单位实数，或用像素的二进制整数（以 `#` 开头，如 `#10`）。
- `CENTR`：给定点 `(x,y)`（或单值 x），把绘图中心移到该点。
- `SCALE` / `SCALEW` / `SCALEH`：设定每 tick 的用户单位（SCALE 给 xscale yscale 两个数；SCALEW 乘水平比例、SCALEH 乘垂直比例），可用来缩放图形（zoom）。
- `ATICK`：坐标轴刻度标注。可给实数 x、两实数列表 `{x y}`、二进制整数 `#n`，或两二进制列表 `{#n #m}`。
- `AXES`：给定中心 `(x,y)`，或列表 `{(x,y) atick "x-label" "y-label"}`；写入 PPAR 第 5 参数。
- `@INFO`（或 `‚@PPAR`）：显示当前 PPAR 一览（含 Indep/Depnd、Xrng/Yrng、Res）。`RESET` 恢复默认。

## 二维图类型与标注软键

- `@PTYPE`：列出二维图的类型软键：Function、Conic、Polar、Parametric、Truth、Diff Eq；在程序里按下一个会把对应函数调用放进程序。
- `@LABEL`：给坐标轴加标签，含变量名与轴的最小/最大；变量名取自 PPAR。
- `@AUTO`（自动缩放）：二维图中按类型计算范围——FUNCTION 依 EQ 采样；CONIC 把 y 轴比例等于 x 轴；POLAR/PARAMETRIC 依独立变量采样 x、y；TRUTH 无效；BAR/HISTOGRAM 依 ΣDAT 把 x 轴设为 0…n+1；SCATTER 依 ΣDAT 的因/自变量定范围。三维图下 AUTO 不动作。
- `@INFO`：交互式查看当前绘图参数（仅交互，不可编程）。
- `@EQ`：变量 EQ 是系统保留名，存当前要绘的方程或解；`EQ` 软键等价于列出该变量当前内容。
- `@ERASE` / `@DRAX` / `@DRAW`：清空图形窗口 / 画可见坐标轴 / 画出 PPAR 所定义的图。

## 三维图：VPAR 菜单

PLOT 菜单里的 `@3D` 含 `PTYPE` 与 `VPAR` 两个子菜单和一个 `EQ` 变量。3D 的 PTYPE 含 Slopefield、Wireframe、YSlice、Ps-Contour、Gridmap、Pr-Surface。VPAR（Volume PARameters）描述作图的平行六面体空间，变量 VPAR 格式为 `{xleft, xright, ynear, yfar, zlow, zhigh, xmin, xmax, ymin, ymax, xeye, yeye, zeye, xstep, ystep}`。

- `XVOL` / `YVOL` / `ZVOL`：给定最小、最大，指定作图空间的视区，默认各为 −1…1。
- `XXRNG` / `YYRNG`：给定最小、最大，指定生成 z=f(x,y) 时 x、y 的取值区间，默认同 XVOL/YVOL。
- `EYEPT`：给定 x、y、z，指定观察三维图（视点）的位置，改变视点可得不同视图。
- `NUMX` / `NUMY`：指定沿各方向生成网格的点数/步数。
- `@INFO` 显示视区与观察点等信息；`RESET` 恢复默认。

## 统计图：STAT 菜单

PLOT 里的 `@STAT` 面向统计图，主要操作矩阵 ΣDAT。

- `@PTYPE`：Bar、Histogram、Scatter 三类。
- `@DATA`：管理 ΣDAT——`Σ+` / `Σ-` 增删数据行、`CLΣ` 清空 ΣDAT。
- `@ΣPAR`：`XCOL` / `YCOL` 指定 x、y 列；`MODL` 选数据拟合模型（`@!MODL` 里可选 Linear/Log/Exp/Power/Best 拟合）；`RESET` 恢复默认。ΣPAR 格式为 `{ x-column y-column slope intercept model }`。

PLOT 里的 `@FLAG` 是纯交互选项：`AXES`（显示坐标轴）、`CNCT`（点与点相连）、`SIMU`（同一套轴上同时画多张图）。

## 用程序生成图

在程序里生成图的一般步骤：先按需设好 EQ（除基于 ΣDAT 的图外都要把表达式/函数引用存入变量 EQ），再装入 PPAR、或 PPAR+ΣPAR、或 PPAR+VPAR；最后调用**类型名函数**：`FUNCTION`、`CONIC`、`POLAR`、`PARAMETRIC`、`TRUTH`、`DIFFEQ`、`BAR`、`HISTOGRAM`、`SCATTER`、`SLOPE`、`WIREFRAME`、`YSLICE`、`PCONTOUR`、`GRIDMAP`、`PARSURFACE`。程序里可在开头 `{PPAR EQ} PURGE` 清掉旧值，用 `STEQ` 存入方程（或直接 `'…' STEQ`），结尾在 `DRAW` 之后加 `PICTURE` 把图形屏幕回收到堆栈。交互与程序两条路径的通用顺序是：选 PTYPE → 把要绘的表达式存入 EQ（PARAMETRIC 用 `'X(t)+iY(t)'` 形式）→ 指定自变量/因变量名与范围 → 用列表 `{ center atick x-label y-label }` 设 AXES → 用 `ERASE`、`DRAX`、`LABEL`、`DRAW` 画出带轴与标签的完整图。

## 图形绘制命令：PICT 菜单

程序里用 PICT 菜单（入口 `„°L@PICT@`）的命令直接画图。这些命令作用于图形窗口，窗口的 x、y 范围由 PPAR 决定。

- `PICT`：特殊变量，存当前图形窗口内容；名不能加引号，且只能存图形对象。
- `PDIM`：给定两个点对 `(xmin,ymin)(xmax,ymax)` 或两个二进制整数 `#w #h`，把 PICT 置为空白；点对改写 PPAR 用户坐标范围，`#w #h` 则改变像素尺寸。PICT 最小 131×64 像素，最大宽 2048 像素。
- `LINE` / `TLINE`：给定两个点对或两对像素坐标，画两点间线段（TLINE 为 Toggle，翻转路径上像素的开/关）。`BOX` 以两对角点画框。`ARC` 给定圆心 `(x,y)`、半径 r、起止角 θ1、θ2 画弧。
- `PIX?` / `PIXON` / `PIXOFF`：给定点 `(x,y)` 或 `{#n #m}`，分别查询像素是否亮、点亮、点灭。
- `PVIEW`：给定点坐标把 PICT 放到以该点为左上角的位置；空列表则居中显示。它不激活图形光标或图形菜单，要那些功能用 `PICTURE`。
- `PX→C` / `C→PX`：像素坐标 `{#n #m}` 与用户坐标 `(x,y)` 之间的换算。

## 像素坐标

标准屏为 131×64 像素。像素坐标从左上角 `{#0 #0}`（对应用户坐标 `(xmin, ymax)`）起，右下角 `{#82h #3Fh}` 对应用户坐标 `(xmax, ymin)`。图形对象（GROB）的宽度（栈层 2）与高度（栈层 1）可用 `SIZE` 读出。

## 动画：ANIMATE

把多张图放到堆栈后可用函数 `ANIMATE`（菜单 `„°L@)GROB L @ANIMA`）依次播放。先把生成的图用 `PICT RCL` 放上堆栈，当 n 张图在层 n…1 时，用 `n ANIMATE` 动画。更通用的格式：`n-graphs { n {#X #Y} delay rep } ANIMATE`，其中 `{#X #Y}` 为要显示区域的右下角像素坐标，delay 为相邻图形间隔秒数，rep 为重复次数。把组成动画的图形做成列表（如 `11 {…} →LIST`）后，用 `OBJ→` 拆分再由 `ANIMATE` 重放；`REVLIST +` 可正向再反向播放。按 `$` 停止动画，用 `ƒ` 丢弃留在层 1 的个数。

## 图形对象 GROB

GROB（GRaphics OBjects）是图形的逐像素位图描述（一串 0/1 位）。把图转成 GROB：先 `PICT RCL` 把当前图放上堆栈，用 `→GROB`（菜单 `„°L@)GROB @→GROB`）转换；转换时参数 `0/1` 表示小对象、`2` 中等、`3` 大。也可把方程或字符串（如 `'X^2+3'`、`"SINE FUNCTION"`）转成 GROB 用来给图注字。GROB 菜单其余命令：

- `BLANK #n #m`：按像素宽高创建空白图形对象（类似 PDIM）。
- `GOR`：把 grob1 叠加到 grob2（或 PICT）上，重叠区用 OR 决定像素；`GXOR` 同操作但用 XOR。当 grob2 用 PICT 替换时这两者不产出结果，需用 `PICT RCL` 或 `PICTURE` 回读到堆栈才可见。
- `→LCD`：把指定 GROB 从左上角开始显示在屏幕上；`LCD→`：把堆栈+菜单显示的内容抓成 131×64 的 GROB。
- `SIZE`：对 GROB 显示宽（层 2）与高（层 1）。

## 实操示例（RPN，函数图）

以交互方式绘出以 r 为自变量、s 为因变量的函数 Y=√r 并加轴与标签（PLOT 菜单经由上面的用户定义键 C 触发）。先确认 RPN 模式、按一次 `on` 回主界面、按一次 `„Ì C` 进入 PLOT，然后逐步：

```
@PTYPE @FUNCT                     # 选 FUNCTION 类型
[左/右 Shift 进入引号输入] sqrt r 引号闭合 enter → 存键 @EQ   # 把 '√r' 存入 EQ
@PPAR
~r enter @INDEP                    # 自变量 r
~s enter @DEPND                    # 因变量 s
one negate [decimal] enter one decimal zero enter @XRNG   # 设 x 范围
one negate [decimal] enter one decimal five enter @YRNG   # 设 y 范围
{ (0,0) {.4 .2} "Rs" "Sr" } enter @AXES   # 轴心/刻度/标签
@PLOT @ERASE @DRAX [L] @LABEL [L] @DRAW   # 清屏、画轴、加标签、画图
```

每步 `press_keys` 后 `read_display_text` 核对菜单项与软键标签；画完用 `@INFO` 核对 PPAR 中 Xrng/Yrng/Res 是否如所设（Range 以读回为准），用 `read_stack` 读 level 1 的 `EQ` 应回显 `'√r'`。`„°…` 菜单入口、引号输入与软键的确切键名请先由 `get_capabilities().keys` 确认再执行；不要心算冒充结果，读回确认后再继续。程序化做法是把同一组命令写进程序（结尾加 `PICTURE`），存入一个变量名（如 `PLOT1`）后按 `J` 再按对应软键运行。

## 注意事项 / 常见坑

- 进入 PLOT 前必须先定义并触发用户定义键：定义键列表为 `{ S << 81.01 MENU >> 13.0 }`，触发时先按 `„Ì`（同 `~` 键）。不要臆造系统固有的 PLOT 快捷键。
- `@INFO` 仅交互、不可编程；`@AUTO` 对三维图无动作，对 TRUTH 也无动作。
- `CENTR` 中心、`SCALE`/`SCALEW`/`SCALEH` 做缩放；`SCALE` 是「每 tick 用户单位」，`SCALEW`/`SCALEH` 是乘比例，别混用。默认 x 范围 −6.5…6.5、y 范围 −3.1…3.2；VPAR 的 XVOL/YVOL/ZVOL 各默认 −1…1。
- `PICT` 变量名不能加引号，且只能存图形对象；`PDIM` 用 `(xmin,ymin)(xmax,ymax)` 改写用户坐标范围，用 `#w #h` 只改像素尺寸。
- `GOR`/`GXOR` 叠加目标是 PICT 时不产出结果，需用 `PICT RCL` 或 `PICTURE` 回读。
- 三维图的 VPAR、统计二维图的 ΣPAR 各有自己的变量格式；面向 ΣDAT 的图不需要 EQ，但需要 ΣPAR（含 x/y 列、斜率、截距、模型）。
- 程序里生成图结束要用 `PICTURE` 把图形屏幕回收到堆栈，否则看不到/取不到结果；`@EO`/`@CANCL` 等结束绘图要回到正常显示。
- 键名大小写敏感，以 `get_capabilities().keys` 为准；每步 `press_keys` 后都要 `read_display_text` 核对，出错用 `cancel`，开始新计算先按一次 `on`，关机态先按一次 `on` 开机。
