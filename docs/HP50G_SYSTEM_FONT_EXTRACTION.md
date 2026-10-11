# HP 50g SYSTEM 6/7/8 与 header MiniFont 点阵字库提取说明

本文记录 HP 50g ROM 2.15 中 `FONT6`、`FONT7`、`FONT8` 系统小字库，以及 LCD header
实际使用的 Type 27 MiniFont 的静态定位、对象格式、ROM 地址映射、字符码映射、提取接口
和真实 LCD 验证结论，供后续实现确定性字形匹配读屏时直接复用。

本文不研究方程编辑器（EQW）的大号比例或复合字库。

2026-10-11 更正：§8 的代码地址必须绑定银行状态。复位 bank 0 的 `0x026FE`
与常驻 bank 1 的同名地址不同，前者的 GOTO 不能证明后者的对象执行语义。
本轮更正不改变已经验证的字库对象物理位置或点阵数据。

## 1. 结论摘要

- `FONT6`、`FONT7`、`FONT8` 是三个独立的 Type 30 Font 对象，prolog 为
  `DOEXT2=0x02BCC`。
- 三个对象都位于 `rom.49g` 的物理 bank 3；访问其 Saturn 高 ROM 窗口时可使用
  `Bank_FF=0x00006`。
- 每张表有 256 个槽，字符码 `0...255` 直接作为槽号，不存在额外索引表。
- 每个槽固定占 16 nibbles，即 8 个行字节；行从上到下，bit 0 是最左像素。
- 存储槽为 8×8，但全部真实行字节的 bit 6、bit 7 都为 0，因此有效字符宽度为 6。
- FONT6/7/8 的对象高度分别为 6、7、8；未使用的底部行仍保存在固定 8 行槽内。
- 三张表不是 FONT8 的运行时截断：FONT6/FONT7、FONT7/FONT8、FONT6/FONT8 分别有
  244、227、248 个字符槽不同。
- `DOMINIFONT=0x026FE` 是另一种 Type 27 MiniFont 对象的 prolog/tag；尚未建立
  把这个数值当作 FONT6/7/8 字符绘制入口所需的“字符码、字体高度、LCD 目标地址”
  寄存器 ABI。解释其同名代码地址必须绑定银行状态。
- LCD 顶部 header 状态行实际使用该 Type 27 MiniFont：256 个槽按字符码直接索引，每槽
  6 nibbles，形成 4×6 字模；真实 header 帧已经逐位解出 `RAD XYZ HEX R= 'X'` 和
  `{HOME}`。
- 底部菜单软标签也复用 Type 27：按钮内部为反色字形。真实菜单逐位解出 `EDIT VIEW RCL
  STO► PURGE CLEAR`；匹配前必须验证六个按钮边框并仅在框内反相，不能全屏反相搜索。

## 2. ROM 身份与适用范围

本文中的文件偏移只适用于项目实际加载的以下 ROM：

```text
文件：emu48/hp4950emurom/rom.49g
大小：2,097,152 bytes
SHA-256：b01c13e24a692f35e6087106d58ec205b4696d5b5e35d57f8f94015f8bb1f1ca
```

该文件是 packed ROM：每个文件字节按低 nibble、再高 nibble的顺序展开为两个内核 ROM
nibble。展开后共有 `0x400000` nibbles。

项目中的 `4950_215.bin` 是更新镜像，`2.15.ROM` 也采用不同大小和包装；不得直接套用本文
给出的 packed 文件偏移。Saturn 逻辑对象布局可能相同，但必须先按各自容器格式转换。

## 3. Q 机型 Saturn ROM 地址映射

### 3.1 映射公式

对一个 20 位 Saturn 地址 `address` 和当前 bank-select 地址 `Bank_FF`：

```text
latch = (Bank_FF >> 1) & 0x3F

if address & 0x40000 != 0:
    bank = latch & 0x0F
else:
    bank = latch >> 4

offset = address & 0x3FFFF

expandedNibbleOffset =
    (bank * 0x40000 + offset) % expandedROMNibbleCount

packedByteOffset = expandedNibbleOffset >> 1
packedNibble     = expandedNibbleOffset & 1 ? high : low
```

