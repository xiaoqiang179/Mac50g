# HP 50g 模拟器 ROM 2.15 深度逆向分析

调查日期：2026-10-11。目标仅为 `emu48/hp4950emurom/rom.49g`。

## 1. 主要发现与证据范围

本轮从目标文件直接验证了 packed nibble 编码、16 个物理 bank、启动指令、
常驻 RPL 对象、85 条符号元数据、17 个库对象，以及 215 条库命令名字。
其中 214 条倒向名字索引、27 个非零名字长度 bucket 全部交叉一致。

最重要的两项更正是：

- `0x39B58` 等命令地址是 Saturn CPU 地址；本样本对应对象实际位于物理
  bank 1 的 `0x079B58`。地址必须与银行、MMU 状态一起解释。
- 旧命令表以 `0x17DCE0` 为“记录基址”会把上一条名字和下一条命令拼在一起。
  正确的 `/` 记录从物理 nibble `0x17DCFA` 开始，名字就在同一记录内。

本轮没有完整反编译 CAS、数值算法、方程编辑器或全部菜单控制流，也没有执行
完整用户交互验收。CRC 未验证；静态数据结构吻合不等于运行路径已观测。

使用 reverse-engineer-anything 技能。REA `inspect_firmware_regions` 返回
`capability_unavailable`：当前 macOS 不满足 Linux/Binwalk 要求。该调用没有
产生成功的 REA Evidence ID。下面 `E01`～`E08` 是**本报告本地证据编号**，
不是 REA 服务器 Evidence ID。后续改用只读二进制解析与原版 Emu48 反汇编器。

## 2. 样本身份与物理布局（E01）

| 项目 | 结果 |
|---|---|
| packed 文件大小 | `0x200000`，2,097,152 字节 |
| 展开大小 | `0x400000`，4,194,304 nibbles |
| SHA-256 | `b01c13e24a692f35e6087106d58ec205b4696d5b5e35d57f8f94015f8bb1f1ca` |
| 本地随包说明 | `HP 49gII/49g+/50g ROM 2.15`，用于模拟器 |
| ROM 内版本文本 | 物理 nibble `0x74102`：`2.15`，上下文 `Revision #2.15` |
| ROM 内版权文本 | 物理 nibble `0x74114`：`Copyright HP 2009` |

解码规则：文件 byte `i` 的低 nibble 位于 `2i`，高 nibble 位于 `2i+1`；
多 nibble 整数的首 nibble 是最低位。原版依据为 `FILES.C:560–615`。
字符串也可能从高 nibble 起始，直接运行 byte-aligned `strings` 会漏项。

每个 bank 占 `0x40000` nibbles，即 `0x20000` packed 字节：

| bank | packed 起点 | byte 熵（bit/byte） | `FF` 字节数 |
|---:|---:|---:|---:|
| 0 | `0x000000` | 4.45964 | 66,025 |
| 1 | `0x020000` | 7.42250 | 307 |
| 2 | `0x040000` | 7.52077 | 257 |
| 3 | `0x060000` | 7.32320 | 565 |
| 4 | `0x080000` | 7.27048 | 1,590 |
| 5 | `0x0A0000` | 7.36354 | 3,728 |
| 6 | `0x0C0000` | 7.50662 | 1,207 |
| 7 | `0x0E0000` | 6.99250 | 12,119 |
| 8 | `0x100000` | 6.06723 | 33,577 |
| 9～15 | `0x120000`～`0x1E0000` | 各 0.00067 | 各 131,067 |

总计 1,036,844 个 `FF` 字节，占 49.4406%。bank 9～15 并非全空：每个 bank
相对 byte `0x100..0x104` 为 `F0 <bank编号> 00 00 00`，其余为 `FF`。
这只能证明存在规律性标记，尚未确定其消费者和意义。熵不能用于判断加密或压缩。

该目标的首条指令与对象结构是 Saturn 格式。不能直接按 ARM 装载整个文件，
也不能把另一个 `4950_215.bin` 镜像的 ARM 地址套到本文件。
本轮对 nibble 字符串 `KINPOUPDATEIMAGE` 的完整搜索无命中；这不构成“绝无
嵌入 ARM 片段”的证明。硬件固件的既有分析另见
[SD BUSCC 报告](HP50G_SD_BUSCC_REVERSE_ENGINEERING.md)，其结论属于不同样本。

## 3. CPU 地址、物理 nibble 与文件偏移（E02）

原 `MOPS.C:313–338,398–410` 给出如下映射。前提是当前访问未被 I/O、RAM、
端口、display overlay 或 Flash 状态窗口覆盖：

