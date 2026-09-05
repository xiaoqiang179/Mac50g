---
name: hp50g-ch25-date-time
description: "日期与时间函数：时间对象、日期计算、TICKS、设置内部时钟。"
whenToUse: "模型做日期时间计算或读取时间对象时"
---
# Date and Time Functions

本章介绍 HP 50g 处理「日期与时间」的函数与计算。机器内部维护一个系统时钟（可显示当前日期时间），并提供一批把日期、时间当作数值对象操纵的函数：读取或设置系统日期/时间，在两个日期之间做加减、求相隔天数，读取系统时钟的「滴答（TICKS）」计数，以及用 HH.MMSS 格式对时间做加减与进制互转。适用场景如：算某日期之后 N 天是哪一天、求两个日期相隔几天、把时间从十进制表达转成 HH.MMSS、对闹钟做增删改查等。

开始前先确认状态：`get_status` 若 `shutdown=true`（已关机）先按一次 `on` 开机；每次新计算前先按一次 `on` 回到主界面；每步 `press_keys` 后都 `read_display_text` 核对，结果以计算器读回（`read_display_text` / `read_stack`）为准，出错用 `cancel`；键名以 `get_capabilities().keys` 为准，大小写敏感。

## 进入 TIME 菜单

- 入口：按 `rightShift` 再按 `nine`（9 键的替代功能，手册中记作 ‚Ó），打开 TIME 菜单。受系统标志 117 影响，它可能呈 CHOOSE 框（编号列表）或 SOFT 软菜单（6 个软键标签）两种形态，其余功能相同，具体以读屏为准。
- TIME 菜单提供四组功能：`Browse alarms...`（选项 1，浏览闹钟）、`Set alarm..`（选项 2，设置闹钟）、`Set time, date...`（选项 3，设置时间与日期）、`Tools...`（选项 4，日期时间工具与计算）。用 `up`/`down` 高亮后按 `@OK`（`soft6`）进入对应项。

## 设置闹钟（Set alarm）

- TIME 菜单中选 `Set alarm..`（选项 2）打开闹钟设置输入表单。表单字段：`Message:`（一条标识该闹钟的字符串）、`Time:`（触发时间）、`Date:`（触发日期，若需重复则为首次触发日期）。
- 按 `@CHOOS`（`soft2`）可切换到「重复（repetition）」选项，按 `@OK`（`soft6`）确认后闹钟即被设置。

## 浏览闹钟（Browse alarms）

- TIME 菜单中选 `Browse alarms...`（选项 1）显示当前已有闹钟的列表，底部提供四个软键：`EDIT`（编辑选中的闹钟，弹出闹钟设置表单）、`NEW`（新建一个闹钟）、`PURG`（删除选择的闹钟）、`OK`（返回正常显示，即 `soft6`）。

## 设置时间与日期（Set time, date）

- TIME 菜单中选 `Set time, date...`（选项 3）打开设置当前时间与日期的输入表单。填入当前时、分、秒与日期，按 `@OK`（`soft6`）确认。详细说明见第 1 章「设置时间与日期」，通常需要在菜单里确认各字段默认值与输入格式（24 小时制等）。

## TIME Tools 子菜单（Tools）

TIME 菜单中选 `Tools...`（选项 4）进入 TIME Tools，提供以下时钟与日期时间函数（各函数以软键或 CHOOSE 项呈现，具体位置以读屏为准）：

- `DATE`：把当前日期压入栈。
- 带前导符号的 `DATE`（手册记作 `²DATE`）：把系统日期设为指定值。
- `TIME`：把当前时间按 24 小时制 `HH.MMSS` 格式压入栈。
- 带前导符号的 `TIME`（`²TIME`）：把系统时间设为指定值（24 小时制 `HH.MMSS`）。
- `TICKS`：把系统时间作为二进制整数给出，单位是时钟滴答，1 tick = 1/8192 秒。
- `ALRM..`：进入闹钟操作子菜单（见后文）。
- `DATE+`：给一个日期加或减若干天。
- `DDAYS(x,y)`：返回日期 x 与 y 相隔的天数。
- 带前导符号的 `HMS`（`²HMS`）：把时间从十进制转成 `HH.MMSS`。
- `HMS` 加前导符号（`HMS²`）：把时间从 `HH.MMSS` 转成十进制。
- `HMS+`：把两个 `HH.MMSS` 格式的时间相加。
- `HMS-`：把两个 `HH.MMSS` 格式的时间相减。
- `TSTR(time, date)`：把时间、日期转成字符串格式输出。
- `CLKADJ(x)`：给系统时间加上 x 个滴答（1 tick = 1/8192 秒）。

其中 `²DATE`、`²TIME`、`CLKADJ` 用于调整系统内部的时间与日期。上列函数的具体键名（尤其带前导符号的变体）与在 TIME Tools 里的软键位置，以 `get_capabilities().keys` 与读屏为准，不确定时先在菜单里确认。