`0x40000` 是 ROM 视图选择位，每个物理 bank 为 `0x40000` nibbles。映射实现位于
`LegacyMemoryBus.c` 的 `hpemu48_rom_index`，公开的只读查询接口为：

```c
hpemu48_legacy_resolve_rom_address(...)
hpemu48_legacy_copy_rom_nibbles(...)
```

这两个接口显式接收 bank-select 地址，不修改活动模拟器的 `Chipset.Bank_FF`。

### 3.2 字库所用 bank

本文三个 Font 对象都使用：

```text
Bank_FF = 0x00006
latch   = (0x00006 >> 1) & 0x3F = 3
```

三个对象的 Saturn 地址均带 `0x40000` 视图位，所以选择 `latch` 的低四位，即物理 bank 3。

示例：FONT8 对象 `0x40D42`：

```text
bank                    = 3
offset                  = 0x00D42
expandedNibbleOffset    = 3 * 0x40000 + 0x00D42
                         = 0x0C0D42
packedByteOffset        = 0x0C0D42 >> 1
                         = 0x0606A1
packedNibble            = low
```

## 4. FONT6/7/8 的精确位置

| 字库命令 | 对象名 | 对象 Saturn 地址 | 字模 Saturn 地址 | 对象展开偏移 | 字模展开偏移 | 对象 packed 偏移 | 字模 packed 偏移 |
|---|---|---:|---:|---:|---:|---:|---:|
| `FONT8` | `SYSTEM 8` | `0x40D42` | `0x40D64` | `0x0C0D42` | `0x0C0D64` | `0x0606A1 low` | `0x0606B2 low` |
| `FONT7` | `SYSTEM 7` | `0x41D73` | `0x41D95` | `0x0C1D73` | `0x0C1D95` | `0x060EB9 high` | `0x060ECA high` |
| `FONT6` | `SYSTEM 6` | `0x42DA4` | `0x42DC6` | `0x0C2DA4` | `0x0C2DC6` | `0x0616D2 low` | `0x0616E3 low` |

“字模 Saturn 地址”是第 0 个字符槽的起点。任意字符 `code` 的槽地址为：

```text
glyphSaturnAddress(code) = glyphBase + code * 16
```

## 5. Type 30 Font 对象格式

三张表的对象布局完全相同，只是高度、名称和 4096-nibble 字模 payload 不同：

```text
相对 nibble 偏移  长度       内容
+0x00             5          prolog = 0x02BCC (DOEXT2)
+0x05             5          size = 0x0101D
+0x0A             2          height = 6 / 7 / 8
+0x0C             2          identifier = 0
+0x0E             2          nameLength = 8
+0x10             16         "SYSTEM 6" / "SYSTEM 7" / "SYSTEM 8"
+0x20             2          repeatedNameLength = 8
+0x22             4096       256 个固定 16-nibble 字符槽
```

size 字段从 size 字段自身开始计数，因此：

```text
0x0101D = 5 + 2 + 2 + 2 + 16 + 2 + 4096
对象总长 = 5-nibble prolog + 0x0101D = 0x01022 nibbles
```

提取实现会校验 prolog、size、高度、identifier、名称、重复名称长度；任一字段不符都会返回
`HPEmu48LegacyStatusMalformedObject`，避免从错误 ROM 或错误地址静默生成伪字库。

## 6. 单个字符槽的解码

每个字符槽为 16 个连续 nibbles：

```text
nibble 0,1   -> 第 0 行
nibble 2,3   -> 第 1 行
...
nibble 14,15 -> 第 7 行
```

每行的组合和像素位序为：

```text
rowByte = nibble0 | (nibble1 << 4)
pixel(x) = (rowByte >> x) & 1
x = 0 是最左像素
```

例如 FONT8 的 `A`（字符码 `0x41`）：

