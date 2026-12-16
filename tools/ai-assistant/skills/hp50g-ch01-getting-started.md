---
name: hp50g-ch01-getting-started
description: "开机、关机与主界面、屏幕布局、TOOL 菜单、软键与菜单页、设置时间日期（CHOOSE/对话框）、基本导航。"
whenToUse: "模型要开始操作计算器、开机/唤醒、确认回到主界面，或处理时间日期等基础设置时"
---
# Getting started

本章是「第一次开机上手」的基础：开关机、读懂屏幕布局、用底部软键与菜单页、理解 SOFT/CHOOSE 两种菜单形态、切换 RPN，并设置时间日期与几个常用模式（计算模式、数字格式、角度、坐标等）。学会这些后，代理能安全地开机、确认回到主界面、选好模式，再进入后续章节做具体计算。

## 开关机与主界面

- 开机：按 `on`（键盘左下角键）。关机：先按 `rightShift`，再按 `on`（`on` 键右上角印有 OFF）。
- 对比度：按住 `on`，再按 `add`（+）变深、按 `subtract`（-）变浅，松开 `on` 生效。
- 主界面顶部两行状态行：第一行是当前设置（如 `R D XYZ HEX R='X'`，符号含义见后文/第 2 章），第二行是当前目录，默认 `{HOME}`。
- 底部一排 6 个标签对应软键 F1–F6，即 `soft1`–`soft6`；标签随当前菜单变化，但第 1 到第 6 个标签永远对应 `soft1`–`soft6`。
- 开始新计算前先按一次 `on` 回到主界面；若 `get_status().shutdown=true`（已关机），先按 `on` 开机并 `read_display_text` 确认主界面，再继续。

## 菜单、软键与菜单页

一个菜单（SOFT 菜单）把屏幕下部的 6 个标签绑到 `soft1`–`soft6`，按对应软键触发标签所示功能。菜单项多于 6 时每 6 项一组，称为「菜单页」：

- 首页显示第 1–6 项；按 `next`（L，NeXT menu）翻到下一页；再按 `next` 回到首页（或回到前页）。
- TOOL 菜单是开机默认菜单，第 1 页含 EDIT、VIEW、RCL（ReCaLl）、STO、PURGE、CLEAR，第 2 页含 CASCMD（CAS 命令）与 HELP。翻页用 `next`；也可按打开 TOOL 菜单的那个键（通常带菜单/工具箱图标，具体位置需读屏或按键表确认）直接恢复。
- 导航键：`up`/`down` 在 CHOOSE 框里移动高亮或在表单里换段，`left`/`right` 在表单里移动光标/选区。

## SOFT 菜单 vs CHOOSE 框

- SOFT 菜单：功能直接绑在软键上，按 `soft1`–`soft6` 触发。
- CHOOSE 框：列出带编号的功能，用 `up`/`down` 高亮，或直接按对应数字键，再按 `@OK`（软键 F，即 `soft6`）执行。例如框内列出 1.～6. 六项，想用第 6 项就按 `6` 再 `soft6`。
- 系统标志 117 控制默认用 SOFT 菜单还是 CHOOSE 框（默认 CHOOSE 框）。切换：`mode`（H，打开 CALCULATOR MODES）→ 软键区进入 `@FLAGS` → `up`/`down` 移到第 117 行 → 按 `@CHK`（软键 C，即 `soft3`）切换 → 按 `@OK`（`soft6`）返回，再按 `soft6` 一次回主界面。
- 同一替代功能在不同设置下形态不同：如激活 TOOL 菜单后按 `rightShift` 再按 `three`（即 manual 的 ‚ã，3 键的替代功能），在 CHOOSE 框设置下弹出一个编号列表，在 SOFT 菜单设置下则显示六项软键标签；这是同一组功能，不是两个功能，具体以读回为准。

## 设置时间与日期

- 入口：按 `rightShift` 再按 `nine`（TIME choose box，9 键的替代功能）。
- 在 TIME 框里用 `down` 高亮「Set time, date...」，按 `@OK`（`soft6`）打开 SET TIME AND DATE 输入表单。
- 逐一填时、分、秒：用 `zero`–`nine` 输入数字，按 `@OK`（`soft6`）确认并跳到下一字段。
- 时间格式：按时间格式字段的切换键或 `@CHOOS`（软键 B，即 `soft2`）在 AM / PM / 24-hr 间选择，`up`/`down` 高亮后 `@OK`（`soft6`）确认。
- 日期格式：`down` 高亮度日期格式字段，按 `@CHOOS`（`soft2`）列出 M/D/Y 等选项，`up`/`down` 选择后 `@OK`（`soft6`）确认。
- 注意：开机后时间日期是否已设置、各字段默认值以计算器读回为准。看到低电量图标应尽快换主电池（4 节 AAA/LR03），并避免同时取出备用电池（CR2032），以防数据丢失。

## 选择常用模式（CALCULATOR MODES）

按 `mode`（H）打开 CALCULATOR MODES 表单，改完按 `@OK`（`soft6`）退回主界面：