## 日期计算（DATE+、DDAYS、TICKS）

- 用 `DATE+`、`DDAYS` 做日期计算：`DDAYS(x,y)` 输入两个日期（形如 `mm.ddyyyy`），返回相隔天数；`DATE+` 给一个日期加/减天数，得到一个新日期。
- `TICKS` 无需参数，直接读取系统时钟的二进制滴答计数，常用于测量耗时、做种子或计时，是一个自洽、结果随运行实时的可测量对象。

## 时间计算（HH.MMSS 格式）

- `HMS` 系函数操作 `HH.MMSS` 格式的时间值。该格式与「度分秒（DMS）」角度制同一套规则，因此这些函数不仅可用于时间计算，也可用于角度（度、分、秒）计算。
- `²HMS` 把十进制时间转成 `HH.MMSS`，`HMS²` 反向转换；`HMS+`/`HMS-` 对两个 `HH.MMSS` 做加减。做角度或时间的分秒进位时注意进位规则，结果务必读回核对。

## 闹钟函数（TIME/Tools…/ALRM）

TIME Tools 下的 `ALRM..` 子菜单提供下列闹钟函数，多用于编程场景（日常操作仍可用 TIME 菜单完成）：

- `ACK`：确认一条已到期的闹钟。
- `ACKALL`：确认所有已到期的闹钟。
- `STOALARM(x)`：把闹钟 x 存入系统闹钟列表。x 是一个列表，含日期引用（`mm.ddyyyy`）、24 小时制时间（`hh.mm`）、闹钟文本字符串、以及重复次数。示例：`{6.092003,18.25,"Test",0}`。
- `RCLALARM(x)`：从系统闹钟列表读出指定的闹钟 x。
- `DELALARM(x)`：从系统闹钟列表删除闹钟 x。
- `FINDALARM(x)`：返回指定时间之后第一个到期的闹钟。

除 `STOALARM` 外，其余函数的参数 x 都是一个正整数，表示要读出/删除/查找的第几号闹钟。

## 实操示例（RPN：DDAYS 求两日期相隔天数）

前置：确认 RPN；按一次 `on` 回到主界面；若 `shutdown=true` 先按一次 `on` 开机。

```
rightShift nine                       # 打开 TIME 菜单
# 进入 Tools...：SOFT 菜单按对应软键；CHOOSE 框用 up/down 高亮 Tools... 后按 @OK(soft6)
# 在 TIME Tools 里找到 DDAYS：用 up/down 或对应软键选中，按 Enter/软键载入该函数
six decimal zero nine two zero zero three enter   # 6.092003（2003-06-09）入栈
six decimal one six two zero zero three enter     # 6.162003（2003-06-16）入栈，推向层2
ddays                                             # 层2 与 层1 的日期相隔天数
```

验证（每步 `press_keys` 后都 `read_display_text` 核对）：

- 输入第一个日期并回车后，栈层 1 应显示 `6.092003`；输入第二个日期并回车后，层 1 为 `6.162003`、层 2 为 `6.092003`。
- 执行 `DDAYS` 后，`read_stack`(level=1) 应返回一个天数（此例两日相差 7 天左右，确切值以计算器读回为准）。
- 若想确认系统当前日期时间，可在 TIME/Tools 中用 `DATE` 或 `TIME` 压栈，再 `read_display_text` 核对栈上读回的值。所有读回都以计算器为准，不要心算代入。

## 注意事项 / 常见坑

- TIME 菜单各选项的编号（1 Browse，2 Set alarm，3 Set time/date，4 Tools）与本页软键位置随 CHOOSE/SOFT 两种形态变动，且 `Tools` 子菜单内函数与 `ALRM..` 子菜单的确切软键位置，以 `get_capabilities().keys` 与读屏为准，不确定时先在菜单里逐一确认，不要臆造菜单名或软键。
- `DATE` 与 `²DATE`、`TIME` 与 `²TIME` 是「读」与「设」两回事：无前导符号的读当前值压栈，带前导符号（`²`）的用于把系统时/日期设为指定值；`CLKADJ` 是在当前系统时间上加 x 个滴答。三者都改内部时钟，改前确认是否真要覆盖现有时间。
- `TICKS` 的单位是「滴答」，1 tick = 1/8192 秒，数值随运行实时变化；用它做计时或种子时要注意其是二进制整数且持续增长。
- `HH.MMSS` 是「时.分秒」的分段表达，不是普通的十进制小数；`HMS+`/`HMS-` 会按 60 进位，直接当普通小数加减会出错。该格式与度分秒 DMS 可互相套用。
- 日期形如 `mm.ddyyyy`（月.日年），注意月/日各有两位、年份四位，输入时用小数字键与 `decimal`（小数点）即可；日期与时间输入格式以计算器读回/表单提示为准。
- 键名大小写敏感；每步 `press_keys` 后都 `read_display_text` 核对；出错用 `cancel`；开始新计算先按一次 `on` 回主界面。