```text
行字节：0E 11 11 1F 11 11 11 00

.###..
#...#.
#...#.
#####.
#...#.
#...#.
#...#.
......
```

虽然槽宽为 8 位，确定性匹配时应使用 6 像素有效宽度；第 6、7 位不参与相邻字符间距。

## 7. 字符码到符号的映射

字符码直接索引字模槽，但字符语义不能按纯 ASCII 或纯 ISO-8859-1 解释。

### 7.1 区间规则

- `0x00...0x1B`：控制字符；多数在计算器正常显示字符集中使用默认占位字形。
- `0x1C`：插入光标 `◄`。
- `0x1D`：覆盖光标 `█`。
- `0x1E`、`0x1F`：左/右省略标记。
- `0x20...0x7E`：ASCII 可显示字符。
- `0x7F`：阴影方框 `▒`。
- `0x80...0xA0`：HP 计算器专用扩展字符。
- `0xA1...0xFF`：大体沿用 ISO-8859-1，但显示语义有少数 HP 特例。

### 7.2 HP 专用扩展字符

| 码 | 符号 | 码 | 符号 | 码 | 符号 |
|---:|---|---:|---|---:|---|
| `80` | `∠` | `8B` | `≠` | `96` | `λ` |
| `81` | `x̅` | `8C` | `α` | `97` | `ρ` |
| `82` | `∇` | `8D` | `→` | `98` | `σ` |
| `83` | `√` | `8E` | `←` | `99` | `τ` |
| `84` | `∫` | `8F` | `↓` | `9A` | `ω` |
| `85` | `Σ` | `90` | `↑` | `9B` | `Δ` |
| `86` | `►` | `91` | `γ` | `9C` | `Π` |
| `87` | `π` | `92` | `δ` | `9D` | `Ω` |
| `88` | `∂` | `93` | `ε` | `9E` | `■` |
| `89` | `≤` | `94` | `η` | `9F` | `∞` |
| `8A` | `≥` | `95` | `θ` | `A0` | `€` |

应特别注意：

```text
0xAD -> −  negative
0xB5 -> μ  mu
0xDF -> β  beta
```

完整的 256 项 Unicode/控制字符说明映射已经保存在
`assets/hp50g-system-fonts-2.15.json` 的 `characters` 数组中。数组下标和 `code` 都等于
ROM 字符槽编号。

映射依据为项目本地只读参考文档 `reference/hp50g-advanced-users-reference-en.pdf` 的
Appendix J “ASCII Character Codes and Translations”。

## 8. `DOMINIFONT` 的实际含义

### 8.1 为什么它不是目标绘字入口

`LegacyRPL.c` 中：

```c
#define HP_EMU48_RPL_DOMINIFONT 0x026FE
```

其两个 switch 分支只根据对象 prolog 选择“带长度字段的对象”尺寸解析方式，并没有跳到
`0x026FE` 执行绘字。上游 `DISRPL.C` 对它的处理也是反编译 `MINIFONT <hexstream>` 对象，
不是 LCD blit。

在**复位 bank 0** 复用上游 `DISASM.C` 对 `0x026FE` 反汇编，首条指令为：

```text
026FE  GOTO -0059F [0215F]
```

该结果只描述复位 bank 0，不能据此判定常驻系统的入口。2026-10-11 重新核实：
常驻低窗 bank 1 中 CPU `0x026FE` 对应物理 `0x0426FE`，指令为
`D=D-1 A; HS=0 0; GOC 02716; D1-=5; DAT1=A A`，随后在 `0x0270C`
执行 `A=DAT0 A; D0+=5; PC=(A)`，呈现 RPL 压栈与续跳路径。
对象类型 tag 的数值不能单独证明该地址是某种字体绘制函数。

所以针对本任务要求的寄存器契约，目前能确认的是：

```text
字符码输入寄存器：未建立该绘字ABI
FONT6/7/8 高度输入寄存器：未建立该绘字ABI
LCD 目标地址输入寄存器：未建立该绘字ABI
字模指针或位图输出寄存器：未建立该绘字ABI
```

