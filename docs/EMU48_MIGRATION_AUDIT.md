# Emu48 功能迁移盘点

最后更新：2026-12-22

## 1. 盘点目的与口径

本文按用户可见功能、模拟器设备行为和开发工具三个层面，盘点 Emu48 Plus 到
Mac50g 的迁移状态，并明确后续应继续迁移、应使用 macOS 原生能力重写，以及
可以不直接迁移的部分。

状态定义：

- **已完成：** 已进入实际应用运行路径，并有自动测试或真实 ROM/皮肤验收。
- **部分完成：** 已有底层实现或单一机型路径，但尚缺重要行为、宿主接线或验收。
- **未开始：** 当前应用和公开核心边界均未提供对应工作流。
- **不直接迁移：** 需求仍可能保留，但 Win32 实现不应复制到 macOS。

初次盘点以 `main` 的 `d98da18` 为已提交基线。2026-12-21 复核了机型范围、
状态迁移及 Plus SP68 增量。2026-12-22 根据开发记录更正快照、栈、音频与打印进度。
最新验证结果见[开发日志](DEVELOPMENT_LOG.md)。
未提交代码一律记为“进行中”。

## 2. 当前架构事实

当前 macOS 应用实际依赖 `Emu48LegacyCore` 和 `Mac50gHost`，并不依赖实验性的
`HPEmuCore`：

```text
Mac50g AppKit App
        |
        +-- Emu48LegacyCore  <- 当前真实运行核心
        +-- Mac50gHost      <- KML、状态文件等宿主能力

HPEmuCore                    <- 早期原生重写实验，仅由测试 target 使用
```

`Emu48LegacyCore` 已机械导入完整的 Emu48 `Opcodes`、`Fetch` 和 `Ops`，再以
macOS 可编译的内存、Timer、Flash、键盘和显示边界逐步替换平台依赖。相比重新在
`HPEmuCore` 逐条实现 Saturn opcode，这条路径已经成为可运行产品的事实基础。

后续只保留一条运行核心路线：以 `Emu48LegacyCore` 为行为来源，通过稳定 C ABI 封装
并逐步消除全局状态。`HPEmuCore` 已作为源码冻结的测试对照；不得继续增加 CPU、MMU、
IO、Flash 或设备实现。待现有对照价值被原版轨迹和固定回归替代后，应删除该 target，
或收敛为不包含重复实现的统一门面。

当前已新增同时链接两套内核的独立差分测试 target；它只把 `HPEmuCore` 用作既有行为
的冻结对照样本，不改变应用只运行 `Emu48LegacyCore` 的架构，也不授权继续扩展
双核心。新增差分覆盖必须通过 `Emu48LegacyCore` 观察边界、上游参考轨迹和测试断言
完成。

## 3. 功能迁移矩阵

