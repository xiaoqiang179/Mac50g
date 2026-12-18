# HP82240B 内置打印机集成方案

最后更新：2026-07-30

## 1. 目标与结论

在 Mac50g 中集成一个原生 AppKit HP82240B 虚拟红外打印机，使当前 HP 50g/Q
模拟器可以通过真实的 LED Buffer/Redeye 输出路径打印文本和图形，并提供纸带查看、
走纸、清除、原始数据保存、图像导出、复制和系统打印工作流。

推荐采用**进程内直连**：先在 `Emu48LegacyCore` 中按 Emu48 参考实现解码 Redeye
半比特帧，再把已解码字节送入独立的无界面 HP82240B 协议和光栅核心。首版不通过
UDP 回环连接外部打印机进程，也不直接编译下载目录中的 MFC 工程。

```text
HP 50g ROM 写 LBR(0x1D)
        |
        v
Emu48LegacyCore Redeye 半比特解码、纠错、LSRQ/中断
        |
        v
带周期时间戳的打印字节队列
        |
        v
HP82240Core：ESC/字符集/图形协议 + 166 点宽光栅纸带
        |
        v
EmulatorSession：串行消费、持久化协调、不可变纸带更新
        |
        v
AppKit PrinterWindowController / PrinterPaperView
```

该功能归入项目阶段 6，并作为可独立验收的“阶段 6A：内置 HP82240B”实施。Redeye
核心切片可以在完整串口、UDP 和其他外设之前单独完成，但不能据此把整个阶段 6 标记
为完成。

## 2. 已确认的参考事实

用户放入 `emu48/HP82240B/` 的参考实现是 HP82240B 1.18 for Windows，版权归
Christoph Gießelink 等贡献者，使用 GPL-2.0-or-later。该许可与本项目当前的 GPL
路线兼容；任何机械移植文件仍须保留原始版权和许可声明，并更新根目录 `NOTICE.md`。

相关参考实现分为两层：

1. `emu48/e48sp67plus/emu 48 plus source/REDEYE.C`
   - 从 `LBR` 的 `LBO` 半比特输出识别 `000111` 起始模式。
   - 收集 24 个半比特，恢复 12 位 Redeye 帧。
   - 对最多两个遗漏位进行纠错，无法恢复时输出 `0x7F`。
   - 更新 `LSRQ`、`SoftInt` 和全局中断状态。
2. `emu48/HP82240B/Source/`
   - `Data.cpp`：HP82240B 字节协议、ESC 命令和打印模式状态机。
   - `Graph.cpp`：166 列、8 像素行高的纸带光栅化和换行行为。
   - `GraphFont.cpp`：HP82240A/B Roman-8 与 HP82240B ECMA-94 字模。
   - `Text.cpp`：参考程序的文本转写，仅用于辅助比对，不是准确纸带输出的事实来源。

HP82240B Windows 程序本身不解码红外信号，只接收 Emu48 已经解码好的字节。原版
Emu48 通过 UDP 5025 向外部进程发送每个打印字节。内置实现应保留相同的字节边界，
但以进程内队列替代默认 UDP 传输。

`Sources/Emu48LegacyCore/LegacyTimerIO.c` 的 `WriteIO` 已按上游 `MOPS.C` 恢复
`LCR(0x1C)`/`LBR(0x1D)`、`LSRQ` 和中断副作用，并通过独立 Redeye 状态机输出
带 cycle、纠错状态和遗漏位数的打印字节。该路径与音频 OUT 队列保持分离。

独立 `HP82240Core` 已按参考 `Data.cpp`、`Graph.cpp` 和 `GraphFont.cpp` 移植
HP82240B 协议与光栅核心：覆盖 Roman-8/ECMA-94、普通/双宽、下划线、图形数据、
166 列自动换行、有限自检、走纸、清除、电源、32768 行纸尽和原始流确定性重放。
核心只依赖 C++ 标准库，通过稳定 C ABI 暴露分块纸带列快照；下一切片从
`Emu48LegacyCore` 打印字节队列接入 worker 串行消费。

## 3. 首版范围

### 3.1 必须交付

- HP 50g/Q 的 `LBR`、Redeye 帧识别、纠错和 LSRQ/中断行为。
- HP82240B Roman-8、ECMA-94、普通/双宽、下划线和图形数据协议。
- 166 点宽单色纸带，保留参考实现最多 32768 打印行的纸尽行为。
- 电源开关、走纸、清除和自动滚动到底部。
- 打印原始字节流的打开、保存和自动恢复。
- 纸带 PNG/PDF 导出、剪贴板复制和 `NSPrintOperation` 系统打印。
- 自动测试、真实 ROM 人工验收、中文文档和许可归属。