```text
a = CPU地址 & 0xFFFFF
b = (Bank_FF >> 1) & 0x3F
bank = (a & 0x40000) ? (b & 0xF) : (b >> 4)
physicalNibble = bank * 0x40000 + (a & 0x3FFFF)
fileByte = physicalNibble >> 1
phase = physicalNibble & 1        # 0=low, 1=high
```

低窗只能选择 bank 0～3，高窗能选择 bank 0～15；CPU 地址 bit 19 仍可能形成
镜像，不能把 `0x80000` 自动理解为 ROM 的第二个 MiB。完整优先级见
`MOPS.C:365–392`。

| 用途 | CPU 地址 | 所需物理 bank | 物理 nibble | packed byte/phase |
|---|---:|---:|---:|---|
| 复位首条 GOTO | `0x00000` | 0 | `0x000000` | `0x000000 low` |
| `+` 的 RPL 对象 | `0x39B58` | 1 | `0x079B58` | `0x03CDAC low` |
| 整数常量 2 | `0x273C2` | 1 | `0x0673C2` | `0x0339E1 low` |
| FONT8 对象 | `0x40D42` | 3 | `0x0C0D42` | `0x0606A1 low` |

bank 1 低窗要求 `Bank_FF & 0x60 == 0x20`，如 `0x20` 或 `0x21`。
这与复位状态 `Bank_FF=0` 不同。原 `CpuReset` 位于 `MOPS.C:635–670`。

## 4. 启动与 RAM trampoline（E03）

机械复用原 `DISASM.C` 的局部离线反汇编，得到：

```text
CPU    nibbles  指令
00000  6E10     GOTO 0001F
0001F  8EA210   GOSUBL 0014F
0014F  80A      RESET
00152  20       P=0
00154  3400100  LC(5) #00100
0015B  805      CONFIG
0015E  3400008  LC(5) #80000
00165  805      CONFIG
00168  805      CONFIG
0016B  01       RTN                  # 返回00025
```

本轮还运行了已有真实 ROM 集成测试
`testRepositoryROMExecutesThroughInitialMemoryConfiguration`：1 项通过、无跳过。
它逐条验证这 10 步的 PC、周期与配置结果：累计 89 cycles，I/O 基址
`0x100`，P0 基址 `0x80000`、256 KiB。此项是本轮**实际执行证据**，
覆盖范围只到初始内存配置，不等于冷启动全流程验收。

bank 0 的 `0x00519..0x0054A` 包含后续换银行的静态路径：

```text
LC(5) #7F000; C=R0.F P; C=C+C X; CSL X; D0=C; CONFIG
C=0 A; RSTK=C
LC(5) #10C41; D1=#82B46; DAT1=C A; CD1EX; PC=C
```

`#10C41` 写入 RAM 后为 nibble 流 `14C01`，即 `DAT0=C B; RTN`。
因此换银行的写操作先转到 RAM 执行。条件性推导：若 `P=0`、`R0[0]=k`，
则 `D0=0x7F000+k*0x20`；两 nibble 写入按 `MOPS.C:882–905` 锁存
`Bank_FF=k*0x20+1`，再返回 CPU 地址 0。`k=1` 时得到 `0x21`。
本轮未动态观测启动扫描最终选择 `k=1` 的瞬间，不能把条件推导冒充运行轨迹。

## 5. RPL 执行模型与对象（E04）

已知算术入口的 bank 1 数据按 BIN5 读取为：

```text
CPU 39B58 (+): 02D9D 26305 331B1 3035F 38266 026AC ...
CPU 39CFC (-): 02D9D 26305 331B1 3036C 38266 026AC ...
CPU 39DE8 (*): 02D9D 26305 331B1 303A7 38266 026AC ...
CPU 39F49 (/): 02D9D 26305 331B1 303E9 331BB 102FB ...
CPU 3A57C:     02D9D 26300 33111 305DA 3311B 109D2 ...
```

它们以 `DOCOL=0x02D9D` 开始，是 threaded RPL 程序对象；后续 BIN5 是线程
token，不能强制按连续 Saturn opcode 解释。也未据这些 token 声称已恢复
加法或三角函数的完整算法。

bank 1 的 CPU `0x026FE` 与 bank 0 的同名地址是不同内容：

```text
026FE D=D-1 A
02700 HS=0 0
02703 GOC 02716
02706 D1=D1-5
02709 DAT1=A A
0270C A=DAT0 A
0270F D0=D0+5
02712 PC=(A)
```

