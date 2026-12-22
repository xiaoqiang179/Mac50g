# HP 50g RPL 命令地址表提取说明

本文记录 HP 50g ROM 2.15 中 RPL 代数对象的结构、命令入口表的定位与字段布局、
已通过真实 ROM 实验识别的命令地址，以及可复现的采集方法，供实现
「由 RPL 对象还原实际公式」时直接复用。

本文只记录已经取得直接证据的结论；推断项均显式标注。

2026-10-11 更正：旧记录对齐跨接了上一条名字与下一条命令；CPU 地址也不可
直接作为物理 nibble 偏移。现已静态验证 85 条完整元数据与库名字索引，详见
[`HP50G_ROM_REVERSE_ENGINEERING.md`](../emulator/HP50G_ROM_REVERSE_ENGINEERING.md)。
下述 58 条清单保留为历史按键实验覆盖，不代表目前全部可识别范围。

## 1. 结论摘要

- RPL 代数对象（`DOSYMB`）内部是 **RPN 后缀序**：操作数在前、命令在后，
  以 `SEMI` 结束；命令本身是 **5 nibble 的 Saturn ROM 地址**，不是命名对象。
- `read_stack` 返回的 nibble 流按 **每位十六进制最低位在前（小端）** 排列。
- ROM 内存在一段 **定长符号元数据**：物理 nibble `0x17DC3A` 起共 85 条，步长
  **32 nibbles**，命令地址在偏移 **0**，**元数在偏移 5**，名字在偏移 18。
- 已通过真实计算器实验识别 **58 条内建命令**（59 条记录，`NEG` 占两个索引）
  和 **6 条库命令**。
- 库命令不在该表内，使用 `DOROMP`（`0x02E92`）+ 3 nibble 库号 + 3 nibble 命令号。
- 现有 `read_stack` 对代数对象返回 `objectType=unsupported`、无 `text`，
  即宿主内核尚未接入该对象类型的解码。
- **agent 侧已落地**确定性解码器，可把代数对象还原为线性公式与 LaTeX
  （见 §10 的文件清单）；它在宿主接入前自行解码 `nibblesBase64`。

## 2. ROM 身份与适用范围

```text
文件：emu48/hp4950emurom/rom.49g（本地只读参考输入，不入 Git）
大小：2,097,152 字节
SHA-256：b01c13e24a692f35e6087106d58ec205b4696d5b5e35d57f8f94015f8bb1f1ca
机型：HP 50g（Saturn `Q` 型）
```

ROM 为 nibble 打包存储：文件第 `i` 字节的低 nibble 是编号 `2i` 的 nibble，
高 nibble 是 `2i+1`。元数据表的「物理 nibble 偏移」指展开后的序号，换算
文件偏移为 `nibble / 2`（偶数取低 nibble）。命令入口及常量地址是
**CPU/RPL 地址**，必须先应用银行映射：本样本常驻低窗 bank 1 的物理偏移
为 `0x40000+CPU地址`。

## 3. RPL 代数对象的 nibble 结构

### 3.1 位序

`Sources/Emu48LegacyCore/LegacyRPL.c` 的 `hpemu48_rpl_pack_nibbles`：

```c
for (size_t index = 0; index < count; ++index)
    value |= (DWORD)nibbles[index] << (index * 4);
```

即 **`nibbles[0]` 是最低位**。因此 `8 B A 2 0` 解出 `0x02AB8`，而不是 `0x8BA20`。

### 3.2 prolog 常量

来自 Emu48 Plus `RPL.C`，并已由 `Sources/Emu48LegacyCore/LegacyRPL.c` 与真实
栈对象双向验证一致：

| prolog | 值 | 含义 |
|---|---|---|
| `DOINT` | `0x02614` | 精度整数 |
| `DOBINT` | `0x02911` | 系统二进制 |
| `DOREAL` | `0x02933` | 实数 |
| `DOCMP` | `0x02977` | 复数 |
| `DOCSTR` | `0x02A2C` | 字符串 |
| `DOLIST` | `0x02A74` | 列表 |
| `DOSYMB` | `0x02AB8` | **代数对象** |
| `DOEXT` | `0x02ADA` | 单位 |
| `DOCOL` | `0x02D9D` | 程序 |
| `DOIDNT` | `0x02E48` | 全局名 |
| `DOLAM` | `0x02E6D` | 局部名 |
| `DOROMP` | `0x02E92` | **XLIB 库名** |
| `SEMI` | `0x0312B` | 结束符 |