没有证据支持把 PC 设置为 `0x026FE` 并传入上述参数进行字形提取；静态提取
已经足够获得字模。具体 evaluator 私有调用状态尚未建立完整契约。

### 8.2 `DOMINIFONT` 地址本身的文件位置

在复位 bank 状态 `Bank_FF=0` 下，`0x026FE` 位于低 ROM 视图的物理 bank 0：

```text
Saturn 地址：          0x026FE
展开 ROM nibble 偏移：0x0026FE
packed 文件偏移：     0x00137F low
```

常驻 bank 1 的同一 CPU 地址则是物理 nibble `0x0426FE`、packed
`0x02137F low`。两处内容不可互换；详见
[`HP50G_ROM_REVERSE_ENGINEERING.md`](HP50G_ROM_REVERSE_ENGINEERING.md)。

### 8.3 独立的 Type 27 MiniFont 对象

ROM 内另有一个真正以 `DOMINIFONT` 为 prolog 的 4×6 MiniFont 对象：

```text
Bank_FF：              0x00006
物理 bank：            3
对象 Saturn 地址：     0x40731
对象展开偏移：         0x0C0731
对象 packed 偏移：     0x060398 high
size 字段：            0x00607
```

其 payload 是 256 个字符、每字符 6 nibbles 的 4×6 字模。它与三个 `SYSTEM 6/7/8`
对象是不同的数据结构。对象头共 12 nibbles（prolog 5 + size 5 + ID 2），因此字模基址
为 Saturn `0x4073D`、展开偏移 `0x0C073D`、packed 文件偏移 `0x06039E high`。第
`code` 个字符位于 `0x4073D + code * 6`；每个 nibble 是从上到下的一行，bit 0 是最左
像素。字符码语义与 SYSTEM 字库共用同一份 0...255 映射。

真实 LCD header 的 4 像素对齐槽逐位匹配证明这正是 header 字体，不只是 ROM 中一个
未引用的同尺寸对象。`DOMINIFONT` 的私有 RPL evaluator 调用状态仍不得误写成 SYSTEM
Font 绘字器 ABI。

## 9. 提取实现与数据格式

### 9.1 C ABI

核心公开以下接口：

```c
HPEmu48LegacyStatus hpemu48_legacy_extract_hp50g_system_font(
    uint8_t height,
    uint8_t *rowBytes,
    size_t capacity,
    HPEmu48LegacySystemFontInfo *info
);

HPEmu48LegacyStatus hpemu48_legacy_extract_hp50g_minifont(
    uint8_t *rowBytes,
    size_t capacity,
    HPEmu48LegacySystemFontInfo *info
);
```

有效 `height` 为 6、7、8。成功时：

- `rowBytes` 获得 `256 * 8 = 2048` 字节；
- `rowBytes[code * 8 + row]` 是指定字符的行字节；
- `info` 返回 bank、Saturn 地址、展开偏移、packed 文件偏移及高低 nibble 信息；
- 函数只读 ROM，不切换活动机器的 bank，也不修改 CPU、MMU、LCD 或 RPL 栈。

`hpemu48_legacy_extract_hp50g_minifont` 成功时导出 `256 * 6 = 1536` 字节；
`rowBytes[code * 6 + row]` 的低 4 位就是 Type 27 字形的一行，并在 `info` 中返回上述
MiniFont 对象和字模的完整位置。

### 9.2 SwiftPM 提取器

可用以下命令从 ROM 重新生成 JSON：

```bash
swift run HP50gFontExtractor \
  emu48/hp4950emurom/rom.49g \
  assets/hp50g-system-fonts-2.15.json \
  Sources/Mac50gHost/HP50gSystemFontData.swift
```

输出 JSON 包含：

- ROM 文件名、packed 大小和 SHA-256；
- 字模布局、位序、prolog 和对象长度；
- 256 项 HP 字符码映射；
- FONT6/7/8 的全部定位元数据；
- 每张表 256 个 `glyphRowsHex` 字符串。
- Type 27 MiniFont 的全部定位元数据及 256 个 `glyphRowsHex` 字符串。

