---
name: hp50g-ch20-customize-menus-keyboard
description: "自定义软键菜单与键盘功能、用户菜单与重映射按键。"
whenToUse: "模型需要自定义菜单或按键、面向用户 RPL 交互时"
---
# Customizing menus and keyboard

本章讲**自定义菜单**与**自定义键盘**两件事。前者把你常用的一组功能整理成一个由你创造的软菜单；后者把某个按键重新分配给某个对象、程序或命令，做成用户自定义键。二者都是为了让你在面向用户的 RPL 交互里更顺手：把不常用、或键盘上没有直达入口的功能，挪到软键或指定按键上。

自定义菜单的规格存放在**保留变量 `CST`**，所以「造菜单」的核心就是组装 `CST`：把要显示的功能与每个软键要执行的动作一起写进这个变量。做本章练习前，先把**系统旗标 117 设为 SOFT 菜单**（设置方法见第 2 章），否则自定义菜单可能不会以软菜单形式显示。

## 自定义菜单：MENU / TMENU / CST

- `CST`：保留变量，存放当前自定义菜单的规格（每个软键的标签 + 该软键的动作）。你说不定能在每个子目录里放一份不同的 `CST`。
- `MENU`：按给定参数激活菜单。给的是**菜单号**就激活该菜单；给的是**菜单规格列表**就据此生成自定义菜单，并把规格写入 `CST`（成为持久菜单，可用 `leftShift`+那个键重新激活）。
- `TMENU`：与 `MENU` 类似，但只创建一个**临时**菜单，**不写** `CST`。临时菜单一旦被另一份菜单顶替，它的规格就丢失。
- `RCLMENU`：返回当前激活菜单的**菜单号**。

这些命令放在 **PRG 菜单 → MODES → MENU 子菜单** 里（进入 PRG 菜单的方式，确切键位以屏幕为准，通常经 shift 组合进入；进入后选 MODES，再选 MENU）。

## 菜单号（RCLMENU / MENU）

每个预定义菜单都带一个编号。例如激活 MTH 菜单后，进函数目录找 `RCLMENU` 执行，可读回 `3.01`；于是可以用 `MENU(3.01)`（ALG）或 `3.01 MENU`（RPN）重新激活它。绝大多数菜单能靠键盘直达，但**有些菜单键盘上没有入口**，只能用 `MENU` 函数。比如 STATS 软菜单只能用 `MENU` 调出，编号 `96.01`。注意 `96.01` 里 `96` 是菜单号、`01` 是它的第 1 个子菜单。

## 用户自定义键的编号（XY.Z）

每个按键由**行号 X、列号 Y** 两个数字标识，再加表示 shift 状态的 **Z**。如 VAR 键在第 3 行第 1 列，记为 `31`；带 shift 状态写为 `XY.Z`。文本给出的 Z 含义：`.0`/`.1` 为不按 shift，`.2` 为配左 Shift `„`，`.3` 为配右 Shift `‚`，`.4` 为配 `~`（ALPHA），`.5` 为配 `~‚` 等。例：VAR 主功能是 `31.0`，UPDIR 是 `31.2`，COPY 是 `31.3`，大写 J 是 `31.4`，小写 j 是 `31.5`（`31.6` 未定义）。GRAPH 键（C 键）主功能即 `13.0`。

## 自定义键盘：PRG → MODES → KEYS

命令放在 **PRG 菜单 → MODES → KEYS 子菜单** 里，用于定义用户自定义键。打开方式同上，只是最后选 KEYS。

- `ASN(object, XY.Z)`：把对象/程序/命令分配给键 `XY.Z`。例如把 `<< MENU(81.01) >>` 程序（PLOT 菜单，该菜单键盘无直达、编号 `81.01`）分给 GRAPH 键：ALG 用 `ASN(<<MENU(81.01)>>,13.0)`，RPN 用 `<< 81.01 MENU >> enter 13.0 enter ASN`。
- `STOKEYS(list)`：用「对象/命令与键号交替」的列表一次定义多个键。如 RPN：`{SIN 11.0 COS 12.0 TAN 13.0 SINH 14.0 COSH 15.0 TANH 16.0} enter STOKEYS enter`（三组三角、三组双曲分给 A–F）。
- `RCLKEYS`：读回当前用户自定义键表；尚未定义任何键时返回 `{S}`。
- `DELKEYS(n)`：取消键分配；`0` 取消全部，给 `XY.Z` 只取消单个键（如 `13.0 enter DELKEYS`）。

