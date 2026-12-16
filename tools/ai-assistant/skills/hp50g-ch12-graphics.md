---
name: hp50g-ch12-graphics
description: "函数绘图（绘图窗口、Plot/绘图设置、缩放/追踪）、极坐标/参数/序列绘图、图形应用。"
whenToUse: "模型需要绘制函数图象、设置绘图窗口或读取图上信息时"
---

# Graphics

## 本章能力与适用场景

本章讲 HP 50g 的图形功能：既画平面直角坐标函数 y=f(x)，也支持极坐标 r=f(θ)、参数曲线 x=x(t)/y=y(t)、圆锥曲线、直方图/条形图/散点图，以及多种三维曲面（Fast3D、Wireframe、Ps-Contour、Y-Slice、Gridmap、Pr-Surface）；还覆盖一阶微分方程数值解图形（Diff Eq）、不等式区域图（Truth）和斜率场（Slopefield）。需「把函数画出来、设置绘图窗口、或在图上读取坐标/根/斜率/面积」时查阅。

绘图是三步流程：PLOT SETUP（选类型与自变量）→ PLOT-FUNCTION（填要画的函数）→ PLOT WINDOW（设窗口范围）→ `@ERASE` `@DRAW` 绘制 → 需要时加标签、追踪或进 FCN/EDIT/ZOOM 菜单读信息；绘制出的图象以图形对象存入栈。开始前先 `get_status`（`shutdown=true` 先按 `on` 开机），每次新操作先按一次 `on` 回主界面，每步 `press_keys` 后都用 `read_display_text` 核对屏幕与软键，结果以计算器读回为准，出错用 `cancel`。

## 六个绘图入口（leftShift + soft1…soft6）

用左移位键与最上面一排软菜单键（F1–F6）组合进入，对应手册标注的字母 A–F（F1–F6 键上的黄色 ALPHA 字母正是 A–F，故手册里「„ô(D)」即 `leftShift`+`soft4`）。进入时先按 `leftShift` 再按对应软键（RPN 模式需同时按下）：

| 入口 | 组合键 | 功能 | 字母 |
| --- | --- | --- | --- |
| PLOT SETUP | `leftShift` `soft4` | 选绘图类型 TYPE 与自变量 INDEP | D |
| PLOT-FUNCTION | `leftShift` `soft1` | 填入/编辑要画的函数（Y1(X)=…） | A |
| PLOT WINDOW | `leftShift` `soft2` | 设水平/垂直视野范围 | B |
| 绘制 GRAPH | `leftShift` `soft3` | 按 PPAR 与当前函数直接绘出（会叠加旧图） | C |
| TABLE SETUP | `leftShift` `soft5` | 设函数表的起始值与步长 | E |
| TABLE | `leftShift` `soft6` | 显示函数取值表 | F |

注意：`leftShift`+`soft3`（GRAPH）会立即绘制并叠加到已有图；若不想叠加，用各窗口里的 `@ERASE` `@DRAW` 两个软键。

## 绘图类型（PLOT SETUP 里按 @CHOOS）

TYPE 默认是 Function。按 `@CHOOS` 弹下拉菜单，用 `up`/`down` 方向键浏览，`@OK` 选定。可选类型：Function（y=f(x)）、Polar（r=f(θ)）、Parametric（x=x(t)/y=y(t)）、Diff Eq（一阶微分方程解 Y'(T)=F(T,Y)）、Conic（圆锥曲线）、Truth（不等式真值图）、Histogram/Bar/Scatter（基于 ΣDAT 的直方图/条形图/散点图）、Slopefield（y'=f(x,y) 斜率场）、Fast3D/Wireframe（z=f(x,y) 曲面；前者可动视角、后者静态可设视点）、Ps-Contour（曲面等值线）、Y-Slice（固定 x 的 z-y 切片动画）、Gridmap（复函数实/虚部网格）、Pr-Surface（参数曲面）。

## 绘制函数 y=f(x) 的基本步骤