`glyphRowsHex[code]` 固定为 16 个十六进制字符，即 8 个从上到下的行字节。例如：

```json
"0E11111F11111100"
```

MiniFont 的 `glyphRowsHex[code]` 固定为 12 个十六进制字符，即 6 个低 4 位有效的行字节。
例如 `A` (`0x41`) 为 `020507050500`。

## 10. 真实 ROM LCD 逐像素验证

验证没有使用 Vision OCR、PC、LCD hash 或视觉坐标猜测作为结果依据。过程为：

1. 通过 JSON-RPC `press_keys` 走真实键盘矩阵和 worker；
2. 通过无副作用 `read_display` 获取完整 131×80 0/1 帧；
3. 在已知输入产生的完整 6×8 槽位处裁剪；
4. 将裁剪逐行转换为与 ROM 相同的 bit 0-left 行字节；
5. 与提取的 FONT8 槽逐像素比较。

结果：

| 字符 | 字符码 | 提取的 FONT8 行字节 | LCD 裁剪左上角 | 比较结果 |
|---|---:|---|---:|---|
| `7` | `0x37` | `1F10080402020200` | `(0,16)` | 48 个有效像素全部相等 |
| `A` | `0x41` | `0E11111F11111100` | `(0,64)` | 48 个有效像素全部相等 |
| `→` | `0x8D` | `0004081F08040000` | `(0,64)` | 48 个有效像素全部相等 |
| `0` | `0x30` | `0E11191513110E00` | `(12,64)` | 48 个有效像素全部相等 |

对应字形：

```text
7       A       →       0

#####.  .###..  ......  .###..
....#.  #...#.  ..#...  #...#.
...#..  #...#.  ...#..  #..##.
..#...  #####.  #####.  #.#.#.
.#....  #...#.  ...#..  ##..#.
.#....  #...#.  ..#...  #...#.
.#....  #...#.  ......  .###..
......  ......  ......  ......
```

`π` 的 FONT8 行字节已经确定为：

```text
00 00 1F 0A 0A 0A 0A 00
```

本轮真实屏幕中的 `π` 一次受编辑光标覆盖，另一次位于 LCD 最右边缘导致第六空白列超出
帧边界，因此没有把它冒充为完整 6×8 裁剪证据。上述四个完整槽位已经满足不少于三个
真实字形逐像素验证的要求。

### 10.1 header Type 27 MiniFont 验证

同一份真实 131×80 LCD dump 的 header 位于 y=2 与 y=8 两条 4×6 基线。按 4 像素槽宽
切分后，每个非空槽都与提取的 Type 27 表逐位相等：

```text
y=2: x=0 R, 4 A, 8 D, 16 X, 20 Y, 24 Z, 32 H, 36 E, 40 X,
     x=48 R, 52 =, 60 ', 64 X, 68 '
y=8: x=0 {, 4 H, 8 O, 12 M, 16 E, 20 }
```

x=44 的竖线是状态分隔线，不属于字形；x=12、28、56 是空格槽。由此确定性重建为：

```text
RAD XYZ HEX R= 'X'
{HOME}
```

该原始像素裁剪已固化进 `HP50gGlyphMatcherTests`，不是由同一字模表反向绘制的合成测试。

### 10.2 菜单反色 Type 27 MiniFont 验证

真实帧的菜单占 y=73...79，共六个 21 像素宽按钮，起点为 x=0、22、44、66、88、110，
按钮间留一列空白。y=73 与 y=79 是实线边框，文字位于 y=74...78。只在每个已验证完整
边框的按钮内部反相 y=74...79 后，y=79 会变成 Type 27 大写字形共同的第六空白行；全部
25 个非空槽均与 ROM 表逐位相等：

```text
x=3,7,11,15:          EDIT
x=25,29,33,37:        VIEW
x=49,53,57:           RCL
x=69,73,77,81:        STO►
x=89,93,97,101,105:   PURGE
x=111,115,119,123,127:CLEAR
```