可直接看出压栈与两级间接分派。后半段 `0x0270C` 与原 `APPLE.C:125–134`
RPL2 语义一致：`A=read5(D0); D0+=5; PC=read5(A)`。Q 型 `81B1` 也调用
这个加速路径（`OPCODES.C:2447–2454`）。不能仅据 prolog 数值就推断该地址
存在公开绘字 ABI。

常量 0～9 均在 bank 1：0 的 CPU 地址为 `0x273AB`，1～9 为
`0x273B6+(N-1)*12`。本轮逐项验证 `DOINT=0x02614`、长度与 BCD payload：
0 的载荷为 `[0]`，1～9 为 `[N,0]`。0 是特殊的单 nibble 零载荷，不能
把“至少一位数字再加一位符号”作为全部整数对象的必要条件。

## 6. 符号元数据的正确对齐（E05）

连续结构区为物理 nibble `0x17DC3A..0x17E6DA`（右端不含），共 85 条。
后接零结束样式；这是结构边界证据，运行时消费者尚未追踪。
其中 80 条有非 `FFFFF` 入口，79 个唯一入口；重复入口是两个一元负号。
五条 `FFFFF` 项为 `,`、`:`、`ADD`、`lim`、`()`，不能当有效命令地址。

以 `/` 的记录 `0x17DCFA` 为例：

| 相对偏移 | 长度（nibble） | 内容 |
|---:|---:|---|
| 0 | 5 | CPU/RPL 入口 `0x39F49` |
| 5 | 1 | 元数 `2` |
| 6 | 5 | 相对处理入口字段 |
| 11 | 5 | 另一相对处理入口字段 |
| 16 | 2 | 名字长度 `1` |
| 18 | 10 | 五字节槽，`/` 后补空格 |
| 28 | 4 | 标志/编号原值；具体语义未验证 |

两个相对字段按 `fieldAddress + signed20(read5(fieldAddress))` 解析；分别
有 47 条记录汇聚到物理 `0x1773E8` 与 `0x178B3F`。原反汇编器能在两处
连续解出寄存器和内存操作，支持机器码处理入口解释；究竟负责解析、布局还是
其他任务仍未知。不能把其中一个 `0xF9xxx` 值直接当名字绝对地址。

新解出的旧未知项目如下。名字是 ROM 存储标签，不能仅据同形标签把对象合并：

| 旧索引 | CPU 入口 | 元数 | ROM 标签 |
|---:|---:|---:|---|
| 3 | `0x3A278` | 2 | XROOT |
| 4 / 5 / 6 / 7 | `0x2D777 / 0x2D74F / 0x2D759 / 0x2D763` | 各 2 | `_ / * / / / ^` |
| 15 | `0x3CBF6` | 2 | `==` |
| 23 | `0x39CD5` | 1 | 一元 `+` |
| 28 | `0x3D605` | 3 | `\|` |
| 29 | `0x3DBCA` | 2 | RATIO |
| 51 | `0x3AB2F` | 1 | LNP1 |
| 61 | `0x395F3` | 3 | IFTE |
| 62 | `0x3D7AC` | 1 | APPLY |
| 63 | `0x3B362` | 2 | %CH |
| 64 / 70 | `0x3B06E / 0x3B0AE` | 各 1 | D→R / R→D |
| 71 | `0x3B2DC` | 2 | %T |
| 73 | `0x3B251` | 2 | % |
| 74 | `0x3AFCB` | 2 | MOD |
| 75 | `0x3D6F6` | 1 | QUOTE |

旧索引 -6 的 `!` 对应 `0x3ABAF`，-5 的 `FACT` 对应 `0x3ABFD`，两者
不共址。它们的具体求值差异未分析。全部 85 条原始标签、字段和落点可由脚本导出。

## 7. 库头、名字 hash 与 link 表（E06）

扫描只接受内部驻留 `DOHSTR` hash/link 表且边界自洽的 `DOLIB=0x02B40`
候选；17 个命中不代表 ROM 只存在 17 个库，也不覆盖外部或间接表格式。

库头从对象起点开始：prolog BIN5、长度 BIN5、标题长 BIN2、标题字符；
标题非空时跟重复标题长 BIN2；再接库号 BIN3，最后 hash/message/link/config
四个 BIN5。总长度为 `5+read5(start+5)`。四个字段非零时，以**字段自身地址**
加无符号偏移求目标；0 表示空。脚本验证标题重复值与 hash/link 的对象边界，
不解析 message/config 载荷，不验证末尾 CRC。

