---
name: hp50g-ch21-user-rpl-programming
description: "User RPL 编程：程序对象、变量与局部变量、条件/循环、栈操作、库与子程序。"
whenToUse: "模型要编写或运行 User RPL 程序、做分支循环或栈操作时"
---

# Programming in User RPL language

## 本章能力与适用场景

User RPL 是给 HP 50g 编程最常用的语言。把指令按顺序夹在一对程序容器 `« »` 中，就成一个程序对象；在行编辑器里把它拼起来，按 `enter` 收进栈，再用 STO 存到变量即得可复用程序。本章覆盖：如何打开/闭合程序容器、把指令组进程序并存取；全局变量与局部变量的区别与作用域；程序内让列表逐元素相加必须用 `ADD` 而不能用加号 `+`；PRG（programming）菜单及其子菜单（栈操作、内存/目录、分支、循环、测试、类型转换、列表、模式、输入/输出、错误处理、调试）；顺序程序（由 DEFINE 定义的函数式、以及模拟一串栈操作的式）；带输入字符串/输入表单/选择框的程序；给结果打标签、用消息框输出；关系与逻辑运算符；IF/CASE 分支与 START/FOR/DO/WHILE 循环；错误捕获；以及在 ALG 模式下用 `RPL>` 写程序。

建议先设系统 flag 117 为 SOFT 菜单（见第 2 章），便于在行编辑器里把编程命令作为软键标签直接输入。本章示例大多在 RPN 模式下给出并调试，程序本身在 RPN 与 ALG 下都能运行。

开始前先 `get_status`：`shutdown=true` 表示已关机，先按一次 `on` 开机；每次新计算前先按一次 `on` 回到主界面；每步 `press_keys` 后都 `read_display_text` 核对，结果以计算器读回（`read_display_text` / `read_stack`）为准，出错用 `cancel` 释放按键。

## 程序对象与存取

- **打开程序容器**：用右移组合（手册记作 `‚å`），一次给出成对的 `« »`；光标停在 `«` 后供输入。输入指令到容器中，结束时按 `enter` 收进栈层 1，即得程序对象。
- **存程序**：`[']` 变量名 `K`（STO）。例存为 `g`：`['] ~ g K`。按 `J` 恢复变量菜单，对应变量名出现在底部软键。
- **读回程序**：`‚` + 变量名（RCL）。例 `‚`+`g` 显示 `« … »`。修改程序：把程序名放进栈（`³` 变量名 `enter`），再用 `„˜` 进入行编辑器，方向键 `š™—˜` 移动，`ƒ`（backspace）删字符，改完按 `enter` 存回变量。
- 程序容器成对出现：子程序如需自定义 `« »` 个数，插入时先 `‚å` 生成一对，再用 `ƒ` 删掉多余的一边。

## 全局变量与局部变量

- **全局变量**：用 `'x' STO` 存入，程序执行期间它出现在变量菜单（和其它已存变量一样）；程序结尾用 `'x' PURGE` 清掉，避免留在菜单里。后果：若此前变量菜单里已有同名 `x`，其值会被程序使用后再被删除。全局变量在定义目录及其子目录可见，除非子目录里重新定义了同名变量。
- **局部变量**：用 `→ x`（右移组合，手册记作 `‚é`）把栈层 1 赋给只在程序/子程序内有效的局部变量 `x`；它不占变量菜单位置。例 `« → x « x SINH 1 x SQ ADD / » »`。`→` 后第一个名字绑栈层 1、第二个绑层 2，以此类推。
- **作用域**：全局变量作用到定义目录及其全部子目录（HOME 定义的全局变量全树可见），被内层同名定义覆盖；运行程序时用「调用目录中最靠近当前层的那份定义」。局部变量只在其所在子程序内有效，是 FOR 等循环索引的典型做法。

## 列表逐元素相加：ADD

加号 `+` 对列表是拼接，不是逐元素相加；要做逐元素加法，用 `ADD`（MTH/LIST 子菜单或函数目录 `Catalog`）。例 `« 'x' STO x SINH 1 x SQ ADD / 'x' PURGE »`：把 x 存入全局变量后，`SINH(x)`、`1`、`x²` 与 `ADD` 组合求 `SINH(x)/(1+x²)`，结尾 `PURGE` 清掉 x。

## PRG 菜单（„°）