确定性重建结果为 `EDIT VIEW RCL STO► PURGE CLEAR`。回归测试保存的是原始反色 LCD
像素，并另测“缺少上边框时即使内部存在反色字形也不得命中”，避免把普通黑块当菜单。
当前证据覆盖标准六软键框与这些大写/符号槽；其他菜单外观或需要第六行下降部的字符尚未
声称覆盖。

临时完整 LCD 帧只保存在 `/tmp`，没有提交运行状态、日志或 ROM。

## 11. 自动测试与一致性检查

`LegacySystemFontTests` 使用合成的四-bank packed ROM 覆盖：

- Q `Bank_FF` 到物理 bank 的选择；
- packed byte 的 low/high nibble 定位；
- 显式 ROM 复制不改变活动 `Bank_FF`；
- FONT6/7/8 三表的 256×8 全量导出；
- Type 27 MiniFont 的 256×6 全量导出、对象损坏和缓冲边界；
- 非法高度、缓冲不足、未载入 ROM；
- prolog/高度/名称等对象字段损坏时拒绝提取。

本次完成后全量 363 项 XCTest 和 30 项 Swift Testing 通过，0 失败。生成器重新运行所得
JSON 与工作区数据逐字节相同，并已执行 `codegraph sync .`、`git diff --check`。

## 12. 后续使用建议

确定性读屏可直接加载 JSON 或在 ROM 载入后调用 C ABI，并按以下顺序推进：

1. header 0...13 行使用 Type 27 4×6；菜单先验框后局部反相匹配 Type 27；主显示区使用
   FONT8 6×8；
2. 用屏幕状态或行高候选同时尝试 FONT6/7/8，不要假设三表可互相裁剪；
3. 对光标覆盖、反白菜单、右边缘裁剪和字间距单独建模；
4. 使用 `characters[code]` 输出 Unicode，控制字符保留结构化名称；
5. 将 Vision OCR 仅作为无法完成字形分割时的降级路径。

当前尚未完成：

- ~~把字形匹配正式接入 `read_display_text`~~（已完成：`Mac50gHost/HP50gGlyphMatcher.swift`
  已接入，FONT8 滑窗精确匹配为主、Vision OCR 降级，见开发日志 0172）；
- ~~header 状态行的小号字体提取和匹配~~（已确认并接入 Type 27 MiniFont）；
- ~~标准六软键菜单的反色小字验证~~（已确认复用 Type 27，并接入边框验证与局部反相）；
- 非标准菜单外观，以及 Type 27 第六行非空字符在 5 行按钮内部的裁剪行为；
- FONT6/7 按显示状态分区启用；
- `π` 的无遮挡、非边缘完整 LCD 裁剪；
- 其他 ROM 包装格式的偏移映射；
- Type 27 MiniFont 私有 RPL evaluator 调用状态的进一步研究（静态提取和 header 匹配不依赖它）；
- EQW 大号比例/复合字库。

## 13. 参考资料与代码

- `reference/hp50g-advanced-users-reference-en.pdf`：Appendix J 字符码表，以及 FONT6/7/8
  命令说明。
- `reference/satrun/asmtut.pdf`：Saturn 汇编和对象背景资料。
- `emu48/e48sp67plus/emu 48 plus source/DISASM.C`：本次复用的 Saturn 反汇编器。
- `emu48/e48sp67plus/emu 48 plus source/DISRPL.C`：MiniFont 对象反编译参考。
- `Sources/Emu48LegacyCore/LegacyMemoryBus.c`：packed ROM 展开与 Q bank 映射。
- `Sources/Emu48LegacyCore/LegacySystemFont.c`：SYSTEM 6/7/8 与 Type 27 校验和提取。
- `Sources/HP50gFontExtractor/main.swift`：JSON/Swift 数据生成器。
- `Tests/Emu48LegacyCoreTests/LegacySystemFontTests.swift`：映射与提取单元测试。
- `assets/hp50g-system-fonts-2.15.json`：完整四字库和字符码映射。