`RPL_ObjectSize` 对未知 prolog 走 `default: l = 5`，即把 5 nibble 当作
命令/次级对象处理——这是「命令就是裸地址」的直接依据。

### 3.3 实测对象

真实计算器构造并 `read_stack` 取回后解码（`X` 为变量名，`2` 为常量）：

```text
'X^2'  →  DOSYMB(0x02AB8) │ DOIDNT "X" │ 0x273C2 │ 0x3A097 │ SEMI(0x0312B)
'X+2'  →  DOSYMB          │ DOIDNT "X" │ 0x273C2 │ 0x39B58 │ SEMI
'X-2'  →  DOSYMB          │ DOIDNT "X" │ 0x273C2 │ 0x39CFC │ SEMI
```

三次构造中第 3 个字段恒定（`0x273C2` = 常量 `2`），第 4 个字段随运算符变化，
证明 **对象内部是后缀序、命令位置即地址**。常量 `1` = `0x273B6`，
与 `2` 相邻，说明 ROM 内有一张小整数常量表。

多参数命令同样是后缀序：

```text
∫(1,2,X,X)  →  DOSYMB │ 1 │ 2 │ 'X' │ 'X' │ 0x3D47E │ SEMI
∂X(X)       →  DOSYMB │ 'X' │ 'X' │ 0x3D258 │ SEMI
Σ(X,X,1,2)  →  DOSYMB │ 'X' │ X │ 1 │ '2' │ 0x3D503 │ SEMI
```

注意 `∫`/`Σ`/`∂` 的操作数是**嵌套的代数对象**（`DOSYMB` 包一层），不是裸名字，
解码时必须递归处理。

### 3.4 ROM 小整数常量表

代数对象引用小整数时**不写数值对象**，而是引用 ROM 内的常量对象（同样是
5 nibble 裸地址）。实测 `'X^N'`（N = 0…9）得到：

| N | 常量地址 | N | 常量地址 |
|---:|---|---:|---|
| 0 | `0x273AB` | 5 | `0x273E6` |
| 1 | `0x273B6` | 6 | `0x273F2` |
| 2 | `0x273C2` | 7 | `0x273FE` |
| 3 | `0x273CE` | 8 | `0x2740A` |
| 4 | `0x273DA` | 9 | `0x27416` |

N = 1…9 满足 `0x273B6 + (N-1) × 12`（步长恒为 12 nibbles）；`0` 单独位于
`0x273AB`。

以上均是 CPU 地址。2026-10-11 已逐项验证 bank 1 的实际物理对象：0 的 BCD
载荷为单 nibble `[0]`，1…9 为 `[N,0]`。零不能套用至少一位数字加符号的限制。

**这些地址不在命令入口表内**。解码时必须先按本表判定，否则会把常量误判成
未知命令并导致整个公式无法还原。

### 3.5 精度整数（`DOINT`）的 BCD 格式

实测 `12`、`345`、`1000`：

```text
12   → prolog │ 长度字段 8  │ [2,1,0]
345  → prolog │ 长度字段 9  │ [5,4,3,0]
1000 → prolog │ 长度字段 10 │ [0,0,0,1,0]
```

结构为 `prolog(5) + 长度字段(5) + BCD 载荷`，其中：

- 对象总长度 = `5 + 长度字段值`；
- 载荷为**低位在前**的数字序列，**末位是符号 nibble**（`0` = 正，非 `0` = 负）；
- 因此 `12` 的载荷 `[2,1,0]` 读作「数字 `2`,`1`（低位在前）」+「符号 `0`」= `12`。

## 4. 命令入口表

### 4.1 定位