| 功能域 | Emu48 能力 | Mac50g 当前状态 | 结论 |
| --- | --- | --- | --- |
| Saturn CPU | 完整取指、解码、执行、周期和中断边界 | 原版完整分派已进入实际运行核心，真实 HP 50g ROM 可执行 | 已完成主体，不再重复重写 |
| HP 50g MMU | ROM 银行、RAM、P0/P1/P2、BS、卡状态 | Q 型 ROM 视图、端口优先级、写保护、Bank-FF 和卡状态已接通 | 基本完成，需扩大差分测试 |
| Flash | Intel ID/CFI、编程、缓冲写、擦除、锁和挂起 | 50g v3 快照的 FSTA 块保存并恢复 WSM 瞬态，文档保存变更页 | 基本完成，待专项验证非默认 WSM 状态 |
| Timer 与中断 | Timer1/2、SRQ、WKE、关机、RTC | 确定性计数、中断、SHUTDOWN、Timer 唤醒、RTC 种入（含 10 分钟自动关机目标）与宿主睡眠/唤醒已实现；仍缺长时间时序测试 | 基本完成 |
| LCD | main/menu、header、annunciator、对比度、灰阶 | 131×80 单色帧、d0 header、对比度和 6 个 annunciator 已输出 | 基本完成；灰阶为 Win32 GDI 时序呈现细节，不直接迁移 |
| 键盘 | 矩阵、ON、鼠标、实体键、KML 映射 | 50g 的 51 键支持[自定义快捷键](KEYBOARD_SHORTCUTS.md)，48GX 的 49 键使用固定映射 | 两款均有输入回归，硬件布局未穷举 |
| KML | 皮肤资源、Include、Locale、脚本、缩放和宿主命令 | Q 型解析、绘制和输入主路径已通过 Calypso 2K/4K 验收 | 部分完成，宿主命令未全部接线 |
| 状态保存 | 完整 CHIPSET、端口、文档、备份和断点状态 | v3 核心快照、内嵌初始 ROM 的独立文档、Flash 差量、旧档导入、崩溃恢复 | 部分完成，显式备份和断点状态待实现 |
| 声音 | OUT 电平、BEEP2、波形输出和设备设置 | OUT/BEEP2 已接宿主音频，有活动指示、静音和音量设置 | 部分完成，输出设备切换待验证 |
| 原生应用 UI | 文档、编辑、视图、工具和设置菜单 | 从 ROM 新建计算器，打开和保存文档，最近打开、LCD 和键盘按机型恢复。KML 暂限开发回归 | 部分完成 |
| HP 对象与栈 | 对象导入导出、栈复制粘贴、RPL 对象处理 | 50g 有对象校验和栈读写接口，48GX 普通栈只读 | 部分完成，文件及剪贴板工作流待接入 |
| 卡镜像 | 48GX、48SX 的 Port 2 RAM 卡和 50g 的 Port 3 FAT16 镜像 | 已有 50g 内部存储和目录型 SD 卡，两个镜像工作流待实现 | 未开始 |
| 宏 | 录制、播放、停止、实时或固定速度 | 尚无 | 未开始 |
| 通信 | 串口、红外、UDP、红外打印 | 串口与 Redeye 发送队列均接入[内置打印机](#内置-hp-82240b)，已验证 50g ROM 纸带读回 | 部分完成，图文人工验收与通用通信待补 |
| 调试器 | 反汇编、断点、单步、跟踪、Profiler、寄存器/内存/RPL | 已有 20 Hz 只读寄存器与返回栈窗口；其余调试能力尚无 | 部分完成 |
| 多机型 | 50g、48GX、48SX 和 49G 共 4 款，使用 4 个 Model | 可运行 `Q/50` 与无外卡的 `G/0`。同窗口切换文档，键盘和显示按文档机型恢复 | 部分完成，已验证同窗口往返和坏档回滚 |

## 4. 已完成或可作为稳定基础的部分

### 4.1 CPU 和基本运行链路

- 原版 Saturn opcode 跳表已进入 `Emu48LegacyCore`，不再受早期 `HPEmuCore`
  只实现少量 opcode 的限制。
- 真实 ROM 已覆盖启动控制流、内存配置、Timer 分支、第一次 SHUTDOWN/WKE、键盘和
  LCD 输出。
- worker 在后台串行驱动核心，以 Q 型 6,045,696 或 G 型 2,015,232 cycles/s 做墙钟节流，并把不可变
  状态快照发布到主线程。

### 4.2 Q 型内存、Flash 和持久存储

- P0、P1、P2、BS、ROM 银行视图、卡存在/写保护和映射优先级已有回归测试。
- I28F160 已支持 array、ID、CFI、状态读取、byte program、buffered program、
  block/chip erase、suspend/resume 和锁状态语义。
- 用户文档以 UUID 区分实例，按基础 ROM SHA-256 和文件校验值验明内容，原子写入。
- 50g 文档保存初始 ROM、变更的 Flash 页和三个内部端口。旧按 ROM 摘要分组的存档可只读导入。

### 4.3 输入、显示和皮肤

- 完整 HP 50g 51 键矩阵已接通屏幕按键、实体键盘和 KML 矩阵输入。
- LCD 已合成 main、menu 和连续两页 d0 header，并输出对比度和 annunciator 状态。
- KML 支持 Windows-1252、Include、Locale、相对 ROM/Bitmap/Patch、透明色、Scale、
  Scancode、NoHold/Virtual、Map、Press/Release、IfFlag/IfPressed/IfMem 等行为。

## 5. 必须继续迁移的运行正确性

### 5.1 补齐 Q 型 Apple/Saturnator BUSCC

当前 `Sources/Emu48LegacyCore/Legacy/Apple.c` 只接入了启动和已命中路径的一部分。
原版中仍需按功能分组迁移并建立差分测试：

- **已完成：** `0x00`、`0x03`、`0x04` 的 RPL2/FALSE/DOFALSE；已恢复 D0 两级
  RPL 跳转、D.A 递减及下溢 carry、D1 压栈、Q 型 `FALSE=0x03AC0`、P/PCHANGED、
  C 高字段保持、PC/周期和 `Nread` CRC 副作用；BUSCC RPL2 与既有 `81B1`
  LOOP2 共同复用同一迁移实现。
- **已完成：** `0x06`、`0x07` 的 MOVEDOWN/MOVEUP；已覆盖超过单个 16-nibble
  缓冲区的分块、重叠区域复制方向、零长度、20 位地址回绕、动态 P 字段刷新、
  指针/状态副作用和不更新 CRC 的 `Npeek` 语义。
- **已完成：** `0x08` CREATETEMP；已迁移 Q 型 `TEMPTOP`、`RSKTOP`、`DSKTOP`、
  `AVMEM` 更新、返回栈重叠上移和对象 link 字段，保持 Apple 调用的 no-GC 边界；
  已覆盖正常/恰好容纳/零长度、空间不足、20 位最大请求、损坏布局、B/C 高字段保持、
  D0/D1、carry、PC/周期及不更新 CRC 的直接内存证据。
- **已完成：** `0x40` 基础内存配置；已复用 Legacy MemoryBus 的 `Reset/Config`
  恢复 Q 型 I/O `0x00100` 与 256KB P0 `0x80000` 配置，验证旧 P1 解映射、P0
  backing 保持、C/carry 保持、P/PCHANGED 和完整指令消费。
- **已完成：** `0x42` Flash 写辅助；移植 `FlashROMAddr` 线性地址解码与绕开 WSM
  的数组直写，覆盖源/目标 nibble、剩余容量截断、D0/D1 推进、carry 与 PC/周期消费。
- **已完成：** `0x56` OUTBYT；置 LA6 Transmitting annunciator、发送 A 低字节到
  宿主网络队列（UDP 属 P3，尚未接线）、`P=0`、carry 与完整指令消费。
- **已完成：** `0x80`～`0x8A` 寄存器间 64 位移动、加减乘除、取模、取反、
  移位和异或；已覆盖 W、窄字段、WP/P=15、F1 回退、寄存器别名和完整指令消费。
- **已完成：** `F1`～`F7` 用户字段；与参考一致，字段 `8..14` 解码回退整 W、编码
  写整 W，`0x7F` SETFLDn 设 carry 并消费指令；参考中 `w.fld[]` 用户掩码本身未启用，
  故无额外字段状态可迁移。

上述已完成项以 Plus SP67 为对照。KEYDN、doslow、native、remote、data-streamer、
ARM 等兼容 no-op 保留参考指令消费长度和状态副作用。Plus SP68 已实现 SD 选择器，
并改动部分 BUSCC 和 `81B8`～`81BE`。这些差异按[多机型计划](MODEL_EXPANSION_PLAN.md#如何判定能力对齐)
在 50g 上单独验收。

为避免把上游 C 未定义行为带进 macOS 宿主，64 位 ALU 对非法边界固定如下：除数为零
时消费完整指令但保持目标寄存器和 carry 不变；逻辑移位计数大于等于 64 时结果为零；
二补数取负使用无符号模 2^64 运算。若以后取得 Saturnator 二进制的直接轨迹证据，
再以证据修订这些边界，不依赖编译器或 CPU 的偶然结果。

### 5.2 完成稳定、可升级的精确状态格式

**已完成（v3）：** 快照已改为显式小端分块，每块 `tag(4)+version(4)+length(4)`，版本号 3：

```text
Envelope
  CORE  CPU 寄存器、PC、返回栈、周期、中断状态
  MMU   IOC/P0/BS/P1/P2 配置、Bank-FF、卡状态
  IORE  IORam
  TIMR  T1/T2、phase/remainder、running
  DISP  显示寄存器、d0 header、contrast
  FSTA  Flash WSM 瞬态和锁状态
  STOR  Flash、P0、P1、P2 内容
```

- 已消除 `sizeof(CHIPSET)` 对 ABI/对齐/结构变更的绑定；Timer1 phase、Timer2 cycle
  remainder 与 Flash WSM 瞬态均纳入持久化并在恢复时回填。
- 恢复先逐块解析到临时缓冲并全量校验，全部成功后再事务式提交。损坏或未知版本快照
  被拒绝且不污染运行中机器。记录 0136 已接入 v2 迁移。旧 v2/v3 只按 `Q/50` 读取。
  48GX v3 校验 G 型头和端口尺寸，STOR 只有 P0/P1，无 FSTA 和可写 ROM。
- 音频边沿队列、宿主运行节奏、窗口位置等宿主字段不进入核心状态块。

剩余：FSTA 的往返由字节级相等与默认态路径覆盖，尚未用非默认 WSM 状态做显式断言。

### 5.3 运行生命周期、显示和声音

- **已知遗留（待修）：** fresh memory（空 RAM）冷启动后选择 **YES 恢复** 会卡在
  Recovering Memory 慢扫描（热点 ROM `0x2D9D~0x3142`，1.69 亿条指令后空白 shutdown）。
  记录 0128 只修复了 LCR 伪中断（热点 `0xF/0x1C/0x23`）那一个中断源，且只验证过
  “已初始化内存恢复”，未覆盖“空 RAM + YES”场景。逐项对照 Emu48 参考（BUSCC/RPL/Timer/
  MMU/中断/cards_status）均一致，剩余卡住点需用 worker 真实运行路径进一步定位其等待的
  中断/条件。**临时规避：冷启动提示选 NO（快路径）。**
- **已完成：** 监听 macOS `NSWorkspace.didWakeNotification`，唤醒后让 worker
  重设墙钟节流基准（`pacingCycles`/`pacingHostStart`/`idleHostTime`），避免将睡眠
  时长计入本次执行预算。
- **已完成：** 移植 Emu48 `TIMER.C` 的 `SetHP48Time` 到 `LegacyRTC`，把主机本地墙钟种入
  Port0 时钟块（13 时间 + 4 Kermit CRC + 13 自动关机 + 哨兵），使 `DATE`/`TIME`/`CLKADJ`
  与 10 分钟自动关机获得有效时钟源。按记录 0151，仅全新内存与显式重置时种入，
  恢复快照和宿主唤醒时保留 Port0。
- 剩余：长时间时序测试（跨天/时区/夏令时/长时间漂移），以及真实 ROM 下 `DATE`/`TIME`
  可见内容的目视验收。
- **灰阶：不直接迁移。** 调查确认 Emu48 的灰阶是 Win32 GDI 呈现细节：`DIBPIXEL4` 对静态
  1 位显存做 4 帧时序累积 + 调色板映射，逐像素灰阶来自 ROM 按主机时间 VBL 计数器
  （`GetLineCounterGray` 的 QueryPerformanceCounter 时间基）抖动的结果，并非核心设备
  行为。当前 131×80 单色帧已功能等价；对比度已由 `contrast` 输出。若将来要复现灰阶，
  需另设宿主时间基与 ROM 侧抖动验证，不复制 Win32 定时器。
- OUT/BEEP2 边沿已接入[宿主音频输出](../Sources/Mac50g/BeeperAudioOutput.swift)。
  设备切换、欠载及各机型实际听测仍需核对。周期性恢复见下节。

## 6. 需要新增的用户工作流

### 6.1 文档、备份和最近文件

- 已接入新建、打开、保存、另存为、关闭前确认、最近文档、启动恢复和损坏状态诊断。
- [独立存档](MODEL_EXPANSION_PLAN.md#计算器存档)内嵌用户提供的 ROM。周期性恢复副本与原存档分开写入。
- 待实现显式 Save Backup、Restore Backup、Delete Backup。

### 6.2 对象、栈、剪贴板和拖放

- HP48/49 对象头识别、Load Object、Save Object。
- 50g 已接入对象大小、栈深度、按层读取、无 GC 分配及 Push/Replace。导入仍需接入回收重试。
- Copy Stack、Paste Stack、Copy Screen。
- Finder 拖入对象、ROM、KML、状态文件和卡镜像；按类型路由并给出错误诊断。

### 6.3 卡镜像和宏

- 48GX 和 48SX 的外部 Port 2 RAM 卡镜像挂载、卸载、共享、只读和 CRC 校验。
- 仅 50g 提供 Port 3 FAT16 镜像创建、挂载、文件操作及随文档恢复。
- 键盘宏录制、播放、停止，以及真实时间/固定间隔速度设置。
- KML `MenuItem`/`SysItem` 目前只有回调边界，应在相应宿主命令存在后逐项接入。

### 6.4 设置与输出

- 50g 与 48GX 均提供通用和音频设置，键盘设置仅向 50g 开放。皮肤仅保留开发入口。
- 截图、复制屏幕和打印；KML `Print` 等 token 需要映射到实际宿主能力。
- 使用 `NSDocumentController`、`UserDefaults`、`NSPasteboard`、拖放 API 和系统打印
  面板实现，不复制 Windows Registry 和消息循环。

## 7. 通信和调试器

### 7.1 通信与外设

- 通用串口、红外收发与回环仍需单独验收，覆盖 baud、break、TX/RX 和 USRQ。
- UDP 传输或面向现代环境的网络后端。
- 低电池输入应设计成可配置的模拟硬件状态；是否跟随 Mac 电池需要单独产品决策。

#### 内置 HP 82240B

**50g 打印走串口 UART 的 `TBR`。** 记录 0130 更正了早期红外假设。48 系兼容路径使用
`LCR/LBR`，由 Redeye 解码半比特帧、纠正最多两个遗漏位并更新 `LSRQ` 和中断。
两路分别使用有界队列。[worker 打印管线](../Sources/Mac50gHost/HP82240PrinterPipeline.swift)
依次排空队列，向无界面的 `HP82240Core` 送入字节，通过不可变快照发布更新行和丢弃、纠错诊断。

协议对照 `HP82240B/Source/Data.cpp` 的 `Write82240` 和 `Graph.cpp`。纸带宽 166 点，
上电默认 Roman-8、普通字宽、无下划线。下表的 ESC 参数为十进制。

| 输入 | 行为 |
| --- | --- |
| `ESC 255`、`ESC 254` | 重置打印模式、执行一次自检 |
| `ESC 253/252`、`ESC 251/250` | 开启或关闭双宽、下划线 |
| `ESC 249/248` | 选择 ECMA-94 或 Roman-8 |
| `ESC n`，`1 ≤ n ≤ 166` | 接下来的 n 字节逐列绘图，允许跨批次 |
| `0x04`、`0x0A` | 在普通文本模式下走纸 |

通过“显示”菜单或 `⌘⇧P` 收放主窗口左侧的[打印机面板](../README_ZH.md#工作区)。
[活动纸卷](../Sources/Mac50gHost/PrinterStateStore.swift)独立于计算器存档，按原始字节流保存和重放。
支持打开与保存 `.bin`、导出 PNG 和分页 PDF、复制纸带及系统打印。

记录 0240 在隔离的真实 50g ROM 上读到了 PRST 文本，打印屏幕后也读到图形行计数。
计数无法证明图像内容。阶段 6A 仍需用户直接确认代表性文字和图形，并验证走纸、清除、
重开原始流和导出结果，分别记录各机型的覆盖范围。

### 7.2 调试器和专家工具

- 已实现第一项原生工具窗口：通过扩展后的只读 C ABI 快照实时展示 Emu48 调试器的
  22 个寄存器/状态项，以及 8 槽 20 位返回栈；窗口不直接访问全局 `Chipset`。
- Run、Break、Run to Cursor、Step Into/Over/Out。
- 代码、寄存器、MMU、内存、栈、RPL 对象和杂项状态视图。
- 普通、NOP3、CODE Object、RPL 断点，以及断点持久化。
- 反汇编器的 HP/Class mnemonic、符号文件和地址查找。
- Last Instructions、trace、Profiler、write-only register 和中断信息。
- 内存查找、导入、导出及物理/逻辑映射切换。

这些工具应通过新的只读快照和受控调试命令 C ABI 工作，AppKit 窗口不得直接访问
全局 `Chipset`。

## 8. 其他机型

标准版 SP68 的 Model 为 `6AEGSX`，Plus SP67 与 SP68 均为 `26AEGPQSX`。
上游共列出 12 款机型。Mac50g 只对齐下表的 4 款，具体配置见[机型矩阵](MODEL_EXPANSION_PLAN.md#机型和版本)。

| 硬件与产品范围 | 当前运行证据 | 下一项验收 |
| --- | --- | --- |
| `Q/50` 50g | 默认启动，KML 校验 Class 50，2.15 实测运算、保存和重开 | 旧存档迁移和同窗口换机回归 |
| `G` 48GX | 修订版 R 无外卡冷启动，49 键原生面板和 Real 48GX KML 均已运行，64 行 LCD、加法、开关机和存档恢复已验证 | 完整指令参考轨迹、换机回滚、RAM 卡换页与 48 系对象 |
| `S` 48SX | 未开放 | 配置和映射顺序、卡状态位、外卡容量限制与 RTC 偏移 |
| `X` 49G | 未开放 | 分页 ROM、Flash、49 系对象及与 50g 的存档隔离 |

以下 8 款只作上游参考，均排除在实现和验收范围外。

- 48gII 硬件修订 1（`2`）和 49g+（`Q`，Class 可省略）。导入 KML 时须区分后者与 `Q/50`。
- 38G（`A`、`6`）、39G 和 40G（`E`）、39g+、39gs 和 40gs（`P`）。Emu48+ 的
  `EMU48.C` 和 `KML.C` 对这六款禁用了宿主栈和对象拖放。

## 9. 不直接迁移的 Win32 实现

以下文件承载的需求可能保留，但实现应由 macOS 框架替换：

| Win32 实现 | macOS 处理方式 |
| --- | --- |
| GDI bitmap、窗口消息、资源对话框 | AppKit/Core Graphics |
| `waveOut`、声音设备枚举 | CoreAudio/AVAudioEngine |
| Registry、私有 INI、Win32 MRU | `UserDefaults`、`NSDocumentController` |
| Win32 COM port | 独立串口后端或 POSIX I/O |
| 自带 BMP/PNG/GIF 解码 | `NSImage`/ImageIO |
| Win32 文件映射和对话框 | `Data`/mmap、`NSOpenPanel`/`NSSavePanel` |
| DDE、`EMU48DLL`、`DEBUGDLL` | 默认不迁移；有明确兼容需求时另设原生自动化 API |

DDE 和 Windows DLL 嵌入不是计算器兼容性的必要组成部分。若未来需要自动化，优先
设计 CLI、URL Scheme、XPC 或明确版本的本地协议。

## 10. 建议实施顺序

按[模拟器分册的当前工作](EMULATOR_PLAN.md#9-当前工作)推进。内核优先补足 BUSCC、MMU 和指令轨迹差分，
覆盖非默认 Flash 状态、冷启动恢复与长时间计时。工作流按阶段 5A～5E 验收，通信和调试器
按阶段 6、7 验收。多机型扩展与共用功能并行，按[后续批次](MODEL_EXPANSION_PLAN.md#后续批次)
先补齐 48GX 外卡与对象，再依次验收 48SX、49G。

任何项目只有进入实际 AppKit 菜单/响应链或稳定 C ABI，并通过对应自动测试或真实
样本验收后，才能从“部分完成”改为“已完成”。