### 3.2 首版明确不做

- 不移植 MFC 对话框、GDI、Windows Registry、INI 和消息循环。
- 不移植 `Comm.cpp`、`Serial.cpp`、`USB.cpp`、`Udp.cpp` 作为默认数据链路。
- 不在首版支持 HP82240A、HP82143A 或 Generic Serial 模式。
- 不把打印机纸带塞入计算器 CPU/MMU 状态快照。
- 不根据 PC、日志、像素数量或纸带 hash 推断用户可见文字。

localhost-only UDP 5025、串口、真实 USB、HP82240A 和 HP82143A 均作为阶段 6 的
后续独立切片；每项需要自己的安全边界和验收，不与 6A 混合提交。

## 4. 模块与所有权

### 4.1 `Emu48LegacyCore`：计算器侧 IR 硬件

该模块拥有计算器产生的半比特帧及其解码状态，职责包括：

- 在 `WriteIO` 写入 `LCR`/`LBR` 时对齐 Emu48 的寄存器掩码和副作用。
- 移植 `IrPrinter`、奇偶校验、纠错掩码和错误字符行为。
- 将每个已解码字节连同核心 cycle、纠错结果和错误状态写入有界队列。
- 队列溢出计数进入可观测外设状态，不能静默丢失。
- reset、ROM unload 和状态恢复时明确重置或恢复 Redeye 帧状态。

禁止从 `Emu48LegacyCore` 直接调用 AppKit、文件 API 或 C++ 打印机对象。Swift
继续只通过公开的 C ABI 访问核心。

建议公开结构和 API 形状如下，具体名称可在实现时按现有 ABI 风格调整：

```c
typedef struct HPEmu48LegacyPrinterByte {
    uint64_t cycles;
    uint8_t value;
    uint8_t decodeStatus;
    uint8_t missedBitCount;
    uint8_t reserved;
} HPEmu48LegacyPrinterByte;

size_t hpemu48_legacy_drain_printer_bytes(
    HPEmu48LegacyPrinterByte *bytes,
    size_t capacity
);
```

不使用跨语言回调：参考现有音频边沿队列，以 pull/drain API 保持 worker 串行执行、
测试确定性和生命周期清晰。

### 4.2 `HP82240Core`：无界面打印机协议核心

新增独立 SwiftPM C++ target，内部可以使用 C++ 容器，但公开头必须是
`extern "C"` 的稳定 C ABI。它不依赖 AppKit、Foundation、网络或文件系统。

机械移植范围：

- `Data.cpp` 中 `Reset`、`Advance`、`Selftest` 和 `Write82240` 的协议语义。
- `Graph.cpp` 中列写入、分隔列、字符、图形数据、换行和纸尽语义。
- `GraphFont.cpp` 中 HP82240B Roman-8 与 ECMA-94 字模。

建议核心能力包括：

- create/destroy、power on/off、reset、clear、advance。
- 批量输入已解码字节。
- 读取原始字节数量和内容，用于无损保存。
- 查询纸带宽度、有效高度、generation 和 dirty row 范围。
- 按指定行范围复制 1-bit 或 8-bit 光栅快照。
- 载入原始字节流后从初始状态确定性重放。

纸带应分块存储，避免新增一行时反复复制最大约 5.5MB 的整张位图。原始字节流是
可保存、可重放的事实来源，光栅是派生缓存。

### 4.3 `EmulatorSession`：宿主协调

`EmulatorSession` 已提升为 `AppDelegate` 的应用级共享所有权，并显式注入
`CalculatorWindowController` 与 `CalculatorViewController`；控制器不再自行创建或
停止会话。后续打印机窗口复用同一会话，应用退出和调试命令结束统一由
`AppDelegate` 停止 worker 与保存状态。

`Emu48Worker` 继续拥有核心执行队列，并已增加：

- 每个执行批次 drain 打印字节，顺序送入 worker 独占的 `HP82240Core`。
- 在 stop、保存、切换 ROM 前同步排空队列。
- 通过线程安全 mailbox 接收电源、走纸、清除和载入原始数据命令；已产生的
  Redeye 字节先于同轮 UI 命令应用。
- 仅在 generation、纠错/错误、丢弃或失败状态改变时，向主线程发布不可变的
  dirty-line 纸带快照；清除和原始流替换发布完整替换快照。

打印机协议解析和光栅化不在主线程执行；AppKit 视图不得访问 `Chipset`、C++ 容器或
可变纸带缓冲区。

### 4.4 AppKit 打印机窗口