用 59 个已识别地址做聚集分析，全部落在同一张定长表内：

```text
连续结构起点：物理 nibble 0x17DC3A，共85条
除法记录：物理 nibble 0x17DCFA（文件偏移0x0BEE7D low）
步长：32 nibbles（16 字节）
命令地址字段：记录内偏移0，5 nibbles，小端
元数字段：记录内偏移5，1 nibble
验证：59/59 全部命中，无例外
```

旧 `0x17DCE0+26+32*索引` 仍能读取同一命令字段，所以历史地址清单无需平移。
但它不能作为完整记录起点：`0x17DCE0+12` 是 `=`，`+26` 已是 `/` 地址。

### 4.2 字段说明

| 偏移 | 长度 | 已确认含义 |
|---|---|---|
| 0 | 5 nibbles | 命令的 Saturn CPU/RPL 地址 |
| 5 | 1 nibble | **元数**（1、2、3、4 已观测到） |
| 6、11 | 各5 nibbles | 字段地址加有符号20位偏移，指向两个处理入口族 |
| 16 | 2 nibbles | 名字长度（最多5字符） |
| 18 | 10 nibbles | 五字符名字槽，尾部补空格 |
| 28 | 4 nibbles | 未确定语义的尾字段 |

**元数字段已交叉验证**：`∫`/`Σ` = 4（实测对象各带 4 个参数）、`∂` = 2
（实测 2 个参数）、`MAX`/`MIN`/`RND`/`TRNC`/`COMB`/`PERM` = 2（实测需 2 个参数）、
全部一元函数 = 1、全部比较与算术 = 2。

2026-10-11 更正：两个 `0xF9xxx`/`0xFAxxx` 类字段符合相对处理入口结构，
各有47条记录落到共同物理入口 `0x1773E8`/`0x178B3F`。名字是记录内联字段，
不是这两个字段的指向目标；处理入口具体职责与尾字段语义尚未验证。

### 4.3 表序不是地址序

命令地址在表内**不单调**：`AND`/`OR`/`XOR` 在 #8/#9/#10，而 `NOT` 在 #60。
因此**不能用地址邻近推断命令身份**，必须逐条采集。

## 5. 已识别命令清单

### 5.1 内建命令（58 个，59 条记录）