名字 hash 对象：prolog `DOHSTR=0x02A4E`、长度 BIN5、16 个 BIN5 名字长度
bucket、1 个 BIN5 倒向索引位置，然后为名字记录，最后是倒向名字索引数组。
bucket 非零时按 `field+read5(field)` 找对应长度的首名字；倒向数组按
`field-read5(field)` 找名字记录。

每条名字记录为 `长度BIN2 + 字符(2*长度) + 命令号BIN3`。link 表也是
带长度的 DOHSTR，槽宽 BIN5；第 N 槽位于 `link+10+5*N`，目标为
`slot+signed20(read5(slot))`。已命名目标全部检查在所属库内部。

| 库号（hex） | 标题 | 物理 nibble 起点 | 名字数 | link 槽数 |
|---|---|---:|---:|---:|
| E4 | 空 | `0x0C957D` | 0 | 82 |
| BF / BE / BD / BC / BB / BA / B9 | 空 | `0x1006B5`～`0x10463D` | 0 | 各 1 |
| E7 | 空 | `0x12BCA4` | 0 | 48 |
| E0 | 空 | `0x12CFE9` | 0 | 88 |
| E8 | 空 | `0x12EAFD` | 0 | 49 |
| E1 | 空 | `0x130C76` | 0 | 12 |
| 314 | ERABLE | `0x181E70` | 142 | 1,444 |
| DE | CAS2 | `0x1C0C03` | 65 | 467 |
| E2 | EQLIB:Equation Data | `0x200212` | 0 | 106 |
| E3 | EQLIB:Equation Lib | `0x21C352` | 4 | 173 |
| E5 | PRTBL:Periodic Table | `0x221BB2` | 4 | 312 |

全部 2,788 个 link 槽包含内部与无名入口，**不是 2,788 条用户命令**。
215 个名字对应 214 条倒向索引：ERABLE 的 `lim` 与 `LIMIT` 共用
`314:005`，目标物理 `0x18206C`。全部 214 条倒向索引和 27 个非零长度
bucket 验证通过；尚未验证所有无名 link 槽的语义或目标。

六个以前依赖按键采样的库命令现在可静态确认：

| 名字 | 库:命令（hex） | 物理 nibble 入口 | 首 BIN5 |
|---|---|---:|---|
| QUOT | `314:028` | `0x182B11` | DOCOL |
| REMAINDER | `314:02A` | `0x182BAD` | DOCOL |
| GCD | `314:02C` | `0x182C49` | DOCOL |
| LCM | `314:02D` | `0x182CAF` | DOCOL |
| PSI | `0DE:004` | `0x1C0D1D` | DOCOL |
| GAMMA | `0DE:007` | `0x1C0DDC` | DOCOL |

此外 E3 名表包含 EQNLIB、MSOLVR2、SOLVEQN、MINEHUNT；E5 包含 MOLWT、
PERTBL、PTPROP、PERINFO。名字与入口存在不证明已在本轮运行这些功能。
原 `DISRPL.C:916` 的 `DoLib` 仅按长度跳过/输出库 hex，以上 hash/link
布局来自直接结构交叉验证，而非上游已提供的完整库解析器。

## 8. BUSCC 与字库（E07）

原 `OPCODES.C:1240–1251` 先消费 `80B` 三 nibbles，再由 `APPLE.C:379–472`
对 Q/2/P 扩展分派。selector 为 `I[3]+(I[4]<<4)`，普通已识别扩展总长
5 nibbles；未知 selector 回退总长 3。部分例外：`28` 为 6、`38` 为 8、
`7F` 为 6、`80–8A` 为 7。完整细节应以分支中的 PC 修改为准。

原 `DISASM.C:694–698` 只把 BUSCC 当三 nibble 指令，也未特判 Q 型 `81B1`。
因此不能直接用原反汇编器线性扫描全 ROM；扩展参数与 RPL token 都可能被误当
指令。静态 `80Bxx` 命中更不能当作执行过该 selector 的证据。

关键语义可从参考实现复用：`00` RPL2，`03/04` 压入 FALSE，`06/07` 内存
搬运，`08` 临时对象分配，`10` OFF/WKE，`29/2A` 屏幕 80/131，`40` 基础
配置，`42` Flash 数组直写，`80–8A` 64 位寄存器运算。
原版 `60/61` SD 操作为空，不能据函数存在声称 SD 已完整实现；ARM handler
实际语义属于另一个硬件固件样本的分析范围。

本轮重新校验 MiniFont 头 `0x0C0731`（prolog `026FE`、size `00607`）及
SYSTEM 8/7/6 三对象头、名称和高度。FONT8 的 A 行字节为
`0E 11 11 1F 11 11 11 00`。具体字模格式与历史真实 LCD 验证见
[字库提取说明](../reference/HP50G_SYSTEM_FONT_EXTRACTION.md)；本轮未新增 LCD 采集，
也未把静态字库存在写成实时显示验收。