`„°`（左移组合）进入 PRG 菜单。按 `L` 翻到下一组子菜单；子菜单再按对应软键进入，向上用 `L` 直到回到上层子菜单或 PRG。主要子菜单：

- `STACK`：栈操作 `DUP`、`SWAP`、`DROP`、`OVER`、`ROT`、`UNROT`、`ROLL`、`ROLLD`、`PICK`、`DEPTH`、`DROPN` 等。程序里做栈层交换用 `SWAP`（对应交互计算里的右移 `™`）。
- `MEM`/`DIR`：`PURGE`、`RCL`、`STO`、`PATH`、`CRDIR`、`PGDIR`、`VARS`、`ORDER`。建目录用 `CRDIR`。
- `BRCH`：分支与循环。子菜单 `IF`、`CASE`、`START`、`FOR`、`DO`、`WHILE`。
- `TEST`：关系（`==`、`≠`、`<`、`>`、`≥`、`≤`）与逻辑（`AND`、`OR`、`XOR`、`NOT`、`SAME`）与 flag 检测（`SF`、`CF`、`FS?`、`FC?`、`FS?C`、`FC?C`）。
- `TYPE`：`OBJ→`、`→ARRY`、`→LIST`、`→STR`、`→TAG`、`NUM`、`CHR`、`TYPE`、`DTAG`。
- `LIST`：子菜单 `ELEM`（`GET`、`PUT`、`GETI`、`PUTI`、`SIZE`、`HEAD`、`TAIL`、`POS`）与 `PROC`（`REVLIST`、`SORT`、`SEQ`）；含 `DOLIST`、`STREAM` 等。
- `MODES`：`FMT`（STD/FIX/SCI/ENG）、`ANGLE`（DEG/RAD/GRAD）、`FLAG`、`KEYS`、`MENU`、`MISC`（BEEP、CLK 等）。
- `IN`/`OUT`：`INFORM`、`INPUT`、`CHOOSE`、`KEY`、`WAIT`（在 `IN`）；`PVIEW`、`TEXT`、`CLLCD`、`DISP`、`MSGBOX`（在 `OUT`）。
- `TIME`（含 `ALRM`）、`ERROR`（含 `IFERR`）、`RUN`（`DBUG`、`SST`、`SST↓`、`NEXT`、`HALT`、`KILL`）。

常用命令键序（`„°` 进入后按对应软键，`L` 表示翻页）：

```
„° STACK：DUP / SWAP / DROP
„° MEM DIR：/ PURGE / ORDER
„° BRCH IF：/ IF / THEN / ELSE / END
„° BRCH FOR：/ FOR / NEXT / STEP
„° BRCH DO：/ DO / UNTIL / END
„° BRCH WHILE：/ WHILE / REPEAT / END
„° TEST：/ ==（或键盘 ‚Å）、L AND / OR / XOR / NOT / SAME
„° TYPE：OBJ→ / →STR / →TAG、L NUM / CHR / TYPE / DTAG
„° LIST ELEM：GET / PUT / SIZE / HEAD / TAIL
```

在 BRCH 菜单内，`„`+某子菜单键直接生成对应结构骨架（光标处填入条件/语句），`‚`+某子菜单键生成带步长或 ELSE 的变体。例 `„`+IF 给 `IF ‥ THEN END`，`‚`+IF 给 `IF ‥ THEN ELSE END`。部分命令也在键盘/其它入口：关系运算符在键盘上，MODES 里多数可用 `H` 的输入函数访问，`STO`/`RCL` 用 `K` 与 `„©`，`RCL`/`PURGE` 也在 `I`（TOOL）菜单。

## 关系与逻辑运算符

把两个对象用关系运算符连起来构成逻辑表达式，`enter`（EVAL）求值：真得 `1.`、假得 `0.`，无法唯一求值时原样返回。例 `'2<10'` 求值得 `1.`；`'2>10'` 得 `0.`；未赋值变量参与的 `'2==m'` 得 `'2==m'`。逻辑运算符 `AND`/`OR`/`XOR`/`NOT`/`SAME`（`„°` TEST，`L` 翻页）对真假值做真值表运算；`SAME` 判两个对象是否**严格同一**（`'SQ(2)'` 与 `4` 虽都等于 4 却 `SAME` 得 `0.`）。注意 `==` 要连续按两次右移 `‚Å` 得到。

## 分支：IF 与 CASE