## 操作用户自定义键 / USER 键

- **进入 USER 键**：USER 是 `~`（ALPHA）键的左 Shift 功能，记作 `„Ì`。先按 `leftShift`+`alpha`（USER），再按目标键即可调用其自定义动作；此时屏幕第二行显示 `1USR`，只对紧随其后的那个键生效。
- **锁住 USER 模式**：连续按两次 USER（`„Ì„Ì`，即 USER USER），屏幕第二行显示 `USR`，可连续按多个自定义键；再按一次 USER 解锁。

## 用 `read_display_text` / `read_stack` 验证

自定义菜单或按键的效果要以**计算器读回**为准。进入某个应用/菜单后先 `read_display_text()` 核对软键或表单标签；凡是被塞进栈的对象（如自定义键执行结果、`RCLKEYS` 表、`RCLMENU` 的菜单号）用 `read_stack(level=1)`（或相应层）读回。

## 实操示例（RPN）：建一个自定义软菜单并调用 EXP

1. `on`（若 `get_status().shutdown=true` 先按 `on` 开机；确认处于 RPN 模式）。
2. 输入规格列表 `{ EXP LN GAMMA ! }`（字母需用 `alpha` 组合键；`{`/`}` 与空格的键位以屏幕/`get_capabilities().keys` 为准），按 `enter` 结束列表。
3. 输入命令 `TMENU`（函数目录或 `alpha` 打字），按 `enter`，即得软键标签 EXP·LN·GAMMA·!。
4. `read_display_text()` 核对四个软键标签是否为 EXP/LN/GAMMA/!。
5. 压入 `2`，按第 1 个软键（`soft1`，即 EXP），`read_display_text()` 复核，再 `read_stack(level=1)` 读回 `e^2` 的数值。

```text
press_keys(["on"])                        # 开机/回主界面
press_keys(["alpha", ...])                # 键入列表 {EXP LN GAMMA !} 与命令 TMENU
press_keys(["enter"])                     # 执行, 生成临时菜单
read_display_text()                       # 核对软键标签 EXP LN GAMMA !
press_keys(["two", "soft1"])              # 压 2, 按 EXP 软键
read_display_text()                       # 复核
read_stack(level=1)                       # 读回 e^2 的数值
```

## 注意事项 / 常见坑

- 键名**区分大小写**，以 `get_capabilities().keys` 为准；每次 `press_keys` 后都要 `read_display_text()` 核对屏幕再走下一步；出错按 `cancel` 释放按键。开始新计算先按一次 `on` 回主界面。
- 做本章练习前，先把**系统旗标 117 设为 SOFT 菜单**（见第 2 章），否则可能看不到自定义菜单的软键效果。
- ALG 与 RPN 对菜单规格列表的写法不同：RPN 里命令名既是标签又是动作（如 `EXP`）；ALG 里动作得是带括号的字符串（如 `"EXP("`），否则命令不执行。ALG 形式通常为 `{"label","function(","ls(","rs("}`，RPN 形式为 `{"label",function,ls,rs}`，其中 `ls`/`rs` 分别是该软键的左/右 Shift 动作。不确认时按本格式并进菜单核对。
- `MENU` 会写 `CST`，`TMENU` 不写；要一份可反复调用的持久菜单用 `MENU`，只要临时用用就用 `TMENU`，免得污染 `CST`。
- 每个子目录可以放不同的 `CST`；用另一份格式正确的列表去 `MENU`，就能随时换掉当前 `CST` 再生成新菜单。
- 用户自定义键要先用 USER 键（`leftShift`+`alpha`）再按目标键才生效；不想每次带 shift 就锁 USER 模式（连按两次 USER）。取消键用 `DELKEYS`，改完用 `RCLKEYS` 核对。
- 文本提到的菜单/键位（如 PRG、MTH、STATS 菜单、PLOT `81.01`）有的只能靠 `MENU` 激活，**并非都有键盘直达组合**；不确定入口时进菜单确认，别假定存在快捷键。