- **计算模式**：Operating Mode 字段默认高亮，用 `@CHOOS`（`soft2`）→ `up`/`down` 在 Algebraic（ALG，默认）与 RPN 之间选 → `@OK`（`soft6`）。RPN 用栈：先输入操作数，再输入运算符。
- **数字格式**：`down` 一次到 Number format，`@CHOOS`（`soft2`）选 Std（默认，12 位有效数字）/ Fix（定点）/ Sci（科学）/ Eng（工程）。Fix/Sci/Eng 后面的数字是小数位数或有效数字，用 `right` 高亮后 `@CHOOS`（`soft2`）改；Fix 是四舍五入而不是截断。
- **小数逗号**：`down` 一次、`right` 高亮 `__FM` 项，用 `@CHK`（`soft3`）在小数点/逗号间切换。
- **角度制**：`down` 两次到 Angle Measure，在 Degrees / Radians（默认）/ Grades 间选。
- **坐标系**：`down` 三次到 Coordinate System，在 Cartesian/Rectangular、Cylindrical/Polar、Spherical 间选。
- **蜂鸣/按键声/Last Stack**：`down` 到相关项，用 `@CHK`（`soft3`）勾选/取消：`_Beep`（报错提示音）、`_Key Click`（逐键点击声）、`_Last Stack`（保留上一栈内容供 UNDO/ANS）。

## 实操示例（把计算器设置为 ALG / RPN 模式）

要把计算器从 RPN 切换为 ALG（或反向切换到 RPN）：

1. 在主界面按 `mode` 打开 `CALCULATOR MODES` 表单。
2. `Operating Mode` 字段默认高亮，当前值显示 `Algebraic`（ALG）或 `RPN`。
3. 按 `soft2`（@CHOOS）打开候选项，用 `up`/`down` 选中 `Algebraic` 或 `RPN`，按 `soft6`（@OK）确认。
4. 再按 `soft6`（@OK）退出表单回到主界面。
5. 核对：ALG 模式顶栏右侧显示 `ALG` 并出现输入行；RPN 模式显示栈层 1:–7: 与底栏 EDIT/VIEW/STACK/RCL/PURGE/CLEAR。结果以 `read_display_text`/`read_stack` 读回为准。

## 显示样式与 CAS 设置

- 显示样式：在 CALCULATOR MODES 表单里按 `@DISP` 进入 DISPLAY MODES，用箭头导航、`@CHK`（`soft3`）勾选/取消、`@CHOOS`（`soft2`）选字体，`@OK`（`soft6`）两次返回。可调字体（系统 8/7/6 或 Browse）与 Stack/EQW/行编辑器的 `_Small`、`_Full page`、`_Indent`、`_Textbook` 等选项，以及页眉行数（Header，默认 2）与时钟（`_Clock`/`_Analog`）。
- CAS（Computer Algebraic System）是符号运算内核，其设置（默认自变量、数值/符号、近似/精确、逐步、严格等）不在计算模式表单内，具体见附录；默认自变量等做符号运算前需确认。

## 可实操示例：RPN 计算 123 ÷ 32

前置：确认已在 RPN 模式（默认是 ALG）。若不在：按 `mode`，Operating Mode 字段高亮时按 `@CHOOS`（`soft2`），`down` 选 RPN，`@OK`（`soft6`）确认，再 `@OK`（`soft6`）退回主界面。

按键序列：`one` `two` `three` `enter` `three` `two` `divide`

- 先输入 123（进入栈层 1），`enter` 把它固定在层 1；再输入 32（把 123 推向层 2）；按 `divide` 用层 2 除以层 1，结果写回层 1。

验证：

- `read_display_text`：主显示区应能看到栈，层 1 显示 `3.84375`（Std 格式）。
- `read_stack`（level=1）：应返回数值 `3.84375`。
- 若读到的是「代数」表达式而非栈层，说明还在 ALG 模式，需先切到 RPN 再重试。对照：在 ALG 模式直接算同一表达式用 `one` `two` `three` `divide` `three` `two` `enter`，结果同为 3.84375。

## 注意事项 / 常见坑

- 键名区分大小写，权威列表为 `get_capabilities().keys`（例 `multiply`、`squareRoot`、`rightShift`、`next`、`mode`、`on`），先查询再按键；软键位置（如 `@CHOOS` 是 `soft2`、`@OK` 是 `soft6`、`@CHK` 是 `soft3`）以读屏实际标签为准。
- 每段连续按键后必须 `read_display_text` 核对，再决定下一步；读回空白/黑屏/陌生界面时先按一次 `on` 再读屏，仍异常再按一次，不要反复猜测。
- 出错或按键被卡住用 `cancel` 释放未松开的键；开始新计算先按一次 `on` 回主界面。
- 关机态先按 `on` 开机并确认主界面，不要假设已在正确状态。
- 默认是 ALG 模式；大量 RPN 技巧前先确认模式，否则 `one` `two` `three` `enter`… 会被当成表达式输入而非栈操作。
- Fix 数位只是显示上的四舍五入，不是截断，内存仍保留 12 位精度；Sci/Eng 后面的数字表示小数位/有效数字，改法同 Fix。
- CHOOSE 框与 SOFT 菜单靠系统标志 117 切换（默认 CHOOSE）；同一个 `rightShift`+`nine` 或 `rightShift`+`three` 在不同设置下呈「框」或「软键」两种形态，是同一入口，别当成不同功能。