- **IF…THEN…END**：`IF 条件 THEN 语句 END`。条件真执行语句，假则跳过。手动输三个词用 `„°` BRCH IF；一键生成骨架用 `„`+IF。
- **IF…THEN…ELSE…END**：条件真走 THEN，假走 ELSE。例 `« → x « IF 'x<3' THEN 'x^2' ELSE '1-x' END EVAL » »`，`1.2` 求值得 4 的 `x²` 分支结果 1.44、`3.5` 走 `1-x` 得 -2.5。多分支就用嵌套 IF，或改用 CASE。
- **CASE**：`CASE 条件1 THEN 语句1 END 条件2 THEN 语句2 END … 默认语句 END`。顺序测条件直到为真，执行对应语句后跳到 END 之后；都不真则执行可选默认语句。`„°` BRCH CASE 手动选 CASE/THEN/END；`„`+CASE 给骨架 `CASE ‥ THEN END END`，`‚`+CASE 补一行 `THEN ‥ END`。多分支时 CASE 比嵌套 IF 好写。

## 循环：START / FOR / DO / WHILE

- **START…NEXT**：索引从 start 到 end、步长为 1；需保证 `start<end` 避免死循环，且**索引值程序里拿不到**（用自己维护的计数器）。START…STEP 允许自定义步长 `… START 语句 增量 STEP`。
- **FOR…NEXT / FOR…STEP**：给索引命名（如 `k`），可自动读索引并自增，无需自己维护计数器。`… start end FOR k 语句 NEXT`；STEP 版本形如 `… FOR k 语句 增量 STEP`，增量可正可负（`增量>0` 时索引 ≤ end 才继续，`增量<0` 时 ≥ end 才继续）。
- **DO…UNTIL…END**：先执行语句直到条件为**假**退出；条件必须在语句里修改循环索引。适合至少执行一次的场合。例 `« 0 DO DUP 1 DISP 1 + UNTIL KEY END DROP »`（按键打断计数器）。
- **WHILE…REPEAT…END**：先测条件，真则执行语句再回到条件；首测为假则一次都不执行。语句里要修改索引。
- 求和示例 `S = Σ k² (k=0..n)`：FOR 版 `« 0 → n S « 0 n FOR k k SQ S + 'S' STO NEXT S "S" →TAG » »`（n=3 得 `S:14`）；亦可 DO/WHILE 版（S3、S4）或 START 版（S1，需手动维护 k）。生成列表的示例见 GLIST/GLIS2/GLIS3/GLIS4。

## 输入输出：标签 / 消息框 / 输入表单

- **给结果打标签**：把数放栈层 2、标签字符串放层 1，`→TAG`（`„°` TYPE）。例要 `B:5.`：`5 enter "B" →TAG`。拆开用 `OBJ→`（层 2=数值、层 1=标签），只取数值用 `ƒ` 删标签，`DTAG` 直接取对象。
- **输入字符串 + INPUT**：`« "Enter a: " {":a: {2 0} V} INPUT OBJ→ »` 提示用户输入并放进层 1。字符串里 `:` 是标签、`‥`（回车）产生换行。用输入字符串拿到的是**已带标签**的值。
- **给函数加输入提示**：`« "Enter a: " {":a: {2 0} V} INPUT OBJ→ → a « '2*a^2+3' →NUM » »`。若用 `EVAL` 而非 `→NUM`，`2a²+3` 这类表达式可能不给数值，需要在代数式后补一个 `→NUM`（或 `EVAL`）求数值。
- **INFORM 输入表单**：5 个参数：标题、字段定义列表、字段格式（列数/制表位）、重置值列表、初始值列表。返回 `0` 表示取消，否则层 2 是输入值列表、层 1 是 `1`。可用 `IF THEN … ELSE … MSGBOX END` 判断是否取消。
- **CHOOSE 选择框**：3 个参数：提示、选项列表（`{显示对象 返回对象}` 或单个对象）、默认选择位置（0 表示无默认）。取消返回 `0`，选中则层 2 是所选项、层 1 是 `1`。
- **MSGBOX 消息框**：把要显示的字符串放栈层 1，`MSGBOX`（`„°L` OUT）弹出消息框，`@OK` 关闭。要输出数值可先 `→TAG` 再 `→STR`（`„°` TYPE）转成字符串。

## 错误与调试