| 索引 | 地址 | 元数 | 命令 |
|---:|---|---:|---|
| -5 | `0x3ABFD` | 1 | `FACT` |
| -1 | `0x398B9` | 2 | `=` |
| 0 | `0x39F49` | 2 | `/` |
| 1 | `0x3A097` | 2 | `^` |
| 2 | `0x3A9B7` | 1 | `EXP` |
| 8 | `0x3CA07` | 2 | `AND` |
| 9 | `0x3CA8D` | 2 | `OR` |
| 10 | `0x3CB7A` | 2 | `XOR` |
| 11 | `0x3D258` | 2 | `PARTIAL`（∂） |
| 12 | `0x39B58` | 2 | `+` |
| 13 | `0x39CFC` | 2 | `-` |
| 14 | `0x39DE8` | 2 | `*` |
| 16 | `0x3CD21` | 2 | `!=` |
| 17 | `0x3CE42` | 2 | `<` |
| 18 | `0x3CEE1` | 2 | `>` |
| 19 | `0x3CF80` | 2 | `<=` |
| 20 | `0x3D01F` | 2 | `>=` |
| 21 / 22 | `0x39976` | 1 | `NEG`（同址两条） |
| 24 | `0x39A07` | 1 | `ABS` |
| 25 | `0x3D47E` | 4 | `INTEGRAL`（∫） |
| 26 | `0x3A442` | 1 | `SQRT` |
| 27 | `0x3D503` | 4 | `SIGMA`（Σ） |
| 30 | `0x3A57C` | 1 | `SIN` |
| 31 | `0x3A5D0` | 1 | `COS` |
| 32 | `0x3A624` | 1 | `TAN` |
| 33 | `0x3A756` | 1 | `ASIN` |
| 34 | `0x3A7DC` | 1 | `ACOS` |
| 35 | `0x3A844` | 1 | `ATAN` |
| 36 | `0x3A678` | 1 | `SINH` |
| 37 | `0x3A6C2` | 1 | `COSH` |
| 38 | `0x3A70C` | 1 | `TANH` |
| 39 | `0x3A88E` | 1 | `ASINH` |
| 40 | `0x3A8D8` | 1 | `ACOSH` |
| 41 | `0x3A94F` | 1 | `ATANH` |
| 42 | `0x3A4EF` | 1 | `SQ` |
| 43 | `0x3AA73` | 1 | `LOG` |
| 44 | `0x3AAE5` | 1 | `ALOG`（同 `10^X`） |
| 45 | `0x3AA01` | 1 | `LN` |
| 46 | `0x3A32B` | 1 | `INV`（同 `1/X`） |
| 47 | `0x3AC3D` | 1 | `IP` |
| 48 | `0x3AC87` | 1 | `FP` |
| 49 | `0x3AD65` | 1 | `XPON` |
| 50 | `0x3AB6F` | 1 | `EXPM` |
| 52 | `0x3A3EE` | 1 | `SIGN` |
| 53 | `0x3AD1B` | 1 | `CEIL` |
| 54 | `0x3ACD1` | 1 | `FLOOR` |
| 55 | `0x3B02E` | 1 | `MANT` |
| 56 | `0x3A390` | 1 | `ARG` |
| 57 | `0x39A6C` | 1 | `CONJ` |
| 58 | `0x3B819` | 1 | `RE` |
| 59 | `0x3B87E` | 1 | `IM` |
| 60 | `0x3CB13` | 1 | `NOT` |
| 65 | `0x3AE2B` | 2 | `MIN` |
| 66 | `0x3ADA5` | 2 | `MAX` |
| 67 | `0x3B477` | 2 | `PERM` |
| 68 | `0x3B423` | 2 | `COMB` |
| 69 | `0x3AEB1` | 2 | `RND` |
| 72 | `0x3AF3E` | 2 | `TRNC` |

**别名**：`ALOG` = `10^X`、`INV` = `1/X`、`NEG` 占 #21/#22 两条同址记录。

### 5.2 库命令（`DOROMP`，6 条）

库命令的对象是 `DOROMP`（`0x02E92`）+ 3 nibble 库号 + 3 nibble 命令号，
共 11 nibbles，**地址不在上述入口表内**：

| 库号 | 命令号 | 命令 |
|---|---|---|
| `0x314` | `0x028` | `QUOT` |
| `0x314` | `0x02A` | `REMAINDER` |
| `0x314` | `0x02C` | `GCD` |
| `0x314` | `0x02D` | `LCM` |
| `0x0DE` | `0x004` | `PSI` |
| `0x0DE` | `0x007` | `GAMMA` |

实测例：

```text
GCD(X,2)  →  ... 2 9 E 2 0 │ 4 1 3 │ C 2 0 │ ...     DOROMP + lib=0x314 + cmd=0x02C
```

**该分类与 AUR 的 Size 列独立吻合**（见 §8）：这 6 条在 AUR 表中均为 `5.5`
（库），而 §5.1 的命令均为 `2.5`（内建）。

### 5.3 2026-12-16 补充：符号常量与固定元数消费

- 真实 ROM 计算 `∫(0,1,X^4*(1-X)^4/(1+X^2),'X')` 返回的 `-(7·π−22)/7` 代数对象中，
  地址 `0x39AC7` 对应符号常量 `π`（不在 85 条命令元数据内，按裸地址引用）。
  `tools/packages/shared/src/rpl-object.ts` 将其置于 `RPL_ROM_SYMBOL_CONSTANTS`，
  LaTeX 输出 `\pi`。
- 代数对象中的 `+`、`*`、`AND`、`OR`、`XOR` 按入口表元数（二元）从栈顶弹出操作数，
  不能按可变元数吞掉下层无关节点。同一真实被积函数对象里 `+` 后紧跟 `/`，可变元数
  会把 `/` 左侧操作数并入 `+`，导致 `/` 报“需要 2 个操作数，实际只有 1 个”。