已新增 `PrinterWindowController`、`PrinterViewController` 和 `PrinterPaperView`，
全部使用 AppKit。通过 `View` 菜单或 `⌘⇧P` 切换左侧打印机面板。弹出为独立窗口和
重新停靠时复用同一视图，保留纸带和显示模式。

当前已实现：

- 顶部切换纸带和文本，提供自动滚动，文本模式可显示行号。
- 下方为石墨色操作区，提供电源、进纸和清除，状态灯旁显示设备状态，悬停查看计数。
  点击透明导纸罩处的切刀与清除键使用同一确认框。底栏可调起系统打印、导出和共享。
- 中部 `NSScrollView`：显示白色热敏纸带和 166 点有效打印区域。
- 使用 Core Graphics 或 AppKit 绘制光栅，不移植 GDI bitmap。
- 为电源、走纸、清除和纸带视图提供辅助功能标签和键盘焦点行为。
- 主线程通过不可变 dirty-line 快照原子合并纸带；格式错误的快照不改变当前显示。

打开/保存原始 `.bin` 数据已通过 File 菜单和 `⌥⌘O`/`⌥⌘S` 接入；File 菜单还提供
PNG/PDF 导出与系统打印，Edit 菜单通过 `⌥⌘C` 复制纸带 PNG。

关闭窗口只隐藏视图，不销毁虚拟打印机或清空纸带。应用退出时由共享会话先停止核心、
排空打印字节，再保存计算器状态和打印机原始数据。

## 5. 协议语义基线

HP82240B 初始或重新上电后进入普通宽度、无下划线、Roman-8 状态。需要保持的参考
命令包括：

| 输入 | 行为 |
| --- | --- |
| `ESC 255` | 重置打印模式 |
| `ESC 254` | 执行一次有限自检输出 |
| `ESC 253` / `ESC 252` | 开启/关闭双宽字符 |
| `ESC 251` / `ESC 250` | 开启/关闭下划线 |
| `ESC 249` / `ESC 248` | 选择 ECMA-94/Roman-8 |
| `ESC 1...166` | 后续指定数量的字节作为图形列 |
| `0x04` 或 `0x0A` | 换行/走纸 |

行为细节：

- 走纸按钮通过同一输入管线插入 `0x04`，不直接修改光栅坐标。
- “清除”清空原始数据和纸带，但不重置当前字符模式，和参考程序一致。
- 电源关闭时停止接收；再次开启时重置打印模式但不隐式恢复被丢弃的数据。
- 纸尽后继续接收原始数据，但不增加可见光栅；是否在 UI 提示纸尽必须可观测。
- 参考手册说明部分后期计算器使用修改过的 ECMA-94 字符，参考模拟器并未覆盖所有
  重定义字符；此项应记录为上游兼容限制，不自行猜测字形。

## 6. 状态与文件格式

### 6.1 计算器状态

Redeye 的 `nFrame`、`dwData` 和 `nStart` 属于计算器设备状态。长期显式状态格式应增加
独立 `IRTX` 分块，至少保存：

- 最近的半比特移位数据。
- 当前帧计数和起始检测状态。
- 与 LCR/LBR/LSRQ 一致的必要寄存器状态。

打印字节队列不直接持久化；保存前应同步排空。恢复失败时不得提交部分 IRTX 状态。

### 6.2 打印机状态

虚拟打印机是独立外设，不按 ROM SHA-256 隔离，也不随打开新 ROM 自动清纸。当前已
维护一个应用级活动纸卷：

- 原始 `.bin` 字节流作为可交换格式，与 HP82240B 参考程序兼容。
- 自动恢复文件放在 `Application Support/Mac50g/Printer/ActiveRoll.bin`，由
  `PrinterStateStore` 原子写入。
- 恢复时从上电初始状态重放完整原始流，重建协议状态和光栅。
- 电源开关、窗口位置、自动滚动等偏好使用 `UserDefaults`，不混入原始数据。

后续如果引入用户可管理的多纸卷文档，再单独设计带版本、校验和元数据的容器格式；
不能改变 `.bin` 的原始字节语义。

## 7. 实施切片与提交边界

每个切片完成后必须更新 `docs/DEVELOPMENT_LOG.md`、保持项目可构建可测试，并创建
一个可独立回退的中文规约式提交。

1. `docs(printer): 记录 HP82240B 集成方案`
   - 本文、项目计划、迁移盘点、README 和开发日志。
2. **已完成：** `feat(core): 恢复 Redeye 打印字节解码`
   - `LCR/LBR`、纠错、LSRQ、中断、队列 C ABI 和核心单元测试。