## 9. 复现与后续边界（E08）

持久化的分析器使用 Python 标准库，输入只读，输出 JSON 到 stdout；先校验
精确 SHA-256 后才使用本样本固定地址。JSON 的地址值为十进制整数，
除 `cpu_address` / `entry_cpu_address` 外均按物理 nibble 解释：

```sh
python3 script/inspect_hp50g_rom.py emu48/hp4950emurom/rom.49g \
  > /tmp/mac50g-rom-analysis.json
```

输出包含各 bank 摘要、库头、全部名字/索引/link 落点、85 条元数据及相对入口
统计、常量、字库头和字符串位置。CRC 显式标记 `crc_verified=false`。
JSON 是可再生证据产物，不提交 ROM、运行状态或完整 ROM dump。

本轮局部反汇编复用了只读参考 `DISASM.C`（SHA-256
`fdef16e93975b626295a9333ace89c07202b9461232a25b72bd9ac166c9ab614`），
兼容桩已保存在 `script/rom-disasm/`，原参考源码不用修改：

```sh
mkdir -p /tmp/mac50g-rom-disasm-repro
cp 'emu48/e48sp67plus/emu 48 plus source/DISASM.C' \
  /tmp/mac50g-rom-disasm-repro/Disasm.c
clang -std=c11 -Wall -Wextra -Wno-unknown-pragmas -I script/rom-disasm \
  /tmp/mac50g-rom-disasm-repro/Disasm.c script/rom-disasm/main.c \
  -o /tmp/mac50g-rom-disasm-repro/disasm

# 初始配置、bank1续跳、RAM trampoline、两个共享入口
/tmp/mac50g-rom-disasm-repro/disasm emu48/hp4950emurom/rom.49g 14f 8
/tmp/mac50g-rom-disasm-repro/disasm emu48/hp4950emurom/rom.49g 26fe 8 40000
/tmp/mac50g-rom-disasm-repro/disasm emu48/hp4950emurom/rom.49g 519 13
/tmp/mac50g-rom-disasm-repro/disasm emu48/hp4950emurom/rom.49g 373e8 40 140000
/tmp/mac50g-rom-disasm-repro/disasm emu48/hp4950emurom/rom.49g 38b3f 40 140000
```

第三个参数为十进制条数，末参数为十六进制物理bank基址。先执行Python摘要校验，
再使用上述本样本地址。harness只读取输入，不执行ROM；不模拟MMU、不自动跟踪
换银行。左侧打印物理地址，而指令内目标仍为局部CPU地址；不能用作跨bank控制流
证明。工具会拒绝非法参数、非2MiB输入和越出本物理bank的线性解码。

验证启动测试的可复现命令（缓存转到可写目录）：

```sh
env CLANG_MODULE_CACHE_PATH=/tmp/mac50g-rom-clang-cache \
  SWIFTPM_MODULECACHE_OVERRIDE=/tmp/mac50g-rom-swift-cache \
  swift test --disable-sandbox --cache-path /tmp/mac50g-rom-spm-cache \
  --filter Emu48LegacyCoreTests.testRepositoryROMExecutesThroughInitialMemoryConfiguration
```

| 原始调查问题 | 状态 | 尚需证据 |
|---|---|---|
| 样本版本、编码、银行映射 | 已回答 | 仅适用于本摘要样本 |
| 复位前10步与初始配置 | 已回答 | 更长启动与最终 bank latch 轨迹 |
| RPL token、常量及算术入口类型 | 部分回答 | 深层函数、内存与异常控制流 |
| 符号表对齐、名字、元数 | 已结构验证 | 表消费者、两处理入口具体职责、尾标志 |
| 库名/名字hash/link与6个库命令 | 已结构验证 | CRC、间接表格式、无名槽语义 |
| 字库对象 | 已复核既有定位 | EQW 大字库与本轮实时显示 |
| CAS、求值精度、算法及错误路径 | 未完成 | 对象感知递归反编译与确定性差分执行 |
| 硬件 ARM 外设实现 | 不在本样本已证实范围 | 另行选择完整固件并绑定其证据 |

下一步最有价值的是沿 `314:02C` 的 GCD 对象做带银行状态的 RPL 调用图，
并用小整数、负数、零、超大整数输入获取确定性结果与分支差分；随后追踪符号表
的真实消费者。不能把本报告的结构覆盖描述为“全 ROM 已完整逆向”。