- 负整数常量 `-1`～`-9` 位于 `0x2739F` 起向前每步 12 nibbles；ROM bank 1 中均为
  `DOINT` 对象，载荷数字加符号 nibble `9`。真实极限结果 `-1/6` 中的 `0x2739F` 即 `-1`。
- `DOMATRIX`（`0x02686`）是 `SEMI` 结尾的序列容器：元素为标量时是向量，元素全为行容器时
  是矩阵。解码器现同时还原整数向量/矩阵的 `formula` 与 LaTeX。

## 6. 采集方法

四种方法均已实测有效，按可靠性排序：

1. **按键构造 + 差分**：在计算器上构造含目标运算符的代数对象，
   `read_stack` 取回 nibbles，与基线对象差分定位命令字段。
   适用于能直接按键输入的运算符（算术、比较、三角等）。
2. **ALPHA 键入函数名**：在代数输入态用 ALPHA 逐字母键入函数名，
   得到形如 `NAME(X)` 或 `NAME(X,2)` 的对象后提取地址。
   需按元数给足参数，否则不入栈。字母所在键见
   [`HP50G_KEY_FUNCTIONS.md`](HP50G_KEY_FUNCTIONS.md) 的 ALPHA 列。
3. **菜单导航**：按 AUR 附录 I 给出的菜单路径进入对应 CHOOSE 框选择命令。
   适用于中缀运算符等无法用 ALPHA 键入的命令。
4. **滑窗匹配**：对 `read_stack` 返回的 nibbles 逐位滑 5 nibble 窗口，
   直接匹配命令入口表。**不依赖结构解析**，可避开解析器对复杂对象走偏，
   并能识别 `DOROMP` 库命令。

## 7. 操作要点（实测踩坑）

1. **Syntax 错误对话框不能用 `on` 取消。** 代数输入非法时出现
   `! Invalid Syntax`，必须按 `F6`（OK）。若不复位，后续所有构造都会级联失败
   ——这是实验早期一批 10 项全部失败的原因。采集脚本必须在每项前做状态自检：
   检测 `F6: OK` / `Invalid` / `Syntax` → 按 `F6`；再确认处于 `{HOME}` 且
   header 无 `ALG`（即非代数输入态）才继续。
2. **CHOOSE 框用方向键翻页，不是 `NXT`。** 系统标志 117 未设为 SOFT 菜单时，
   菜单以模态列表出现：数字键只移动高亮，需 `F6`（OK）确认；滚动用上/下方向键。
   `NXT` 在 CHOOSE 框内无效。
3. **中缀运算符不能靠 ALPHA 键入。** `MOD`、`AND`、`OR`、`XOR` 按说明书是
   中缀（`y MOD x`、`1 AND 1`），ALPHA 键入会与操作数粘连成名字对象，
   必须走菜单插入。
4. **二元函数要给足参数。** `TRNC(x,y)`、`PSI(x,y)`、`GCD(a,b)` 只给一个参数
   不会入栈。
5. **代数对象显示用大号旋转字库**，`read_display_text` 读不出（实测只读到 `X`，
   上标 `2` 丢失），且屏幕用抬高位置表达指数、**不绘制 `^` 字符**。
   因此读公式应以对象为准，不能以像素为准。

## 8. AUR 附录 I：Command Menu-Path Table

`reference/hp50g-advanced-users-reference-en.pdf` 附录 I 有完整的
**Command Menu-Path Table**，覆盖全部 818 条命令（808 条 CAT 可见），
列包括 Command / Type / Library / **Size** / **Keys（菜单路径）** / 菜单号 / 版本。

用法要点：

- **Size 列区分寻址方式**：`2.5` 表示5 nibble直接地址；`5.5` 表示库命令
  `DOROMP`。这里的85条符号元数据只覆盖一个专门子集，不能据 Size 推断
  所有直接地址命令都位于本表。
- **Keys 列给出菜单路径**，例如 `AND` 为 `PRG TEST NXT`、`MOD` 为
  `MTH REAL` 或 `ARITH MODUL`、`GCD`/`LCM` 为 `ARITH POLY NXT`、
  `PSI`/`GAMMA` 为 `MTH NXT SPECIAL`。