3. **已完成：** `feat(printer): 移植 HP82240B 无界面协议核心`
   - C++ target、许可声明、字模、协议/光栅金丝雀测试。
4. **已完成：** `refactor(app): 共享模拟器与打印机会话`
   - 会话所有权注入和生命周期，不在同一提交引入窗口 UI。
5. **已完成：** `feat(printer): 接通核心打印数据管线`
   - worker drain、命令 mailbox、纸带更新和溢出诊断。
6. **已完成：** `feat(app): 增加 HP82240B AppKit 窗口`
   - 原生窗口、纸带视图、电源、走纸、清除和菜单验证。
7. **已完成：** `feat(printer): 持久化打印原始数据`
   - 自动恢复、打开/保存 `.bin`、损坏和失败不改变当前纸带测试。
8. **已完成：** `feat(printer): 支持纸带导出与系统打印`
   - PNG/PDF、剪贴板和 `NSPrintOperation`。
9. `test(printer): 完成真实 ROM 打印验收`
   - 记录人工操作、直接观察结果和仍未覆盖的硬件差异。

UDP、串口、USB、其他打印机型号各自使用后续独立提交。

## 8. 验证与验收

### 8.1 自动测试

Redeye 层：

- 合法半比特帧解出预期字节。
- 零遗漏、一个遗漏、两个遗漏和超过两个遗漏位。
- 起始模式前的噪声、相邻帧和 reset 中断半帧。
- `LBR` 只保留 `LBO`，`LCR` 掩码、LSRQ、SoftInt 和 Q 型行为与 Emu48 一致。
- 队列顺序、cycle 时间戳、排空、reset 和溢出计数。

打印机核心：

- Roman-8 和 ECMA-94 代表字符的逐列金丝雀。
- 双宽、下划线、分隔列、自动换行和 166 列边界。
- `ESC 1...166` 图形长度、跨批次输入和半截 ESC/图形序列。
- reset、自检、走纸、清除、电源和纸尽语义。
- 原始流保存/载入后，字节流和有效纸带像素完全一致。
- C ABI 空指针、容量不足和失败不改变当前状态。

宿主与 AppKit：

- worker drain 和 UI 命令 mailbox 的顺序及 stop 时排空。
- 纸带分块追加不会遗漏或重复行。
- 菜单 target/action、窗口保活、导出尺寸和打印分页。
- 可自动化的辅助功能标签与响应链验证。

### 8.2 真实 ROM 人工验收

由用户在真实 HP 50g ROM 中手动执行代表性的文本打印和图形/屏幕打印操作，直接
观察并确认：

- 打印机窗口出现与计算器操作对应的文字或图形。
- 字符模式、走纸、清除、电源关闭/开启行为正确。
- 保存原始数据、重新打开和导出结果与可见纸带一致。
- 计算器继续运行，打印不会阻塞键盘、LCD 或状态保存。

日志可以证明收到字节、纠错状态、队列溢出和纸带 generation，但不得用 PC、像素数
或 hash 代替对可见打印内容的确认。

### 8.3 阶段 6A 完成门槛

只有以下条件全部满足，才可把“内置 HP82240B”标为完成：

- HP 50g `LBR` 到 Redeye 解码、字节队列、协议核心和 AppKit 纸带形成真实闭环。
- 自动测试覆盖核心协议、光栅、持久化和宿主边界，完整测试与应用构建通过。
- 原始数据可无损往返，PNG/PDF/复制/系统打印至少通过各自定向验证。
- 用户完成人工可见内容验收，开发日志记录操作、观察和限制。
- 移植文件保留许可，`NOTICE.md` 和发布源码分发说明已更新。

## 9. 主要风险与控制

| 风险 | 控制方式 |
| --- | --- |
| 上游 `IrPrinter` 使用静态局部状态，当前快照不覆盖 | 改为明确可 reset/复制/恢复的设备状态，并规划 `IRTX` 分块 |
| 打印数据队列静默溢出导致纸带缺字 | 高频 drain、足够容量、丢弃计数和 UI/日志诊断 |
| 长纸带频繁整图复制造成卡顿 | 分块光栅、dirty row 更新、后台解析、主线程只绘制快照 |
| 把打印机绑定 ROM 状态导致意外清纸 | 打印机作为独立应用级外设和独立持久化域 |
| MFC/GDI/网络代码污染核心 | 只机械移植协议与字模；平台功能使用 AppKit/Core Graphics |
| 字符显示与后期计算器 ECMA 扩展不一致 | 以参考模拟器为基线并明确记录上游限制 |
| 第三方源码或资源被误提交 | `emu48/HP82240B/` 保持只读参考，只提交职责明确的移植文件和许可说明 |
