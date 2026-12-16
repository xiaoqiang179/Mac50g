---
name: hp50g-user-guide
description: "HP 50g 章节文档维护总索引。列出 RPN 规则、控制计算器工具与 27 章文档目录，供维护手册资料时参考。"
whenToUse: "维护 tools/ai-assistant/skills/ 章节 Markdown 或核对章节主题时"
---
# HP 50g 手册维护总索引

本篇是 Mac50g 的 HP 50g 章节 Markdown 维护索引。运行时助手通过 SQLite 检索
（`search_hp50g_manual` 或计算器操作前自动检索）获取章节摘要，不再整体加载这些 Markdown。
`build.mjs` 以 `hp50g-chNN-*.md` 为输入重建 `hp50g.sqlite`。

## 如何维护章节资料

1. 修改 `tools/ai-assistant/skills/hp50g-chNN-*.md` 章节正文；总索引不进入 SQLite。
2. 运行 `node tools/ai-assistant/knowledge-base/build.mjs`（需本机 Ollama 与 `qwen3-embedding:0.6b`）重建 `hp50g.sqlite`。
3. 新增或删除章节后，同步本页目录与 `tools/ai-assistant/README.md` 的说明。

## 控制计算器的工具

模型通过下面这些工具驱动真实 HP 50g ROM（大小写敏感的键名以 `get_capabilities().keys` 为准）：

- `get_capabilities`：查询机型、LCD 尺寸、键名与工具表；**先调用取权威键名**。
- `get_status`：ROM 是否载入、是否关机、程序计数器、周期数与栈深度。
- `press_keys`：注入按键序列（`keys` 数组、`intervalMs`、`holdMs`）。
- `hold_key`：按住/释放单个按键（`key` + `down`），用于组合键（按住 Shift/Alpha 再按目标键）。
- `read_display`：读取 LCD 帧缓冲（131×80，pixels/base64、文本位图、PNG）；文本模型不适用。
- `read_display_text`：确定性读屏文字，含 header、主显示区与底部软键 F1–F6（soft1–soft6）。
- `read_stack`：读取指定栈层 RPL 对象（`level`，1 为栈顶）。
- `cancel`：释放已按下但未释放的按键，取消进行中的按键序列。

## RPN 与按键约定

HP 50g 使用 RPN（逆波兰）输入：先输入操作数，再输入运算符。例如 `12 × 34` 的按键序列为
`one two enter three four multiply`。转换关系：负数用 `negate`、小数点用 `decimal`、开方用 `squareRoot`、
正弦用 `sine`、左/右 Shift 用 `leftShift`/`rightShift`。底部软键 F1–F6 对应 `soft1`–`soft6`；
`[空]` 保留原键位，不得把后续功能前移；`[未识别]` 不是空键，应读取屏幕确认。

**组合键（Shift/Alpha 按住再按）**：章节里 `leftShift+X` / `rightShift+X`（写作 `„X` / `…X`）表示
按住修饰键再按 `X`，用 `hold_key` 表达三段：`hold_key{修饰键,down:true}` → `press_keys{[X]}` →
`hold_key{修饰键,down:false}`。例如 `leftShift+down`（`„˜`）= `hold_key{leftShift,true}` →
`press_keys{[down]}` → `hold_key{leftShift,false}`。`leftShift`/`rightShift` 是瞬时修饰键
（按住有效）；`alpha` 是自锁键（`press_keys{[alpha]}` 按一次切换，一般不需 hold）。完成组合
后务必释放；出错或结束本轮用 `cancel` 一键释放所有仍按住的键。

**硬约束**

- 所有计算必须由真实 ROM 执行：先 `press_keys`，再 `read_display_text` 确认，不得心算后假装是计算器输出。
- 只报告计算器读回的值（`read_display_text` 或 `read_stack` 的结果）。
- 每步 `press_keys` 后都要 `read_display_text` 核对屏幕，再决定下一步；出错时用 `cancel` 释放按键。
- 异常恢复：开始新计算先按一次 `on` 取消残留输入/菜单回到主界面；读屏空白/黑屏/陌生界面时
  先按一次 `on` 再读屏确认，仍异常再按一次，不要反复猜测。

## 章节文档目录

每章一个 Markdown 文档，正文为该章节的操作要点、关键菜单/按键与实操路径：

| 章 | 主题 | 文档名 |
| --- | --- | --- |
| 1 | Getting started | `hp50g-ch01-getting-started` |
| 2 | Introducing the calculator | `hp50g-ch02-introducing-calculator` |
| 3 | Calculation with real numbers | `hp50g-ch03-real-numbers` |
| 4 | Calculations with complex numbers | `hp50g-ch04-complex-numbers` |
| 5 | Algebraic and arithmetic operations | `hp50g-ch05-algebraic-arithmetic` |
| 6 | Solution to single equations | `hp50g-ch06-single-equations` |
| 7 | Solving multiple equations | `hp50g-ch07-multiple-equations` |
| 8 | Operations with lists | `hp50g-ch08-lists` |
| 9 | Vectors | `hp50g-ch09-vectors` |
| 10 | Creating and manipulating matrices | `hp50g-ch10-matrices` |
| 11 | Matrix Operations and Linear Algebra | `hp50g-ch11-matrix-linear-algebra` |
| 12 | Graphics | `hp50g-ch12-graphics` |
| 13 | Calculus Applications | `hp50g-ch13-calculus` |
| 14 | Multi-variate Calculus Applications | `hp50g-ch14-multivariate-calculus` |
| 15 | Vector Analysis Applications | `hp50g-ch15-vector-analysis` |
| 16 | Differential Equations | `hp50g-ch16-differential-equations` |
| 17 | Probability Applications | `hp50g-ch17-probability` |
| 18 | Statistical Applications | `hp50g-ch18-statistics` |
| 19 | Numbers in Different Bases | `hp50g-ch19-number-bases` |
| 20 | Customizing menus and keyboard | `hp50g-ch20-customize-menus-keyboard` |
| 21 | Programming in User RPL language | `hp50g-ch21-user-rpl-programming` |
| 22 | Programs for graphics manipulation | `hp50g-ch22-graphics-programs` |
| 23 | Character strings | `hp50g-ch23-character-strings` |
| 24 | Calculator objects and flags | `hp50g-ch24-objects-flags` |
| 25 | Date and Time Functions | `hp50g-ch25-date-time` |
| 26 | Managing memory | `hp50g-ch26-memory-management` |
| 27 | The Equation Library | `hp50g-ch27-equation-library` |

## 主题索引

- 普通四则/函数：`hp50g-ch03-real-numbers`。
- 输入并操作表达式（方程书写器）：`hp50g-ch05-algebraic-arithmetic`。
- 解方程/方程组：`hp50g-ch06-single-equations` 或 `hp50g-ch07-multiple-equations`。
- 微积分/微分方程：`hp50g-ch13-calculus`、`hp50g-ch16-differential-equations`。
- 统计/概率：`hp50g-ch18-statistics`、`hp50g-ch17-probability`。
- 绘图：`hp50g-ch12-graphics`。
- 编程/字符串/内存：`hp50g-ch21-user-rpl-programming`、`hp50g-ch23-character-strings`、`hp50g-ch26-memory-management`。

助手检索到章节片段后，先理解该章节的输入与运算方式，再按硬约束逐步 `press_keys`、`read_display_text` 验证，最后给出计算器读回的中文结论与按键序列。