`„°LL` ERROR 提供 `DOERR`（引发用户错误）、`ERRN`（最近错误号）、`ERRM`（错误消息字符串）、`ERR0`（清除错误号）、`LASTARG`（最近命令实参）；`IFERR…THEN…END` 捕获执行错误：trap 子句出错则执行 error 子句，否则执行 normal 子句。例 `« → A b « IFERR A b / THEN LSQ END » »` 对不可除的矩阵改用 LSQ 求解。

`„°LL` RUN 提供 `DBUG`（进入调试器）、`SST`（单步，跳过子程序）、`SST↓`（单步并进入子程序）、`HALT`、`KILL`。用 `³` 变量名 `enter` 把程序名放层 1，再 `DBUG` 启动；每按一次 `SST↓` 左上角显示当前执行步骤；想查看子程序里局部变量的值时，执行到子程序内再用 `~` 变量名 `enter`。调试结束按 `KILL`，收到 `Interrupted` 提示后按 `$` 恢复正常显示。

## ALG 模式写程序

ALG 模式下用函数 `RPL>`（命令目录 `‚N` 中选）包住程序，再把它存进变量；程序在 ALG 下用 `enter` 求值。直接敲某些 RPL 结构到屏幕上可能报错，包在 `RPL>` 里通常可行。

## 实操示例

用 RPN 构建速度头程序 `hv`：`« * SQ * 2 * SWAP SQ SWAP / »`，模拟 `hv = Q²/(2g(by)²)`（输入顺序须为 Q、g、b、y，y 在栈顶）。先按一次 `on` 回主界面，再逐步：

1. 打开程序容器（手册记作 `‚å`，一次给出成对的 `« »`），然后输入并合上：
   ```
   multiply     # y*b
   [平方]        # (b*y)² = SQ   （手册 „º）
   multiply     # *g
   two multiply # *2
   [SWAP]       # 程序内要取 „° STACK 子菜单的 SWAP，不是右移 ™
   [平方]        # Q² （„º）
   [SWAP]       # „° STACK 选 SWAP
   divide       # /
   [enter]      # 收程序 « * SQ * 2 * SWAP SQ SWAP / » 进层 1
   ```
2. 存为变量 `hv`：`['] ~ h ~ v K`（STO）。
3. 代入 Q=23、g=32.2、b=3、y=2（逆序入栈）并运行：`two three enter three two decimal two enter three enter two enter [soft]hv`。
4. `read_display_text` 核对：程序收栈时读到 `« * SQ * 2 * SWAP SQ SWAP / »`；存为 `hv` 后变量菜单出现 `hv`。`read_stack` level 1 读回应为 `0.228174…`。换一组（Q=0.5、g=9.806、b=1.5、y=0.5）应为 `2.26618623518×10⁻²`。

建程序时程序容器键、`„º`（SQ）与 `SWAP`、`„°`（PRG）等确切键名先由 `get_capabilities().keys` 确认再执行；不要心算冒充结果，读回确认再继续。

## 注意事项 / 常见坑

- 加号 `+` 对列表是**拼接**；列表逐元素相加用 `ADD`，否则结果不对。
- `'x' STO` 用完必须 `PURGE`，否则 x 留在变量菜单，还可能覆盖同名变量；用局部变量 `→ x` 则可免此坑。
- `SWAP` 在程序里要从 `„°` STACK 子菜单取；不要用交互计算的右移 `™`，二者在程序内不等价。
- START 与 FOR 都要求 `start < end`，否则死循环；START 的索引程序里读不到，需自维护计数器，FOR 的索引可直接用。
- DO…UNTIL 至少执行一次、条件为假退出；WHILE…REPEAT 首测为假一次都不执行。二者都要在语句里改循环索引。
- 用输入字符串拿到的值是**带标签**的；运算时标签自动剥离只取数值，输出时如需标签用 `→TAG`。
- 含代数式（如 `'2*a^2+3'`）的函数若不给数值结果，需在代数式后补 `→NUM`（或 `EVAL`）。
- `INFORM`/`CHOOSE` 返回 `0` 表示用户取消，可用 `IF THEN ELSE … MSGBOX END` 处理。
- 程序容器 `« »` 成对出现：插入时先 `‚å` 再删多余一边，配好子程序层数。
- 键名大小写敏感，以 `get_capabilities().keys` 为准；每步 `press_keys` 后 `read_display_text` 核对，出错用 `cancel`，开始新计算先按一次 `on`，关机态先按 `on` 开机。