以 f(x)=exp(−x²/2)/√(2π) 为例。先按 `variables`（J 键）查看当前目录；若已定义变量 X 先用 `PURGE` 删除（X 是绘图自变量，不希望被预定义）。

1. `leftShift` `soft4`（PLOT SETUP）：确认 TYPE=Function、Indep='X'，按 `next` `@OK` 返回。此时软键出现新变量 PPAR（Plot PARameters），`rightShift`+对应软键可见其内容，查看后按 `backspace` 丢下该行。
2. `leftShift` `soft1`（PLOT-FUNCTION）：按 `@ADD` 进方程书写器，键入等号右侧表达式，按确认返回键（手册记作 backtick「`」，接受该式并回该窗口，通常即 `enter`，以读屏为准）。软键出现 EQ 与 Y1：`rightShift`+对应软键可查看 EQ（内容是函数名 'Y1(X)'）与 Y1（程序 `<< →X '…' >>`）。
3. `leftShift` `soft2`（PLOT WINDOW）：设 H-VIEW（如 −4 到 4），光标放 V-View 字段后按 `@AUTO` 自动生成 V-VIEW。
4. 依次按 `@ERASE`、`@DRAW` 画出图象（等计算器完成）。
5. 加标签：`@EDIT` `next` `@LABEL` `@MENU`；恢复第一组图形菜单按 `next`+软键(PICT)。
6. 追踪：`@TRACE` `@(X,Y)`，再用 `left`/`right` 方向键沿曲线移动，屏幕下方显示当前点坐标（如上述函数 x=1.05 处 y=0.231，x=−1.48 处 y=0.134）。返回 PLOT WINDOW 按 `@CANCL`。

## 函数信息读取（@)FCN 菜单）

绘制后按 `@)FCN` 进函数菜单（结果会压栈）：`@ROOT` 求根（先移光标到根附近，会用 SIGN REVERSAL 提示）、`@ISECT` 求与 x 轴（或两曲线）交点、`@SLOPE` 求该点切线斜率、`@EXTR` 求极值、`@AREA` 求曲线下面积、`@SHADE` 阴影填充；第二组（`next`）有 `@VIEW` 闪现所绘方程、`@NEXQ` 显示当前函数名；还有显示相对光标位置的 f(x) 值、求该点切线方程（TANL），以及绘制导数曲线的按键（同时画 f 与 f'，并把导数并入 EQ 列表）。退出：`@)PICT`（或 `next`+PICT），再 `@CANCL` 回 PLOT WINDOW，`next` `@OK` 回主界面。

## PPAR 与相关变量

- **PPAR**（Plot PARameters）：绘图参数，随类型与窗口选择而变，含两个序对（窗口左下/右上坐标）、自变量名 X、自变量增量（0 表示按 1 像素步进）、坐标轴交点与刻度注记、绘图类型（如 FUNCTION）、y 轴标签；不存在则每次绘图自动生成。
- **EQ**：要绘的方程（单个或列表），绘制导数曲线后自动并入。**Y1 / X**：`@ADD` 定义函数时自动生成并存为 UserRPL 程序；X 是绘图最后取的自变量采样值。**TPAR**：设函数表后生成，存起始值/步长等。**VPAR**：三维图体积参数。**ΣDAT**：直方图/条形图/散点图的保留数据变量，用 STOΣ 存入统计矩阵。

## 其它绘图类型要点

- **极坐标**：角度设弧度；TYPE=Polar，表达式形如 2*(1-SIN(θ))，自变量定为 θ。H-VIEW/V-VIEW 只决定显示比例，与自变量范围无关；绘得心形线（cardioid）。`@TRACE` `@(X,Y)` 底部显示角度 θ 与半径 r（r 默认标为 Y）。
- **圆锥曲线**：TYPE=Conic，把方程或列表存入 EQ，Indep='X'、Depnd='Y'；用 `@RESET` 把自变量低/高复位为 Default，再设窗口范围后 `@ERASE` `@DRAW`。Conic 类型对圆/椭圆的左右极值区可能不绘制。
- **参数曲线**：TYPE=Parametric，表达式写作复数 `X(t)+i*Y(t)`，自变量为 t；在 PLOT WINDOW 先设 Indep 低/高/步长（如 0、2、0.1），再 `@AUTO` 自动生成窗口范围。
- **差分方程**：TYPE=Diff Eq，表达式为 F(T,Y)，设 H-Var/V-Var（默认 H-Var:0、V-Var:1），Indep 定为 t；在 PLOT WINDOW 设 H-VIEW/V-VIEW、Init 与 Final、Init-Soln（初始解），Step/Tol 保留默认；步长过大图形不平滑，可把 Step 调小（如 0.1）。
- **真值图**：TYPE=Truth，输入不等式或列表；逐点采样整个定义域，绘制慢需耐心；也可把多个条件相乘成一个表达式。
- **Bar / Scatter**：先用矩阵与 STOΣ 把数据存入 ΣDAT；TYPE=Bar（选 Col: 列）或 Scatter（选 Cols: 两列作 X/Y）。
- **Slopefield**：TYPE=Slopefield，输入 'Y' 的函数（如 'X+Y'），Indep='X'、Depnd='Y'；每段表示该点切向。

## 三维/曲面绘图要点

- **Fast3D**：输入 z=f(x,y)（如 'X^2+Y^2'）；默认窗口 X-Left:-1、X-Right:1、Y-Near:-1、Y-Far:1、Z-Low:-1、Z-High:1、Step Indep:10、Depnd:8（步数越大越慢但越细腻），绘制后可用方向键改变视角，`@EXIT` 完成。
- **Wireframe / Ps-Contour**：都输入 z=f(x,y)；前者多一组「眼睛坐标」XE/YE/ZE（观察点），改它们可换视角；后者得 z=常数的等值线投影，绘制较慢。
- **Y-Slice / Gridmap / Pr-Surface**：分别对应切片动画、复函数网格、参数曲面；参数曲面表达式为三元组列表，如 `{X*SIN(Y),X*COS(Y),X}`。Y-Slice 完成后自动动画，按一次 `enter` 停止。

## 函数表（TABLE）

`leftShift` `soft5`（TBLSET）设起始值与步长：输入 `start`、`step`，用 `@CHK` 切换是否用 Small Font，`@OK` 返回，生成 TPAR。`leftShift` `soft6`（TABLE）显示取值表（默认 Y1），用 `up`/`down` 方向键移动；可见 `@ZOOM`（含 In/Out/Decimal/Integer/Trig，分别按 0.5 倍缩放、放大、十进制 0.10、整数 1、π 相关步长）、`@BIG`（大/小字号）、`@DEFN`（显示自变量定义）。回主界面按确认返回键（backtick，通常 `enter`）。

## 交互绘图（@)EDIT）与缩放（@)ZOOM）

`@EDIT` 菜单用方向键移光标画点线圆：DOT+/DOT-（光标处像素置亮/熄灭，描点/擦除）、MARK（设参考点作线/框/圆锚点）、LINE（两点连线，再按一次结束）、TLINE（以参考点画开关线）、BOX（两点作对角线画矩形）、CIRCL（以 MARK 为圆心、光标点为圆周点画圆）、LABEL（坐标轴加标签）、MENU（隐藏软键标签）、DEL（删除两 MARK 间图形）、ERASE（清空窗口）、SUB（提取子集）、REPL（把栈顶图形对象放光标处）、PICT（当前图复制为图形对象压栈）、X,Y（当前光标用户坐标复制到栈）。

`@)ZOOM` 进缩放菜单（仅交互使用，不可编程）：`@ZFACT` 改 X/Y 缩放因子（H-Factor/V-Factor，可勾选 Recenter on cursor）、`@ZIN`/`@ZOUT` 按因子缩放、`@ZLAST` 回上一缩放窗口、`@BOXZ` 框选矩形放大、`@ZDFLT` 用默认范围（x：−6.5 到 6.5，y：−3.1 到 3.1）重绘、`@ZAUTO` 按当前 x 范围自动调 y 范围、`@HZIN`/`@HZOUT` 与 `@VZIN`/`@VZOUT` 沿横/纵方向缩放、`@CNTR` 以光标为中心缩放、`@ZDECI` 把 x 区间取整到十进制、`@ZINTG` 让像素单位变为自定义单位、`@ZSQR` 保持 1:1 比例缩放、`@ZTRIG` 把 x 范围设为约 −3π 到 +3π（适合三角函数）。

## 实操示例

### 实操示例（ALG 绘制正弦曲线 y=SIN(X)）

从 `RAD`、`ALG` 主屏开始。默认直角坐标和绘图窗口范围足够画出正弦图。

1. 同时按住 `leftShift` 和 `soft1` 打开 `PLOT - FUNCTION`。空白列表应提示 `No Equ., Press ADD`。
2. 根据软键标签按 `ADD`（默认 `soft2`），进入 Equation Writer。依次按 `sine`、`variable`，画面显示 `Y1(X)=SIN(X)`。
3. 按 `enter` 回到函数列表，核对 `Y1(X)=SIN(X)`。按 `DRAW`（默认 `soft6`），读取真实 LCD。
4. 成功画面包含坐标轴和上下交替的正弦曲线。底部出现 `ZOOM`、`TRACE`、`FCN`、`EDIT`、`CANCL`。
   绘图结果留在图形屏时，通过 LCD 验证即可，栈可能仍为空。

### RPN 图形追踪示例

以 RPN 绘制 y=ln(x) 并读取其根为例。先 `get_status` 确认未关机，再按一次 `on` 回主界面，确认绘图类型为 Function。逐步（`soft?` 表示先 `read_display_text` 找出当前屏幕上持有某标签的软键，再按对应 `soft1`–`soft6`）：

```
on                        # 复位回主界面
leftShift soft4           # 打开 PLOT SETUP (D / 2D3D); 读屏确认 TYPE=Function、Indep='X'，@CHOOS/@OK 取 Function
leftShift soft1           # 打开 PLOT-FUNCTION (A / Y=); @ADD 输入 LN(X)，确认返回(enter)后 @OK 回主界面
leftShift soft2           # 打开 PLOT WINDOW (B / WIN); 设 H-VIEW 为 -1..10，V-View 处 @AUTO
# 读屏定位 @ERASE @DRAW 绘制，再 @)FCN @ROOT 求根（根值 1 压栈）
enter                     # 回到主界面，读栈确认
```

验证：每步 `press_keys` 后都用 `read_display_text` 核对窗口标题与软键标签。最后用 `read_stack` 读 level 1，对 ln(x) 应返回 1（与「Root: 1」一致，印证 ln(1)=0）；若读回不是 1，说明光标未定位到根附近，改试 `@TRACE` 后用 `left`/`right` 移光标到根附近再 `@ROOT`。

## 注意事项 / 常见坑

- PLOT 系列入口都要 `leftShift`+软键，RPN 模式务必两键同按；`leftShift`+`soft3`（GRAPH）会立即绘制并叠加旧图。
- X 是绘图自变量：当前目录若已定义 X，务必先 `PURGE` 再绘图，否则变量冲突。
- `@AUTO` 只按「第一个」函数的范围生成垂直范围：多条函数同绘时可能只顾及第一条，需手动改 V-VIEW 才能同时看清全部曲线。
- 函数表 `@ZOOM` 的放大倍数会连乘：多次 In 会让步长变小（0.0125 等），要恢复用 Out/Un-zoom。`@)ZOOM` 里的命令仅交互可用、不可编程；别把它与别处的 ZFACTOR 混淆。
- 三维图（Fast3D/Wireframe/Pr-Surface）绘制后会生成 VPAR，且 Step Indep/Depnd 越大越慢。
- 通用硬约束：键名区分大小写，以 `get_capabilities().keys` 为准；每次 `press_keys` 后必须 `read_display_text` 核对；结果以计算器读回为准；出错用 `cancel`；开始新计算先按一次 `on`；关机态先按 `on` 开机。