- Keys 列图例（表头原文）：`key 95.1` 表示第 9 行第 5 列、`.1` 无 shift、
  `.2` 左 shift；`/` 表示任选；`[]` 表示可选。
- **注意**：附录 I 的菜单路径是 SOFT 菜单写法的描述，实际操作用 CHOOSE 框时
  需按 §7.2 改用方向键。

命令调用形式另见 User's Guide 抽取文本 `.build/skill-work/ug/*.txt`，
例如 `03-real-numbers.txt` 明确 `MOD` 是中缀运算符、`TRNC(x,y)` 与 `PSI(x,y)`
为二元。

## 9. 尚未完成

- 原约19条未知项的 ROM 标签已静态解出，见深度逆向报告；产品解码器仍只固化
  历史58条，不能把文档的新覆盖误写成产品已支持。
- 两个相对处理入口的实际职责、尾部4 nibble的含义仍未知。
- 85条结构区已确认；运行时消费者与结束标记语义仍待跟踪。
- 已静态提取215条库名字，214条倒向索引全部吻合；其他格式的库、无名槽与CRC
  未验证，不能视为完整目录。
- `ERF`、`DTAG` 的调用形式或存在性未定。
- 宿主内核**尚未**接入代数对象解码：`read_stack` 仍返回
  `objectType=unsupported`，`HPEmu48LegacyRPLObjectType` 枚举尚无代数类型。
  当前落地的是 **agent 侧**的确定性解码（见 §10），它读 `read_stack` 的
  `nibblesBase64` 自行还原；宿主将来接入后应由内核统一提供并让 agent 让位。
- agent 侧解码尚未覆盖：`DOBINT`/`DOREAL`/`DOCMP` 数值位序（无实测证据，
  明确返回未支持而非猜测）、列表/程序/单位对象、以及 §9 未识别的命令。

## 10. 参考资料与代码

- `emu48/e48sp67plus/emu 48 plus source/RPL.C`：prolog 常量定义、
  `RPL_ObjectSize`（含 `default: l = 5` 与 `DOSYMB` 分派）。
- `emu48/e48sp67plus/emu 48 plus source/DISRPL.C`：`DoSymb`（只输出 token 流，
  不还原公式）、`ObjDecode` 表。
- `Sources/Emu48LegacyCore/LegacyRPL.c`：`hpemu48_rpl_pack_nibbles`（位序）、
  `hpemu48_legacy_rpl_pick`（`read_stack` 实现）、prolog 常量。
- `Sources/Emu48LegacyCore/include/Emu48LegacyCore.h`：`hpemu48_legacy_rpl_pick`、
  `hpemu48_legacy_rpl_decode_object`、`HPEmu48LegacyRPLObjectType` 枚举。
- `Sources/Mac50g/CalculatorControlService.swift`：`read_stack` 的 JSON-RPC 字段。
- `reference/hp50g-advanced-users-reference-en.pdf`：附录 I Command Menu-Path Table；
  附录 J 字符码表。
- `docs/reference/HP50G_SYSTEM_FONT_EXTRACTION.md`：字库与 nibble 打包约定。
- `docs/reference/HP50G_KEY_FUNCTIONS.md`：51 键印刷功能与 ALPHA 字母位置。
- `tools/packages/shared/src/rpl-object.ts`：agent 侧确定性解码器，
  §3–§5 的 prolog、命令地址表、ROM 常量表与库命令表即固化于此，
  导出 `decodeRPLObject` / `decodeStackNibbles`。
- `tools/packages/shared/test/rpl-object.test.ts`：用本文实验采集的**真实
  nibbles** 做回归测试，覆盖二元/一元/嵌套参数、ROM 常量、截断与未收录地址。
- `tools/packages/mac50g-agent/src/stack-formula.ts`：把解码结果并入
  `read_stack` 的工具结果（补 `formula` / `latex`），使模型可直接看到公式；
  宿主已解出对象时自动让位。
