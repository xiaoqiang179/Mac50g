# Mac50g 开发日志归档 · 0130–0212

> 2026 年 8 月至 11 月的历史记录。进度和待办仅反映记录当时的情况。见[归档目录](README.md)。

## 2026-08-15 — 记录 0130 — 接通 HP50g 串口打印发送路径

目的：

- 修复“一执行打印就死机”问题。HP50g 无红外口，打印走串口 UART，而内核只实现了
  Redeye（`LCR/LBR`）路径，`0x10–0x17` 串口寄存器落入默认分支从不更新发送状态位
  `TBF`/`TBZ`，ROM 打印驱动轮询这些位永远等不到变化而忙等卡死。

实现：

- 新增 `Sources/Emu48LegacyCore/LegacySerial.c/.h`：按 Emu48 `MOPS.C`/`SERIAL.C`
  移植串口发送侧，含容量 256 的有界字节队列、掉字节计数、`USRQ`（`SRQ1.USRQ`）
  计算、`hpemu48_legacy_serial_transmit`（写 `TBR` 后同步重建字节入队并清
  `TBF`/`TBZ`，对齐无真实 COM 口的同步瞬态）。
- `LegacyTimerIO.c` 的 `ReadIO`/`WriteIO` 新增 `BAUD`、`IOC`、`RCS`、`TCS`、
  `CRER`、`RBR`（只读）、`TBR` 的 case，并在 `WriteIO` 末尾按 `tbrWritten` 标志
  触发发送 flush；`IOC` 写 `SON=0` 时清空串口寄存器。
- `Emu48LegacyCore.h` 新增 `HPEmu48LegacySerialByte`（16 字节）、
  `HPEmu48LegacySerialTransportState`（24 字节）与 `drain/copy` C ABI。
- 复位集成：`hpemu48_legacy_probe_reset` 与 `hpemu48_legacy_restore_storage_snapshot`
  均调用 `hpemu48_legacy_serial_reset`，与 Redeye 队列一致丢弃未入快照的串口字节。
- `HP82240PrinterPipeline.swift` 新增 `drainSerialBytes()`，把串口字节与 Redeye
  字节一并写入 `hp82240_printer_write_bytes`；快照与发布键新增 `serialQueuedByteCount`
  /`serialDroppedByteCount`，并补充 `[PRINTER-SERIAL]` 日志。

验证：

- `swift build --disable-sandbox` 通过。
- 新增 `LegacySerialTests`（8 项：ABI 布局、TBR 发送、SON 门控、IOC 清零、ETBE
  中断、队列溢出、复位清空、RCS/CRER 语义）与 `HP82240PrinterPipelineTests`
  `testSerialBytesFlowIntoPrinterCore` 均通过。
- 全量 `swift test --disable-sandbox` 通过：212 项 XCTest 与 5 项 Swift Testing，
  0 失败。
- `./script/build_and_run.sh --verify` 因沙箱外启动授权限制未能执行（`swift build`
  未加 `--disable-sandbox` 时 `sandbox-exec` 被拒），改为以 `swift build --disable-sandbox`
  与 `swift test --disable-sandbox` 作为本记录构建/测试证据。

结果与限制：

- 串口发送路径已接通打印机核心，理论上 HP50g 打印不再死机并能出纸带。
- 仍须在可启动 AppKit bundle 的环境对真实 ROM 执行 `PRLCD`，以非空 `.bin` 与可见
  `.png` 纸带作为阶段 6A 最终证据；若实测 ROM 仍写 `LBR`，则需回退评估 Redeye 与
  串口并存策略，不删除已测试的 Redeye 路径。

## 2026-08-15 — 记录 0131 — 迁移 BUSCC 0x42 Flash 写辅助

目的：

- 补齐 `EMU48_MIGRATION_AUDIT.md` §5.1 中仍缺的 BUSCC `0x42`（写 Flash），使 HP 50g
  OS 更新/写 ROM 路径不再落入 `o80BExt` 的 `default: w.pc -= 2`（未消费指令而原地
  死循环）。

实现：

- `Sources/Emu48LegacyCore/LegacyFlash.h/.c` 新增三个数组直写边界：
  - `hpemu48_legacy_flash_linear_address(DWORD)`：机械移植 Emu48 `FlashROMAddr()`，
    按 `Bank_FF>>1` 六位锁存与 A21–A18 选择位解码线性 nibble 地址。
  - `hpemu48_legacy_flash_nibble_count()`：暴露当前 Flash nibble 容量。
  - `hpemu48_legacy_flash_write_array_nibbles(DWORD, const BYTE*, UINT)`：绕开写状态机
    直接写 nibble 数组，等价参考 `pbyRom[dwAddr++] = ...`，并按容量截断。
- `Sources/Emu48LegacyCore/Legacy/Apple.c` 移植 `o80B24()` 并在 `o80BExt` 增加
  `case 0x42`：`nibbleCount = Npack(C,5)*2`；按剩余 Flash 截断；`Npeek` 从 `D0` 读源、
  直写数组；`D0/D1 += nibbleCount`；`carry = FALSE`。对 `linearAddress >= romSize`
  的非法情况用有符号安全比较消除上游无符号下溢 UB，正常路径与参考一致。
- `Tests/Emu48LegacyCoreTests/Emu48LegacyCoreTests.swift` 新增两项：基本拷贝
  （源 nibble、目标 nibble、D0/D1 推进、carry、PC+5、cycles+6）与剩余容量截断。

验证：

- `swift test --disable-sandbox --filter 'Emu48LegacyCoreTests/testAppleBUSCCFlashWrite'`
  通过：2 项，0 失败。
- 全量 `swift test --disable-sandbox` 通过：214 项 XCTest 与 5 项 Swift Testing，0 失败。
- `codegraph sync .` 已同步 4 个改动文件。

结果与限制：

- Flash 直写已进入真实运行核心，可被 ROM 的写 ROM 路径命中；`0x42` 只写数组不改变 WSM
  状态，与参考一致。
- 下一步迁移 BUSCC `0x56` OUTBYT（含宿主网络发送边界），并补 `F1–F7` 失败边界回归。

## 2026-08-15 — 记录 0132 — 迁移 BUSCC 0x56 OUTBYT

目的：

- 补齐 `EMU48_MIGRATION_AUDIT.md` §5.1 中仍缺的 BUSCC `0x56`（OUTBYT），使 Saturnator
  网络字节发送不再落入 `o80BExt` 的未消费回退。UDP 传输本身属 P3，本切片只接通无界面
  队列边界。

实现：

- 新增 `Sources/Emu48LegacyCore/LegacyNet.c/.h`：仿 `LegacySerial` 的有界字节队列
  （容量 256、掉字节计数、`drain/copy/reset`），承载参考 `SendByteUdp()` 的宿主边界。
- `Sources/Emu48LegacyCore/include/Emu48LegacyCore.h` 新增 `HPEmu48LegacyNetByte`
  （16 字节）、`HPEmu48LegacyNetTransportState`（16 字节）及
  `hpemu48_legacy_drain_net_bytes/copy_net_transport_state` ABI。
- `Sources/Emu48LegacyCore/Legacy/Apple.c` 移植 `o80B65()` 并在 `o80BExt` 增加
  `case 0x56`：置 `ANNCTRL+1 |= 0x02`（LA6 Transmitting annunciator）、
  `hpemu48_legacy_net_transmit((BYTE)Npack(A,2))`、`P=0 + PCHANGED`、`carry=FALSE`。
  参考经 `WriteIO` 写 annunciator，当前核从 IORam 惰性派生 annunciator，故寄存器直写
  等价。
- `hpemu48_legacy_probe_reset` 与 `hpemu48_legacy_restore_storage_snapshot` 均接入
  `hpemu48_legacy_net_reset`，与 Redeye/串口队列一致丢弃未入快照的字节。

验证：

- `swift test --disable-sandbox --filter LegacyNetTests` 通过：4 项，0 失败；覆盖 ABI
  布局、OUTBYT 字节值/P/annunciator/carry、队列溢出丢最旧、复位清空。
- 全量 `swift test --disable-sandbox` 通过：218 项 XCTest 与 5 项 Swift Testing，0 失败。

结果与限制：

- OUTBYT 已消费指令并落到宿主网络队列边界，宿主侧尚未接线 UDP（P3）；annunciator 的
  Transmitting 位已按参考置位。
- 下一步补 `F1–F7` 用户字段失败边界回归并更正迁移盘点，然后进入版本化状态格式。

## 2026-08-15 — 记录 0133 — 补齐 F1–F7 用户字段回归并更正盘点

目的：

- 用回归测试锁定 BUSCC `F1–F7`（字段 `8..14`）的整 W 回退语义，并把
  `EMU48_MIGRATION_AUDIT.md` §5.1 中已迁移的 `0x42`、`0x56`、`F1–F7` 从“待迁移”
  更正为“已完成”。

实现：

- `Tests/Emu48LegacyCoreTests/Emu48LegacyCoreTests.swift` 新增
  `testAppleBUSCCUserFieldsFallBackToFullWord`，遍历字段 `8..14` 断言 `A=B` 时
  源寄存器按整 W 读取、目标寄存器按整 W 写入，与参考 `DecodeReg64`/`EncodeReg64`
  的 W 回退一致；`0x7F` SETFLDn 失败边界已由既有
  `testAppleBUSCCReportsMissingSDCardAndSetFieldFailure` 覆盖。
- `docs/EMU48_MIGRATION_AUDIT.md` 将 `0x42`、`0x56`、`F1–F7` 标记为已完成并补充
  说明，更新“最后更新”日期。

验证：

- `swift test --disable-sandbox --filter 'Emu48LegacyCoreTests/testAppleBUSCCUserFieldsFallBackToFullWord'`
  通过：1 项，0 失败。

结果与限制：

- BUSCC 除上游明确 no-op 的 KEYDN/doslow/native/remote/data-streamer/ARM 及未启用的
  `0x41/0x43`（擦/格式化 Flash bank）外，Q 型已命中路径均已有实现或测试；下一步进入
  版本化分块状态格式。

## 2026-08-15 — 记录 0134 — 状态快照升级为版本化分块格式

目的：

- 消除 `sizeof(CHIPSET)` 裸结构 memcpy 对 ABI/对齐/结构变更的绑定，并把 Timer1 phase、
  Timer2 cycle remainder 与 Flash WSM 瞬态纳入持久化，恢复前全量校验、事务式提交。

实现：

- `Sources/Emu48LegacyCore/LegacyMemoryBus.c` 把快照 payload 从裸 `CHIPSET` memcpy 改为
  七个显式小端分块，版本号 2→3，每块头 `tag(4)+version(4)+length(4)`：
  `CORE`(239) 寄存器/PC/D0/D1/返回栈/周期/中断/键盘、`MMU `(43) 模块配置/Bank-FF/卡状态、
  `IORE`(64) `IORam`、`TIMR`(18) t1/t2/phase/remainder/running、`DISP`(8239) 显示寄存器
  与 d0 header 内存、`FSTA`(53) Flash WSM 瞬态与锁、`STOR`(变长) Flash/P0/P1/P2 内容。
  未知块按版本/length 跳过以支持前向兼容；恢复先逐块解析到临时缓冲并全量校验（块版本、
  长度、字段范围、nibble 有效性、七块齐备），全部成功后一次性交换，失败不触碰现有机器。
- `Sources/Emu48LegacyCore/LegacyFlash.h/.c` 新增 `HPEmu48LegacyFlashWSMState` 与
  `hpemu48_legacy_flash_copy_wsm_state/restore_wsm_state`，把写状态机瞬态（读写状态、
  status/extendedStatus、写缓冲/锁）纳入 FSTA 块。
- `Sources/Emu48LegacyCore/LegacyTimerIO.c` 新增
  `hpemu48_legacy_timers_copy_phase_state/restore_phase_state`，恢复时对 phase/remainder
  做阈值取模归一化并把 `gTimerLastCycles` 重基到 `Chipset.cycles`。
- 恢复路径在 `flash_init` 后回填 WSM、在 `timers_resume_from_snapshot` 后回填 phase。
- `Tests/Emu48LegacyCoreTests/LegacyStorageSnapshotTests.swift` 更新 v3 偏移与版本断言，
  新增 Timer phase/remainder 跨重载往返测试；v2 旧快照因版本不匹配被核心拒绝，宿主沿用
  “不可恢复→全新内存”路径并在下次保存时以 v3 覆盖（宿主 envelope 与 checksum 不变）。

验证：

- `swift test --disable-sandbox --filter LegacyStorageSnapshotTests` 通过：5 项，0 失败。
- 全量 `swift test --disable-sandbox` 通过：220 项 XCTest 与 5 项 Swift Testing，0 失败。

结果与限制：

- 状态格式不再绑定编译器 ABI，Timer 相位与 Flash WSM 瞬态可跨进程精确恢复；损坏/旧版本
  快照被事务式拒绝且不污染运行中机器。
- FSTA 的往返由字节级相等与默认态路径覆盖，尚未用非默认 WSM 状态（如擦除/挂起进行中）
  做显式断言；后续进入显示灰阶阶段。

## 2026-08-15 — 记录 0135 — 灰阶裁定与崩溃安全自动保存

目的：

- 就灰阶给出迁移裁定，并接通“周期自动保存 + 原子写 + 启动重放”的崩溃安全恢复路径。

实现：

- 灰阶裁定为“不直接迁移”：调查 `DISPLAY.C` 确认 Emu48 灰阶是 Win32 GDI 呈现细节
  （`DIBPIXEL4` 对静态 1 位显存做 4 帧时序累积 + 调色板映射，逐像素灰阶来自 ROM 按主机
  时间 VBL 计数器 `GetLineCounterGray` 抖动），非核心设备行为；当前 131×80 单色帧功能
  等价、对比度已输出。同步更正 `EMU48_MIGRATION_AUDIT.md` §3 与 §5.3。
- `Sources/Mac50g/Settings/AppSettings.swift` 新增 `autosaveInterval`（秒，默认 60，
  0 关闭，持久化到 UserDefaults 并即时通知）。
- `Sources/Mac50g/EmulatorSession.swift` 新增主线程 `autosaveTimer`：`loadPackedROM`
  成功后按间隔调度 `saveMachineState()`，`stop()` 先失效定时器再做最终保存；配合既有
  `MachineStateStore` 的 ROM SHA-256 隔离、checksum 与原子写，崩溃最多丢失一个间隔的
  进度，下次启动重放最近一次快照，正常退出保存不与之混用。

验证：

- `swift build --disable-sandbox` 通过。
- 全量 `swift test --disable-sandbox` 通过：220 项 XCTest 与 5 项 Swift Testing，0 失败。

结果与限制：

- 崩溃安全恢复形成“运行中周期快照、退出原子落盘、启动重放最近快照”闭环。
- 仍缺系统 sleep/wake 挂起墙钟节流与 RTC/系统时间语义（宿主侧，非内核层），以及宿主
  崩溃标记的显式“上次异常退出”诊断；灰阶如需复现须另设宿主时间基与 ROM 侧抖动验证。

## 2026-08-15 — 记录 0136 — 修复状态快照 v2→v3 迁移

目的：

- 定位并修复运行时“突然卡住”的回归：v3 状态格式未兼容旧 v2 快照，导致用户旧状态被拒、
  被迫冷启动并卡在 Recovering Memory。

诊断：

- 日志显示 `machine state rejected status=1`（旧 v2 快照被 v3 核心拒绝），应用回退到
  fresh memory，进入 Recovering Memory 恢复扫描；扫描异常缓慢（1.69 亿条指令、135 秒），
  最终 shutdown 且屏幕空白（`lcdInk=0`、`pc=0x21173`）。热点 PC 集中在 ROM
  `0x2D9D~0x3142`，与 0128 已修复的 LCR 伪中断热点 `0xF/0x1C/0x23` 不同，属另一个
  未修复的慢扫描点（DEVELOPMENT_LOG 0127/0128 只修复了部分）。
- 根因是 v3 状态格式（记录 0134）未提供 v2 迁移；我的内核改动不影响 fresh memory 的
  CPU 执行路径，慢扫描是此前被“有效状态文件直接恢复”掩盖的隐藏缺陷。

实现：

- `Sources/Emu48LegacyCore/LegacyMemoryBus.c` 新增
  `hpemu48_legacy_restore_v2_snapshot`，并在 `hpemu48_legacy_restore_storage_snapshot`
  开头按 `version == 2` 分派：v2 为 header + 裸 `CHIPSET` + 打包 Flash/P0/P1/P2，Timer
  phase/remainder 与 Flash WSM 瞬态回落到复位默认（v2 未持久化这些字段）。
- `Tests/Emu48LegacyCoreTests/LegacyStorageSnapshotTests.swift` 新增构造合法 v2 快照的
  迁移测试（裸 CHIPSET 按 `sizeof(CHIPSET)=8696` 构造，仅 type/端口大小有效）。

验证：

- `swift test --disable-sandbox --filter LegacyStorageSnapshotTests` 通过：6 项，0 失败。
- 全量 `swift test --disable-sandbox` 通过：221 项 XCTest 与 5 项 Swift Testing，0 失败。

结果与限制：

- 旧 v2 快照现在可被 v3 核心读取，不再触发“状态被拒→冷启动→Recovering Memory 卡住”。
- 已知遗留：本次卡住期间 autosave 已把“空白状态”覆盖保存为 v3，用户 8/15 02:19 的旧
  状态文件已被覆盖（数据丢失，可尝试 Time Machine 或 `.stuck-backup` 备份）。
  根本缺陷仍是 Recovering Memory 慢扫描点 `0x2D9D~0x3142`，需反汇编 ROM 该区域定位
  循环等待条件并修复。

## 2026-08-15 — 记录 0137 — 修复自动保存阻塞主线程（彩虹球）

目的：

- 修复“运行一会就卡住并出现系统彩虹球”：根因是记录 0135 新增的周期自动保存在运行期
  于主线程同步导出机器快照，阻塞主线程。

诊断：

- 彩虹球（beach ball）是 macOS 主线程阻塞的标志。`EmulatorSession` 是 `@MainActor`，
  其 autosave 定时器在主线程触发 `saveMachineState()`；而 `Emu48Worker.run` 用
  `queue.async` 在串行 worker 队列上**持续循环**（不空闲），`copyMachineSnapshot()` 用
  `performSynchronously`（即 `queue.sync`）。运行期从主线程 `queue.sync` 提交 block 会
  无限等待被 run 循环长期占用的队列 → 主线程卡死 → 彩虹球。`stop()` 里同步保存是安全
  的（先令 run 退出再 sync），因此之前只在停止时保存的路径不触发。

实现：

- `Emu48Worker` 新增 `machineExportMailbox`（复用 `PrinterExportMailbox` 的 Data? 回调
  语义）、`copyMachineSnapshotAsync()`（mailbox + continuation，非阻塞）与
  `processMachineExport()`；run 循环每轮开头调用 `processMachineExport()`，空闲时经
  `scheduleMachineExport()` 兜底处理。
- `EmulatorSession` 新增异步 `saveMachineStateAsync()`；autosave 定时器改为
  `Task { await saveMachineStateAsync() }`。停止/退出路径仍用同步 `saveMachineState()`。

验证：

- `swift build --disable-sandbox` 通过。
- 全量 `swift test --disable-sandbox` 通过：221 项 XCTest 与 5 项 Swift Testing，0 失败。

结果与限制：

- 运行期自动保存不再在主线程 `queue.sync`，消除彩虹球；停止/退出保存语义不变。
- 仍遗留 fresh memory + Recovering Memory 的慢扫描卡住点（记录 0136），与本次主线程
  阻塞是相互独立的两个问题。

## 2026-08-16 — 记录 0138 — 打印机窗口新增文字显示模式与行号

目的：

- 为 HP 82240B 打印机窗口新增第二种显示模式：除现有「模拟热敏纸」外，可直接显示
  解码后的纯文字，并可选加行号显示。
- 保持热敏纸（纸带光栅）为默认模式，文字模式作为用户可切换的查看方式，不改变
  打印机协议核心、纸带持久化或导出行为。

修改文件：

- 新增 `Sources/Mac50gHost/HP82240PaperTextDecoder.swift`：把 HP82240B 原始字节流
  解码为逐行文本。Roman-8/ECMA-94 到 Unicode 的映射表与解码状态机机械移植自参考
  `emu48/HP82240B/Source/Text.cpp` 与 `Data.cpp`（`CText::WriteChar82240` /
  `CData::Write82240`），保留 GPL-2.0-or-later 归属声明。ESC 序列切换字符集并消费
  图形列，0x04/0x0A 换行，可打印字节经 Roman-8 或 ECMA-94 表映射；仅按打印机换行
  断行（不复刻参考 24 列文本窗口的换行伪影），自检命令（ESC 254）在文字模式忽略
  （其输出由打印核心仅合成为光栅数据）。
- 修改 `Sources/Mac50gHost/HP82240PrinterPipeline.swift`：`HP82240PrinterSnapshot`
  新增 `rawData` 字段（完整原始流），管线在 `takeSnapshot` 中按「整卷替换或
  `rawByteCount` 变化」条件缓存并回传，避免每 60 Hz 轮询重复拷贝完整原始流。
- 修改 `Sources/Mac50gHost/HP82240PaperModel.swift`：新增 `rawData` 私有属性，在
  `init(rawData:)` 与 `apply(snapshot)` 中同步，使文字解码可直接取自模型。
- 修改 `Sources/Mac50g/PrinterWindowController.swift`：新增「Paper/Text」分段控件、
  「Line numbers」复选框与只读 `PrinterTextView`（等宽字体、可选右对齐行号栏、空态
  提示），按模式切换 `NSScrollView.documentView`，并沿用自动滚动。
- 修改 `Sources/Mac50g/Settings/AppSettings.swift`：新增 `printerTextMode`、
  `printerLineNumbers` 两个持久化设置（默认关闭）并在启动注册默认值。
- 新增 `Tests/Mac50gHostTests/HP82240PaperTextDecoderTests.swift`；扩展
  `HP82240PaperModelTests`、`HP82240PrinterPipelineTests` 断言原始流经快照与模型
  无损往返；`HP82240PaperRendererTests`、`HP82240PaperDocumentEncoderTests` 补上
  新增字段参数。

决策：

- 文字解码放在无界面宿主层（`Mac50gHost`），与参考实现的 `Text.cpp`（UI 层）职责
  对齐，不向 GPL 的 C++ 打印核心新增 Unicode 表或文本缓冲，保持核心只负责协议与
  光栅。
- 文字模式按纸带真实换行断行，一行文本对应一行打印纸；参考实现的 24 列文本窗口
  换行属于其窗口显示约束，不复刻。
- 自检（ESC 254）输出仅存在于光栅合成路径，不在原始流中，故文字模式不显示，已在
  代码注释与本文档中说明该限制。

验证：

- `swift test --disable-sandbox` 全量通过：234 项 XCTest 与 5 项 Swift Testing，
  0 失败；新增文字解码测试覆盖空输入、ASCII、0x04/0x0A 换行、尾随换行不加空行、
  内部空行保留、控制字节跳过、Roman-8 高位映射、ECMA-94 切换与复位、x-bar 组合
  长音符号、图形列消费。
- `swift build --disable-sandbox` 通过，应用目标正常链接。

限制和下一步：

- 文字模式的屏幕渲染（等宽字体、行号栏对齐、空态提示）尚未做用户视觉确认，需人工
  观察或截图确认；解码正确性已由单元测试锁定。
- 自检命令在文字模式不显示字符，属已知限制；如后续需要可让宿主层复刻自检文本。
- 下一步可考虑在文字模式提供「复制文本」与「导出 TXT」。

## 2026-08-16 — 记录 0139 — 打印机文字模式改为逐行文字/图形混合渲染

目的：

- 修复「文字模式打印屏幕（PRLCD 图形转储）显示空白」：屏幕转储由计算器以 `ESC n +
  列位图` 的图形运行发送，纯文字解码器把这些图形列直接丢弃，导致整屏空白。
- 把文字模式升级为混合渲染：纯文字行显示为文字，含图形列的行画回该行的热敏纸带
  位图，使文字打印与图形打印（屏幕、图表）都能正确可见。

修改文件：

- 修改 `Sources/Mac50gHost/HP82240PaperTextDecoder.swift`：
  - 新增 `HP82240PaperLine`（`text` + `containsGraphics`），`decode` 返回值从
    `[String]` 改为 `[HP82240PaperLine]`。
  - 解码器按 166 列光标精确跟踪：字符消耗「分隔列 + 5 字形列 + 分隔列」（扩展模式
    翻倍），图形列按 `ESC n` 逐列消费并给该行打 `containsGraphics` 标记，列满 166
    自动换行，换行与纸带光栅核心一致，保证解码行号与 `paper.columns` 行一一对应。
  - `expanded`、`ecma94`、`escapePending`、`graphicsRemaining` 状态机完整对齐核心。
- 修改 `Sources/Mac50g/PrinterWindowController.swift`：`PrinterTextView` 改为混合
  渲染——含图形行调用 `drawRasterLine` 按 2× 比例画该行位图，纯文字行画等宽文本，
  行号栏对两类行统一绘制；`refreshTextView` 同时传入 `paper.columns`。
- 修改 `Tests/Mac50gHostTests/HP82240PaperTextDecoderTests.swift`：适配新返回类型，
  新增图形运行标记、文字与图形同行、列溢出换行（24 字符恰满 166 列、25 字符换行）、
  全宽图形运行行数等用例。

决策：

- 「文字 vs 图形」的区分依据是协议本身的 `ESC n` 图形转义，而非像素推断，因此是
  确定性判断；纯文字行才显示文字，含图形的行回退到纸带位图（纸带位图本身已包含
  该行文字字形，不丢信息）。
- 保持「Paper / Text」两档：Paper 仍是完整纸带，Text 现在是混合模式。

验证：

- `swift test --disable-sandbox` 全量通过：237 项 XCTest 与 5 项 Swift Testing，
  0 失败；新增/更新解码测试覆盖图形标记、混合行、列溢出与全宽图形运行。
- `swift build --disable-sandbox` 通过，`PrinterWindowController` 重新编译无错误。

限制和下一步：

- 混合渲染的视觉表现（图形行 2× 缩放与文字行的行高/行号对齐）仍需用户观察或截图
  确认；解码与行对齐正确性已由单元测试锁定。
- 自检命令（ESC 254）仍不在文字模式显示字符，属已知限制。
- 下一步可考虑文字模式「复制文本 / 导出 TXT」。

## 2026-08-16 — 记录 0140 — 打印机文字模式改用 NSTextView 支持选择与复制

目的：

- 修复「文字模式下文字无法复制」：此前文字模式用自定义 `NSView` 直接绘制，没有
  选择/复制能力，⌘C 也无效。
- 把文字模式换成只读、可选择的 `NSTextView`，获得原生文本选择与复制；图形行改用
  `NSTextAttachment` 内嵌该行热敏纸带位图，保留「图仍显示为纸带」的混合效果。

修改文件：

- 修改 `Sources/Mac50g/PrinterWindowController.swift`：
  - `textView` 从自定义 `PrinterTextView` 改为 `NSTextView(frame: .zero)`，删除整个
    `PrinterTextView` 类。
  - 新增 `configureTextView()`：设为不可编辑、可选择、富文本（承载附件）、宽度
    随滚动视图自适应、垂直可伸缩、等宽默认字体与内边距。
  - `refreshTextView()` 改为生成 `NSAttributedString` 写入 `textStorage`：纯文字行
    用等宽字体文本，含图形行用 `NSTextAttachment`（`makeGraphicLineImage` 从
    `paper.columns` 单行 166×8 点生成 2× 缩放的 `NSImage`）加换行，行号作为次要色
    右对齐文本前缀；空纸卷显示「No printout yet」占位。
- 修改 `Sources/Mac50g/AppDelegate.swift`：Edit 菜单新增标准「Copy」(⌘C) 与
  「Select All」(⌘A)（target 为空，走第一响应者 `NSText.copy/selectAll`），与原有
  「Copy Printer Paper」(⌘⌥C，复制 PNG 纸带) 并存。

决策：

- 用 `NSTextView` 原生能力一次解决选择、复制、⌘C/⌘A 响应链，图形行以文本附件呈现
  纸带位图，避免在自定义视图上重复实现文本选择与剪贴板逻辑。
- 行号作为 attributed 文本前缀；开启行号时复制文本会带上行号前缀（默认关闭，默认
  复制为纯文字），属可接受的取舍。

验证：

- `swift build --disable-sandbox` 全量通过，`PrinterWindowController` 与
  `AppDelegate` 重新编译无错误。
- `swift test --disable-sandbox` 全量通过：237 项 XCTest 与 5 项 Swift Testing，
  0 失败（本记录仅改 UI 层，未改解码逻辑）。

限制和下一步：

- NSTextView 的选择/复制、图形附件位图显示与行号前缀的视觉效果仍需用户实际操作
  确认（选中、⌘C 复制、图形行呈现）。
- 复制混合内容到纯文本目标时，图形附件会以 U+FFFC（对象替换字符）呈现；纯文字打印
  复制为干净文字，属预期。
- 下一步可考虑「导出 TXT」（只含文字、图形行以空行或占位），或按需优化图形行位图
  的增量重建。

## 2026-08-16 — 记录 0141 — 行号移出可选文本，改为 gutter 绘制

目的：

- 修复「开启行号后，选中/复制文字会带上行号前缀」：此前行号作为 `NSAttributedString`
  文本前缀写进 `NSTextStorage`，属于可选可复制内容。

修改文件：

- 修改 `Sources/Mac50g/PrinterWindowController.swift`：
  - `textView` 改为 `PrinterTextView`（`NSTextView` 子类）。
  - 新增 `PrinterTextView`：行号改为在 `draw(_:)` 中于左侧 gutter 绘制（
    `enumerateLineFragments` 遍历可见行、`lineNumber(at:in:)` 按换行符计数），完全
    不在 `NSTextStorage` 中，因此不参与选择与复制；`showsLineNumbers` 变化时同步
    调整 `textContainerInset` 为文本留出 gutter。
  - `makeAttributedDocument` 移除行号前缀，只保留文字与图形附件；`refreshTextView`
    改为设置 `textView.showsLineNumbers`。

决策：

- 行号是视觉辅助，不进 `textStorage`；用 gutter 绘制从结构上保证「行号不可选中、
  不进复制缓冲」，而非在复制时做文本剥离。

验证：

- `swift build --disable-sandbox` 全量通过，`PrinterWindowController` 重新编译无错误。
- `swift test --disable-sandbox` 全量通过：237 项 XCTest 与 5 项 Swift Testing，
  0 失败（仅 UI 层改动）。

限制和下一步：

- gutter 行号与文字行的垂直对齐（`lineFragmentRect` 居中）需用户目视确认；行号已
  从可选文本中移除，复制不再包含行号。
- 下一步可考虑「导出 TXT」或图形行位图的增量重建。

## 2026-08-16 — 记录 0142 — 修复打开打印机窗口闪退

目的：

- 修复「一打开打印机界面就闪退」：崩溃发生在 `PrinterTextView`（`NSTextView`
  子类）的继承 designated 初始化器 `init(frame:textContainer:)`，运行时报
  `Fatal error: Use of unimplemented initializer 'init(frame:textContainer:)'`。

诊断：

- 崩溃栈 `PrinterTextView.init(frame:textContainer:)` → `-[NSTextView
  _initWithFrame:usingTextLayoutManager:]`；`NSTextView.init(frame:)` 是便捷初始化
  器，在 ObjC 运行时内部委托到 `initWithFrame:textContainer:`，而子类只定义了
  `override init(frame:)` 与 `required init?(coder:)`，未继承 designated
  `init(frame:textContainer:)`，Swift 因此生成「未实现初始化器」的运行时陷阱。
- 用最小脚本复现：不含 `init(frame:textContainer:)` 覆盖的子类触发同样 `Fatal
  error`；显式覆盖后正常创建、`textContainer` 非空。

修改文件：

- 修改 `Sources/Mac50g/PrinterWindowController.swift`：`PrinterTextView` 显式
  覆盖 `init(frame:textContainer:)` 并委托 `super`，使便捷 `init(frame:)` 的运行时
  委托不再落入未实现陷阱。

验证：

- 最小复现脚本确认：修复模式 `FixedTextView(frame:)` 与
  `FixedTextView(frame:textContainer:)` 均正常，未修复模式触发
  `Use of unimplemented initializer`。
- `swift build --disable-sandbox` 全量通过；`swift test --disable-sandbox` 全量
  通过：237 项 XCTest 与 5 项 Swift Testing，0 失败。

限制和下一步：

- 需用户重新构建后确认打开打印机窗口不再闪退、且文字模式选择/复制与行号 gutter
  显示正常。

## 2026-08-16 — 记录 0143 — 忽略 SwiftPM 本地工作区缓存

原因：

- Xcode 打开 `Package.swift` 时会自动生成 `.swiftpm/`（含
  `xcode/package.xcworkspace` 等机器特定的 workspace 引用），属本地缓存/编辑器产物，
  与 `.build/`、`.vscode/` 同类，不应进入版本控制。

修改：

- 在仓库根 `.gitignore` 新增 `.swiftpm/`，置于 `.build/` 之后。

提交边界：

- 属 Git 维护变更，使用独立 `chore(git):` 规约式提交，不混入打印机功能改动。

## 2026-08-18 — 记录 0144 — 默认界面 LCD 拟真渲染（像素间隙与玻璃反光）

目的：

- 默认 AppKit 界面的 LCD 此前把 131×80 纯色块位图（背景 #B8C799 / 前景
  #141F14）直接贴到 `layer.contents`，缺乏液晶屏的像素间隙、玻璃反光和凹陷感，
  观感扁平、不拟真。
- 参考 nonpareil-voyager-series 的 LCD 绘制思路（在绘制阶段逐单元填充 + 灰绿
  配色 + 投影），为默认界面的 `LCDView` 增加拟真渲染，不改动内核 0/1 帧缓冲语义。

修改文件：

- 新增 `Sources/Mac50gHost/LCDAppearance.swift`：平台无关的纯值外观参数
  （`LCDAppearance.hp50g` 灰绿配色、像素间隙比例、高光峰值）与玻璃反光强度纯函数
  `LCDGlassHighlight.intensity(u:v:)`。
- 修改 `Sources/Mac50g/LCDView.swift`：从「`layer.contents` 贴 131×80 纯色块位图」
  改为 `draw(_:)` 内按 point 坐标绘制——先铺关态底色，再逐开态像素填充并在四周留
  间隙，最后叠加斜向玻璃反光渐变与玻璃边缘内阴影。
- 新增 `Tests/Mac50gHostTests/LCDAppearanceTests.swift`：7 项测试。

决策：

- 内核帧缓冲保持 0/1 语义不变，拟真只发生在宿主渲染层，符合「界面只消费不可变
  帧缓冲快照」的架构边界。
- 用 point 坐标绘制而非超采样位图，使像素间隙比例与窗口缩放/Retina 无关，并避免
  `nearest` 放大的锯齿。
- 纯参数与高光函数放进 `Mac50gHost`，便于单元测试锁定确定性行为；KML 皮肤路径
  保持与 Emu48 一致的纯色块渲染，不叠加本项目高光（皮肤位图自带玻璃效果）。

验证：

- `swift build --disable-sandbox` 通过。
- `swift test --disable-sandbox` 全量通过：244 项 XCTest 与 5 项 Swift Testing，
  0 失败；新增 7 项 `LCDAppearanceTests` 全部通过。
- 间隙、高光、内阴影与配色的最终视觉效果需用户构建运行后目视确认，属主观观感，
  本记录不以像素数或帧 hash 推断。

限制和下一步：

- 灰阶仍按 `PROJECT_PLAN.md` 裁定不直接迁移，本次只提升单色内容的呈现质感。

## 2026-08-24 — 记录 0145 — 移植 Emu48 SetHP48Time 实时时钟种入

目的：

- 补上 Timer 域唯一完全缺失的 RTC：参考 `TIMER.C` 的 `SetHP48Time` 在每次进入 SM_RUN
  时把主机本地墙钟换算成 31 个 nibble 时钟块写入 `Port0 + RPLTIME`（Q 型偏移 `0x58`，
  即 HP 总线地址 `0x80058`），使 RPL 的 `DATE`/`TIME`/`CLKADJ` 与 10 分钟自动关机获得
  有效时钟源。BUSCC `0x11`(gettime)/`0x12`(settime) 在移植核心已与参考一致（落回 ROM
  普通例程），无需改动。

修改文件：

- 新增 `Sources/Emu48LegacyCore/LegacyRTC.c`：移植 `SetHP48Time` 主体——Erlang BIF
  “公元 0 年起天数”日历换算、8192 ticks/s 时间刻度、`Chipset.t2` 加成、Kermit `UpCRC`
  （`(crc>>4) ^ (((crc^nib)&0xF)*0x1081)`）、`OFF_TIME = 10*60*8192`，组装
  [13 时间 + 4 CRC + 13 自动关机 + 1 哨兵 0xF] 共 31 nibble。
- 修改 `include/Emu48LegacyCore.h`：新增 `HPEmu48LegacyWallClock` 与
  `hpemu48_legacy_rtc_write_time`。
- 修改 `Emu48LegacyCompat.h` / `LegacyMemoryBus.c`：新增 `hpemu48_port0_write`
  直写访问器（`gPort0` 为 NULL 返回 FALSE，写入按 `&0x0F`）。
- 修改 `NOTICE.md`：补充 TIMER.C `SetHP48Time` 迁移归属。

决策：

- 时间源在宿主、换算在核心：核心不调用任何 OS 时间 API，保持确定性可测；宿主传入拆解
  后的本地墙钟。
- 直接写 Port0 裸缓冲而非走 MMU `Nwrite`：种时间点（ROM 刚加载）P0 可能尚未由 ROM 配置，
  参考同样用裸指针。
- 轻校验：`NULL`/字段越界返回 `InvalidArgument`，未加载 ROM 返回 `ROMNotLoaded`。

验证：

- 新增 `Tests/Emu48LegacyCoreTests/LegacyRTCTests.swift` 8 项，全部通过：1970-01-01
  金丝雀 nibble、块布局与哨兵、CRC 与 Kermit 公式一致、自动关机 = 时间 + 10 分钟、
  日历边界（相邻 1 天、闰年 2 天/非闰 1 天）、`Chipset.t2` 加成、确定性与参数校验。

限制和下一步：

- 真实 ROM 下 `DATE`/`TIME` 的可见内容目视验收尚未完成（属人工验收）。

## 2026-08-24 — 记录 0146 — 接入 RTC 种入与系统睡眠唤醒

目的：

- 把上一记录的 RTC 核心接入宿主运行路径，并监听 macOS 睡眠/唤醒，避免唤醒后墙钟节流
  基准漂移或时钟落后。

修改文件：

- 新增 `Sources/Mac50gHost/Mac50gWallClock.swift`：纯值助手把 `Date` + `Calendar` 拆成
  年/月/日/时/分/秒/毫秒。
- 修改 `Sources/Mac50g/EmulatorSession.swift`：`Emu48Worker` 增加 `seedRealTimeClock()`
  （队列内用 `Calendar.current`/`Date()` 构建 `HPEmu48LegacyWallClock` 并调
  `hpemu48_legacy_rtc_write_time`）；在 `loadPackedROM`（load→可选 restore 后）与
  `resetMachineMemory`（fresh load 后）各种一次。
- 增加 `handleHostWake()` 与 `hostWakeGeneration`：`EmulatorSession.init` 注册
  `NSWorkspace.didWakeNotification`，唤醒时立即重种 RTC 并递增 generation；
  `run(token:publish:)` 每轮比较 generation，变化时重设 `pacingCycles`/`pacingHostStart`/
  `idleHostTime`/`idleCycleFraction`，避免 `systemUptime` 与真实墙钟在睡眠期间的差异
  造成追补爆发或时钟落后。

决策：

- 用 `Calendar.current` 本地时间，对齐参考 `GetLocalTime` 语义。
- 种子时机对齐 Emu48（ROM 加载/快照恢复/内存重置各一次），并在宿主唤醒后额外种一次
  （对 Emu48 的刻意增强）；不做周期性刷新（ROM 靠 Timer1 自维护时钟，速度倍率漂移属
  Emu48 同源行为）。

验证：

- 新增 `Tests/Mac50gHostTests/Mac50gWallClockTests.swift` 3 项，全部通过（固定 UTC 日历
  与固定时区，含毫秒取整与时区偏移）。
- `swift build --disable-sandbox` 通过；`swift test --disable-sandbox` 全量通过：
  255 项 XCTest 与 5 项 Swift Testing，0 失败（新增 11 项 RTC/时间测试）。

限制和下一步：

- 睡眠/唤醒与真实 ROM 下 `DATE`/`TIME`、自动关机的可见行为需人工目视验收。
- 剩余：长时间时序测试（跨天/时区/夏令时/长时间漂移）。
- 内阴影、高光与配色的具体数值可后续按用户反馈微调。

## 2026-08-24 — 记录 0147 — 压暗默认 LCD 配色并增强点亮像素对比

目的：

- 根据用户对“屏幕颜色太浅，尤其是点亮像素”的反馈，压低默认 AppKit
  LCD 的整体明度，使开态像素更接近真实 STN 屏的近黑墨绿。

修改文件：

- 修改 `Sources/Mac50gHost/LCDAppearance.swift`：
  - 底色从 `(0.71, 0.74, 0.66)` 压暗为 `(0.62, 0.67, 0.54)`。
  - 开态像素从 `(0.09, 0.13, 0.11)` 改为近黑墨绿 `(0.02, 0.05, 0.03)`。
  - 玻璃高光峰值从 `0.08` 降为 `0.04`，避免白色叠加再次抬亮点亮像素。
- 修改 `Tests/Mac50gHostTests/LCDAppearanceTests.swift`：新增 2 项配色约束，锁定开态
  像素保持近黑，且与底色保持足够亮度差。

决策：

- 仅调整 `LCDAppearance.hp50g` 外观参数，不改内核 0/1 帧缓冲、像素间隙或 KML
  皮肤渲染路径。

验证：

- `swift test --disable-sandbox --filter LCDAppearanceTests` 通过：9 项，0 失败。
- `swift test --disable-sandbox` 全量通过：257 项 XCTest 与 5 项 Swift Testing，
  0 失败。
- `./script/build_and_run.sh --verify` 通过：SwiftPM AppKit 应用构建成功，启动后进程
  存在性检查通过。

限制和下一步：

- 颜色的最终观感仍需在用户显示器上目视确认；若仍偏浅，可继续优先压低
  `foreground` 或关闭高光，无需改动显示逻辑。

## 2026-08-24 — 记录 0148 — 缩小默认 LCD 像素间隙

目的：

- 根据用户进一步反馈，修复默认 LCD 因像素间隙过大导致笔画断裂、屏幕显得
  不清楚的观感。

修改文件：

- 修改 `Sources/Mac50gHost/LCDAppearance.swift`：把 `LCDAppearance.hp50g.gapFraction`
  从 `0.15` 降为 `0.04`；单个点亮像素的宽高覆盖由单元格的 85% 提高到 96%，
  有效面积由约 72% 提高到约 92%。
- 修改 `Tests/Mac50gHostTests/LCDAppearanceTests.swift`：把间隙参数的宽泛范围检查收紧为
  `0 < gapFraction <= 0.05`，避免后续回退到明显割裂笔画的大间隙。

决策：

- 保留很细的 4% 像素边界以维持 LCD 质感，不改刚调整的深色配色、内核帧缓冲
  或 KML 皮肤路径。

验证：

- `swift test --disable-sandbox --filter LCDAppearanceTests` 通过：9 项，0 失败。
- `swift test --disable-sandbox` 全量通过：257 项 XCTest 与 5 项 Swift Testing，
  0 失败。
- `./script/build_and_run.sh --verify` 通过：应用构建、启动及进程检查成功。

限制和下一步：

- 像素网格的最终观感仍需用户目视确认；若 4% 的边界仍影响小字清晰度，可进一步
  收紧至 2% 或完全取消。

## 2026-08-24 — 记录 0149 — 增加默认 LCD 屏框内边距

目的：

- 根据用户截图反馈，拉开默认 LCD 黑色屏框与 131×80 有效显示区之间的距离，
  避免像素内容贴近屏框。

修改文件：

- 修改 `Sources/Mac50gHost/LCDAppearance.swift`：新增纯值 `LCDBezelGeometry`，
  集中定义 HP 50g 的 131×80 几何、24pt 有效显示区 inset，以及补偿 inset 后的
  外框高度约束常量。
- 修改 `Sources/Mac50g/CalculatorViewController.swift`：默认 LCD 屏框内边距从 12pt
  提高到 24pt，并用 `height = width × 80/131 + constant` 补偿四周 inset，使实际
  显示区而非外框保持 131:80。
- 修改 `Tests/Mac50gHostTests/LCDAppearanceTests.swift`：新增 2 项测试，锁定 24pt
  inset，并验证任意示例外框宽度下的内层显示区仍为 131:80。

决策：

- 只调整默认 AppKit 界面的屏框布局；不修改 LCD 像素、颜色、内核帧缓冲或
  KML 皮肤中由脚本定义的显示位置。

验证：

- `swift test --disable-sandbox --filter LCDAppearanceTests` 通过：11 项，0 失败。
- `swift test --disable-sandbox` 全量通过：259 项 XCTest 与 5 项 Swift Testing，
  0 失败。
- `./script/build_and_run.sh --verify` 通过：应用构建、启动及进程检查成功。

后续更正：

- 本记录把 24pt 用在黑色屏框的实现后由记录 0150 撤回；用户要求的是绿色
  LCD 屏幕内部的像素内容留白。旧 `contentInset` 属性已拆分，不应再按本记录调整。

## 2026-08-25 — 记录 0150 — 更正为 LCD 屏幕内部内边距

目的：

- 更正记录 0149 对用户意图的误解：用户要求的是绿色 LCD 屏幕内部与 131×80
  像素内容之间的留白，而非加宽黑色屏框。

修改文件：

- 修改 `Sources/Mac50gHost/LCDAppearance.swift`：把单一 `contentInset` 拆分为
  `bezelInset` 与 `screenContentInset`；黑色屏框间距恢复为 12pt，绿色 LCD
  屏幕内部新增 8pt 像素内容内边距。外框高度公式同时补偿两层 inset。
- 修改 `Sources/Mac50g/CalculatorViewController.swift`：只用 `bezelInset` 约束黑色屏框
  到绿色 LCD 视图的距离，撤回上一记录加宽黑框的效果。
- 修改 `Sources/Mac50g/LCDView.swift`：先铺满绿色屏幕底色，再将真实帧缓冲像素
  绘制到四周内缩 8pt 的 `pixelBounds`，使顶部文字、左侧栈内容、右边界和底部
  菜单都与屏幕边缘保持绿色留白。
- 修改 `Tests/Mac50gHostTests/LCDAppearanceTests.swift`：锁定 12pt 屏框间距与 8pt
  屏内留白，并验证扣除两层 inset 后的像素内容仍为 131:80。

决策：

- 屏内留白只影响默认 AppKit `LCDView` 的绘制矩形；不修改帧缓冲、像素值、配色、
  像素间隙或 KML 皮肤定义的 LCD 坐标。

验证：

- `swift test --disable-sandbox --filter LCDAppearanceTests` 通过：11 项，0 失败。
- `swift test --disable-sandbox` 全量通过：259 项 XCTest 与 5 项 Swift Testing，
  0 失败。
- `./script/build_and_run.sh --verify` 通过：应用构建、启动及进程检查成功。

限制和下一步：

- 8pt 屏内留白的最终观感需用户目视确认；后续只需调整
  `LCDBezelGeometry.hp50g.screenContentInset`。

## 2026-08-25 — 记录 0151 — 避免恢复态 RTC 直写触发卡数据警告

目的：

- 修复应用恢复精确机器快照后，第一次按键唤醒显示 `Invalid Card Data` 的问题。
- 保留全新内存与明确重置时的 RTC 初始化，同时不破坏已保存的 CPU、设备与 RAM
  一致性。

诊断：

- `EmulatorSession` 在恢复完整机器快照后仍立即调用 `seedRealTimeClock()`；该调用绕过
  CPU/MMU，直接改写 Port0 `0x58...0x76` 的 31 个 nibble 时钟块。
- 快照保存了与原 Port0 内容对应的 CPU、IO、Timer 和内存状态。恢复后带外修改 RAM，
  会在休眠机器第一次按键唤醒、ROM 重新校验内存/卡区时显示
  `Invalid Card Data`；ROM 随后可继续运行，所以表面上不影响使用。
- 系统唤醒回调也调用同一同步 RTC 写入；除一致性风险外，运行中的 worker 串行队列
  不适合由主线程同步插入该操作。

实现：

- 新增 `RTCSeedContext` 纯值策略：仅 `freshMemory` 与 `machineReset` 允许写 Port0；
  `restoredMachineState` 与 `hostWake` 明确禁止带外写入。
- ROM 加载只在没有恢复快照时种入 RTC；恢复成功时保留快照中的时钟块与整机状态。
- macOS 唤醒只递增 generation，让 worker 重设墙钟节流基准，不再同步改写 Port0；
  明确重置内存仍保持 RTC 种入。

验证：

- 新增 `Mac50gWallClockTests` 策略回归，锁定四种生命周期场景的 Port0 写入边界。
- `swift test --disable-sandbox --filter Mac50gWallClockTests` 通过：4 项，0 失败。
- `swift test --disable-sandbox` 全量通过：260 项 XCTest 与 5 项 Swift Testing，
  0 失败。
- `./script/build_and_run.sh --verify` 通过：SwiftPM AppKit 应用构建并成功启动。
- 把正式机器状态复制到隔离的 `/tmp` Application Support 后，以
  `--debug-use-state --debug-key one` 恢复并注入首次按键；250ms 后的真实 LCD dump
  直接显示 HOME，数字 `1` 已入栈，未出现 `Invalid Card Data`，且原始正式状态文件
  未被该验证修改。

限制和下一步：

- 恢复快照后不再用主机墙钟覆盖 RPL 时钟块，因此应用未运行期间的墙钟补偿需后续以
  不破坏快照一致性的 Timer/状态迁移方案实现，不能再次直接写恢复后的 Port0。

## 2026-08-30 — 记录 0152 — 制定阶段 5 文件与日常工作流推进计划

目的：

- 把“文件和对象工作流”的阶段目标拆成可以按仓库规约逐项实现、验证和回退的小切片，
  明确现有基础、长期格式边界和完成门槛。
- 更正“该领域基本尚未开始”的过宽表述：当前已存在 ROM/KML 打开、内部自动状态、
  原生设置窗口和目录型 Port 3 SD 卡入口，后续应复用而非重复实现。

修改：

- 更新 `docs/PROJECT_PLAN.md` 的最后更新时间。
- 在阶段 5 下新增当前基线与六条架构边界，明确单实例、文档不嵌入 ROM、ROM 工作副本
  按 SHA-256 管理、用户文档与崩溃恢复分离、worker/C ABI 串行边界及统一文件路由。
- 将实施顺序拆为 5A～5E：
  - 5A：版本化 `.mac50g` 文档、ROM 库、New/Open/Save、最近文档和显式备份。
  - 5B：Emu48 RPL/FILES/STACK 行为迁移、HP 对象、栈和剪贴板。
  - 5C：内容优先的文件类型路由、Finder 打开和拖放。
  - 5D：目录型 Port 3 重挂载/Filer 与独立 Port2 镜像工作流。
  - 5E：版本化宏格式、确定性录制/回放和 KML 宿主命令接线。
- 为每个子阶段记录直接验收条件，并在“当前工作”追加阶段 5 已规划、待实现状态。

决策：

- 首版用户文档使用单文件版本化容器且不携带 ROM；打印机纸卷和外部卡介质继续保持
  独立持久化域。
- 首版保持一个活动计算器文档，以协调器接入标准 AppKit 文档菜单和最近文档；不在
  核心仍为全局状态时提前开放多实例。
- 实施顺序固定为“文档基础 → 对象/栈 → 文件路由/拖放 → 卡介质 → 宏”，避免 UI
  入口先于稳定格式或核心事务边界。

验证：

- 本记录仅修改中文项目文档；已检查阶段编号、相对链接、Markdown 列表和现有阶段
  验收目标的连续性。
- 未修改源码，无需运行构建、测试或 `codegraph sync .`。

## 2026-08-30 — 记录 0153 — 制定可自定义快捷键实现计划

目的：

- 明确实体键盘映射的现有基础，把用户自定义、配置保存和设置入口拆为可独立实现、
  验证和回退的小功能；本次只制定计划，不实现快捷键功能。

调查：

- 按规约先通过 CodeGraph 调查默认 AppKit 键盘、KML 输入、设置及 worker mailbox，
  并对照 Emu48 `KML.C` / `EMU48.C` 的 Scancode、虚拟键状态和按下/释放语义。
- 默认界面已有固定实体键映射，KML 也已有脚本映射；缺口是可编辑、可持久化的
  用户配置。现有设置只有 General/Audio 页，`HP50gKey` 定义在应用 target。
- 默认视图的多来源聚合尚未覆盖 KML；worker 的 `.hp50g` 与 `.matrix` 可以表示同一
  实际矩阵位置，新增自定义输入前需要统一矩阵身份和来源所有权。
- 记录待差分裁定的既有 KML 差异：原版 `RunKey` 只对存在 Scancode 块的 VK 更新
  虚拟键表，当前 Swift `runScancode` 无条件更新；本次未修改该行为。

修改：

- 新增 `docs/KEYBOARD_SHORTCUTS_PLAN.md`，记录首版范围、代码基线、双模式兼容边界、
  纯值模型、UserDefaults 版本化配置、冲突策略、按下目标锁定和取消生命周期。
- 规定在原生 Preferences 增加 Keyboard 页，提供录制、多绑定、增删改、恢复默认、
  冲突说明和配置错误提示；首版目标覆盖 HP 50g 全部 51 键。
- 将实施顺序拆为 K1～K9：模型/默认表、来源聚合、活动输入/取消、持久化、默认界面
  接线、KML 模式、录制控件、设置页和端到端验收。
- 在 `docs/PROJECT_PLAN.md` 增加阶段 3 输入补全与当前工作第 27 项，链接专项计划；
  明确可以先于阶段 5A 实施，并为阶段 5E 宏复用聚合边界。

决策：

- 默认“跟随当前界面”保留已有映射；显式“自定义”使用跨皮肤的 HP 逻辑键配置，
  同时停发物理键和修饰键到 KML。皮肤显示与鼠标脚本保留，但依赖物理 IfPressed
  的行为需要切回跟随模式；不隐式叠加可能产生双重副作用的 KML 输入。
- 快捷键偏好与 ROM、KML、机器快照及未来用户文档分离；首版不做宏序列、菜单
  重绑定、系统全局热键或配置导入导出。
- 保留应用菜单与文字输入响应链；测试先走纯值解析、矩阵事件和真实 LCD dump，
  最后才验证真实 AppKit 路由。现有 `--debug-key` 绕过实体键解析，不能单独作为
  本功能验收依据。

验证：

- 已交叉复核输入路径及 Emu48 参考调查，检查专项计划与长期阶段计划的范围和依赖。
- 检查文档链接、Markdown 格式和 Git 差异；只修改上述三份中文项目文档。
- 未修改源码，未运行构建、测试或 `codegraph sync .`；功能与测试仍为待实现状态。

限制和下一步：

- 从 K1 的纯值模型和默认表开始；Command 组合、系统拦截、不同键盘布局及 KML
  既有边界均需后续取得自动测试或真实路由证据，不能把设计方案记作验证通过。

## 2026-08-30 — 记录 0154 — 建立快捷键模型和默认映射

目的与实现：

- 完成 K1：将 `HP50gKey` 迁入 `Mac50gHost` 并公开 Codable、稳定名称与原矩阵，
  应用导入复用，来源文档同步新路径；未改变任何计算器矩阵坐标。
- 新增纯值宿主组合、两种模式、版本化完整绑定列表、默认映射和解析器，显式列出
  Shift+8 与 Shift+等号别名；删除不后备到默认，修饰键精确匹配。
- 增删、冲突替换、恢复单目标/全部默认使用不可变配置结果；未知版本/目标、非法
  按键/修饰位、重复身份/组合与保留组合均拒绝。

验证：

- `KeyboardShortcutsTests` 11 项通过，覆盖真实 51 键定义、默认表、多绑定、冲突、
  删除、恢复和 JSON 非法数据。当前工作区全量 277 项 XCTest 与 8 项 Swift Testing
  通过，0 失败；其中包含并行准备的输入聚合和 KML 定向回归。
- `./script/build_and_run.sh --verify` 构建并启动成功。受限环境的嵌套 SwiftPM 沙箱
  首次失败，随后经授权在沙箱外运行既有脚本通过，未修改构建配置。
- 已运行 `codegraph sync .` 和 Git 差异检查。

限制与下一步：

- 本提交只提供可测试基础，尚未接入自定义 UI/事件路由；继续统一输入来源和取消。

## 2026-08-30 — 记录 0155 — 补充 KML 矩阵来源与安全输入取消

目的与实现：

- 为统一快捷键输入聚合提供稳定 KML Button ID：新增 `onButtonMatrixChange`，
  新回调有值时替代旧矩阵回调，避免双发；未接线的旧调用者行为不变。
- 新增 `resetInput()` 清空 VK、鼠标及按钮状态，只释放已输出的矩阵来源；取消不
  执行 Scancode/OnUp，也不重置脚本 flags。普通 `releaseAllButtons()` 保持原行为。
- 对照原版 NoHold 的 release-only 语义，避免录制/切模式取消误当完成点击执行菜单。

验证：

- KML 定向 8 项 Swift Testing 通过（新增 3 项），覆盖按钮同位/重叠来源、虚拟键
  清空、flags 保留、NoHold 取消不执行动作；当前工作区全量及构建启动已通过。
- 已同步 CodeGraph 并检查差异；本提交只包含 KML runtime、对应测试和本记录。

限制与下一步：

- 现有 `runScancode` 对缺少 Scancode 块的 VK 更新差异未修改；AppKit 模式切换和
  带按钮身份的回调接线继续实施，不宣称输入编辑器已经可用。

## 2026-08-30 — 记录 0156 — 统一矩阵输入来源和 worker 取消边界

实现：

- K2/K3 的 worker 部分提取为纯宿主 `KeyboardInputState` 与 `KeyboardInputPipeline`，
  将逻辑键、KML 矩阵 mask 逐位规范化，ON 独立；按来源聚合后输出实际矩阵边沿。
- worker 删除两套逻辑/矩阵身份及私有 tap 调度重复逻辑，直接消费已测试 pipeline；
  tap 与宿主来源使用隔离空间，完成/取消只释放自己的来源，保留 50ms 最短保持。
- mailbox 先识别最后一次取消，直接丢弃尚未应用的前缀输入，避免 ON 被短暂按下
  锁存唤醒；前缀、排队和活动 tap 均返回取消。停止、ROM 切换及运行错误退出清理
  队列与已施加状态，停止态取消也在 worker 队列执行。

验证：

- InputState 6 项、InputPipeline 8 项定向 XCTest 通过，覆盖别名、重叠 mask、ON、
  tap并发、延迟释放、取消前缀/后缀和失败结果；测试驱动的同一 pipeline 已用于 worker。
- 当前工作区全量 299 项 XCTest 与 8 项 Swift Testing 通过，0 失败；
  `./script/build_and_run.sh --verify` 构建启动成功；CodeGraph 与差异检查完成。

限制与下一步：

- 已施加到核心的真实按键副作用不能回滚；取消只保证待执行输入被丢弃及键位释放。
- 继续接入实体组合按下快照、配置、KML 来源 ID 和设置界面。

## 2026-08-30 — 记录 0157 — 固定实体快捷键的按下目标

- 完成 K3 实体路由纯逻辑：`ShortcutInputRouter` 在首次按下时锁定目标与唯一来源，
  松开不重新解析配置；抑制重复，取消后不重放旧按压，Command 松开清理遗漏释放。
- 4 项定向用例在全量测试中通过，覆盖修饰键/配置变化、重复、generation 来源、
  Command 和普通键并存、多绑定与删除不后备。当前工作区全量 299 项 XCTest、
  8 项 Swift Testing 通过，构建启动通过，已同步 CodeGraph 和检查差异。
- 本提交尚不接 AppKit 事件；下一步由单一计算器输入协调器复用这些状态转换。

## 2026-08-30 — 记录 0158 — 保存版本化快捷键配置

- 完成 K4：新增可注入 UserDefaults 的 `KeyboardShortcutStore`，校验后一次保存
  排序 JSON Data，限制 1MB 和 1024 绑定；空配置合法，损坏/未来版本只读回退并警告。
- `AppSettings` 启动读取配置与警告，显式保存成功后更新内存快照并发布现有设置通知；
  配置不进入 ROM、皮肤或机器状态。
- Store 10 项定向测试及当前工作区全量 299 项 XCTest/8 项 Swift Testing 通过；
  应用构建启动、CodeGraph 和差异检查通过。
- 第二个 UserDefaults 实例重读已验证，实际跨进程恢复和设置编辑仍待后续端到端验收。

## 2026-08-30 — 记录 0159 — 建立 AppKit 快捷键适配与菜单冲突检查

- 新增 `KeyboardEventAdapter`，只保留可持久化修饰位，按当前键盘布局生成标签，
  区分小键盘与特殊键；使用无 dead-key 副作用的布局查询，不硬编码 US 字母位置。
- 只读递归检查现有菜单（含禁用项），保留标准编辑/窗口与已知系统组合；不执行
  菜单 action 来判断冲突。修正模型误排除本机 SDK 明确定义的 F20/keyCode 90。
- 新增可导入应用 target 的 `Mac50gAppTests`，2 项 AppKit 适配测试通过；全量
  299 项 XCTest 与 10 项 Swift Testing 通过，构建启动成功，CodeGraph/差异检查完成。
- 受限测试环境报告 LaunchServices 连接警告，断言均通过；实际事件路由与录制 UI
  仍在接线，不能据适配器测试宣称所有系统布局/快捷键均已验证。

## 2026-08-30 — 记录 0160 — 增加隔离候选值的原生快捷键录制器

- 完成 K7 独立控件：专用 first responder 及窗口内 local monitor 捕获组合键；
  候选值与配置分离，只有明确点击保存才回调。Esc/Tab/Enter/Delete 可作为候选，
  取消、失焦、移除时清理；保留组合不能保存，冲突确认前停止拦截。
- 新增 3 项 AppKit 测试，验证特殊键、Command key equivalent、取消和校验失败。
  当前工作区全量 301 项 XCTest、15 项 Swift Testing 通过，构建启动通过；
  已同步 CodeGraph 和检查差异。
- 本提交仅包含可复用录制控件与测试，设置入口及计算器接线随后独立提交。

## 2026-08-30 — 记录 0161 — 接通原生与 KML 的自定义键盘路由

- K5/K6 使用单一输入协调器：自定义只在计算器焦点内解析，菜单保留；未绑定键
  不回退旧视图。原生鼠标、KML Button ID、自定义按压分别进入既有共享 worker。
- 配置、焦点、窗口、ROM、皮肤和失败退出清理活动输入与 mailbox；Command 松开
  补齐释放，旧按压取消后不重放。修复旧重复键记录可能吞掉设置搜索框输入的问题。
- KML 自定义模式停止物理 Scancode/修饰事件，高亮仅叠加矩阵，不调用按钮脚本；
  跟随模式保留解释器路径。对照 EMU48.C/KML.C，修复左右修饰键的合并 flags 漏放：
  分别跟踪实体来源，合并 VK 首按/末放；Caps Lock 保持锁定语义。
- 新增修饰跟踪 7 项回归通过，当前工作区全量 308 项 XCTest、15 项 Swift Testing
  通过；AppKit 编译通过，构建启动与 CodeGraph/差异检查完成。
- 使用后续验收入口在隔离状态的默认/KML 界面执行 F7→1、F8→ENTER、F9→2、
  F10→加；两份真实 LCD dump 均直接显示栈结果 3，正式状态文件哈希保持不变。
  设置编辑与实际 AppKit 事件操作继续验收，不把矩阵证据等同于所有焦点路径覆盖。

## 2026-08-30 — 记录 0162 — 提供完整 Keyboard 设置与编辑事务

- K8 新增原生 Keyboard 设置页：51 键搜索、多绑定选择、增删改、恢复单键/全部、
  跟随/自定义模式和损坏配置警告；自定义明确说明替代 KML 物理脚本与 IfPressed
  鼠标脚本限制。冲突需明确确认，保存前复核配置快照，不静默覆盖后来的修改。
- 接通 AppSettings 保存和即时应用、输入源标签刷新、页面尺寸；保持实体键身份。
  修复实际 UI 发现的工具栏选中项未更新，以及录制候选未进入辅助功能树的问题。
- 2 项设置事务测试覆盖新增、编辑保留 ID、旧键失效、删除、取消和保存失败；
  全量 308 项 XCTest、15 项 Swift Testing 通过，最终工作区构建启动成功。
- 真实 AppKit 验证：通过 ⌘, 打开设置，搜索 ALPHA，录制并保存 F7；退出再启动后
  ALPHA 仍显示 F7。改为 ⌥⌘K 后旧 F7 不再点亮 α，新组合在默认与 Calypso KML
  均点亮 α；截图直接确认。采用独立 bundle ID 和临时用户目录，未更改正式偏好。
- KML 自定义模式下以 250ms 间隔点击 1/ENTER/2/+，截图直接显示结果 3；首次
  无间隔自动点击发生键位重叠，不能当成独立逐键操作，已调整验证节奏。
- 仍未覆盖全部实体 ANSI/ISO/JIS 键盘、输入法组合和系统拦截；这些不作为已测事实。

## 2026-08-30 — 记录 0163 — 增加宿主键验收入口并交付快捷键首版

- K9 新增有界 JSON 宿主事件脚本，走与 UI 相同的解析器和 worker，支持临时配置、
  down/up/modifiers/wait/cancel；不保存快捷键偏好。补充命令解析、非法事件、长度
  和累计等待边界测试。debug 默认仍不启用机器快照持久化。
- 默认/Calypso KML 的隔离真实 ROM LCD dump 均直接显示自定义按键运算结果 3。
  AppKit 录制、编辑、搜索、重启和 Command 路由证据见记录 0162；测试产物只放在
  `/tmp/mac50g-shortcuts-qa`，未把 ROM、第三方皮肤或机器状态提交到 Git。
- 最终全量 308 项 XCTest 与 15 项 Swift Testing 通过，`build_and_run.sh --verify`
  构建启动通过；CodeGraph 同步与差异检查完成。沙箱内 AppKit 测试的 LaunchServices
  警告未造成断言失败；图形操作使用已可用的系统权限，没有更改安全设置。
- 新增中文使用说明，更新项目计划和 K1～K9 实施记录；明确硬件布局、全部输入法、
  系统截获及任意第三方脚本未穷举。仅标记快捷键首版完成，不扩展到宏或其余阶段。

## 2026-09-04 — 记录 0164 — 迁移 RPL 对象大小校验 C ABI

实现：

- 阶段 5B 第 1 项首切片：把 Emu48 `RPL.C` 的 `RPL_ObjectSize` 迁移为纯查询容量的
  C ABI `hpemu48_legacy_rpl_object_size`，输入为已解包的 nibble 缓冲，只报告首个
  完整对象的 nibble 数，不公开核心地址，也不依赖 `cCurrentRomType` 全局。
- 按 Q 机型语义覆盖全部对象类：定长 prolog（FLASHP/BINT/REAL/EREL/CMP/ECMP/CHAR/
  ROMP）、子对象循环到 SEMI 的复合对象（MATRIX/LIST/SYMB/EXT/COL）、名字对象
  （IDNT/LAM/TAG）、目录（RRP 空/非空）、定长 payload（INT/APLET/MINIFONT/ARRY/
  LNKARRY/CSTR/HSTR/GROB/LIB/BAK/EXT0/EXT2–4/CODE）、EXT1 访问指针、长实数/长复数
  字段求和、SEMI 与未知 prolog 指针；与上游 `SERIES49` 分支逐项对齐。
- 用 `size_t` 与有界加法替代上游 32 位 `DWORD`，防止截断/溢出；递归深度限 256；
  截断、越界或 nibble 超 0xF 返回新增 `HPEmu48LegacyStatusMalformedObject` 或
  `InvalidArgument`，不产生部分状态。

验证：

- 新增 `LegacyRPLTests` 24 项，覆盖上述全部对象类、嵌套复合、空/非空目录、尾部
  nibble 忽略、非法参数、超 0xF nibble 与各类截断；目录条目布局按上游
  `nameLength * 2 + 4` 跳步逐 nibble 对齐。
- 当前工作区全量 332 项 XCTest 与 15 项 Swift Testing 通过，0 失败；已运行
  `codegraph sync .` 并检查 Git 差异。

范围与下一步：

- 本切片只迁移纯查询容量的 `RPL_ObjectSize`；`RPL_SkipOb`、`RPL_Depth`、`RPL_Pick`、
  `RPL_Replace`、`RPL_Push` 依赖核心地址与活动栈，需另建机器上下文 ABI 后逐项迁移，
  不在本提交混入。

## 2026-09-04 — 记录 0165 — 只读 RPL 栈深度与按层对象读取 C ABI

实现：

- 阶段 5B 第 1 项第二切片：把 Emu48 `RPL.C` 的 `RPL_Depth` 与 `RPL_Pick` 迁移为只读
  C ABI `hpemu48_legacy_rpl_depth` / `hpemu48_legacy_rpl_pick`；前者返回栈深度，后者
  按 1-based 层号把对象复制进有界缓冲，均不公开核心地址。
- 新增 `hpemu48_legacy_is_rom_loaded` 谓词（`gROM`/`gROMNibbleCount`），供 RPL 读取与
  后续控制接口复用；补齐 Q 型 `EDITLINE=0x806FD` 系统指针常量。
- 新增核心内存对象遍历 `hpemu48_rpl_core_object_size`（经 `Npeek` 按地址走对象），复用
  `RPL_ObjectSize` 的对象类语义，加 0x100000 nibble 硬上限与 256 深度限制，防止损坏
  栈指针失控；`RPL_Pick` 先量尺寸，超容量返回 `BufferTooSmall` 且不改写缓冲，再一次性
  复制。
- 栈指针不一致（`EDITLINE < DSKTOP` 或跨度 < 5）返回 `MalformedObject`；level 为 0 或
  超出深度返回 `InvalidArgument`；无 ROM 返回 `ROMNotLoaded`。

验证：

- `LegacyRPLTests` 新增 7 项：深度随 DSKTOP/EDITLINE 变化、栈指针不一致拒绝、按层复制
  level1/level2、BufferTooSmall 报告所需尺寸且不改缓冲、level/参数校验、核心内存中复合
  对象（list）遍历；该类 31 项全部通过。
- 当前工作区全量测试通过；`codegraph sync .` 与 Git 差异检查完成。

范围与下一步：

- 本切片仍是只读，不写栈、不分配对象；`RPL_Replace`/`RPL_Push`（写指针）与 `RPL_SkipOb`
  后续再迁移。下一片是暴露 get_status/press_keys/read_display/read_stack/cancel 的
  JSON-RPC 本机控制接口。

## 2026-09-04 — 记录 0166 — 暴露 JSON-RPC 本机控制接口

实现：

- 面向 AI POC 落地宿主侧控制协议：新增 `CalculatorControlService.swift`，包含 JSON-RPC 2.0
  编解码（`ControlJSONValue`/`ControlRequest`/`ControlResponse`）、白名单工具处理器
  `CalculatorControlHandler` 与 0600 权限、换行分隔请求/响应的 Unix domain socket 服务
  `CalculatorControlService`。
- 六个白名单工具：`get_capabilities`（机型/LCD 尺寸/51 键/工具表）、`get_status`（ROM 载入、
  关机、PC、cycles、栈深度）、`press_keys`（键名序列 + interval/hold，未知键拒绝）、
  `read_display`（131×80 像素 base64）、`read_stack`（按层对象 nibbles base64）与 `cancel`；
  均只调用宿主，不开放内存/文件/核心全局状态。
- `EmulatorSession` 增加 worker 支撑的非隔离只读访问器（`isROMLoaded`/`copyControlState`/
  `copyLCDPixels`/`readStackDepth`/`readStackLevel`），并把 `enqueueKeyTap`/`cancelKeyboardInput`
  标记非隔离，使任意队列可安全调用；`Emu48Worker` 增加对应 `queue.sync` 查询。`AppDelegate`
  启动时在 Application Support 下的 0600 Unix socket 监听，退出时停止。

验证：

- `CalculatorControlServiceTests` 9 项通过：能力表、状态、按键接受/拒绝与非法参数、LCD/栈
  base64、cancel、未知方法 -32601，以及真实 Unix socket 换行分隔 JSON 往返。
- 当前工作区全量 339 项 XCTest 与 24 项 Swift Testing 通过，0 失败；`codegraph sync .` 与
  Git 差异检查完成。

范围与下一步：

- 本接口是控制协议的宿主侧；TypeScript MCP 桥接与云模型转发仍属外部进程。`read_stack`
  目前返回原始 nibbles，数值/文本解码与真实 ROM 端到端按键验收留待集成；`press_keys` 不
  阻塞等待单个 tap 结果。阶段 5B 的 `RPL_Replace`/`RPL_Push` 与剪贴板仍在后续。

## 2026-09-04 — 记录 0167 — 将 AI/MCP POC 计划写入项目计划

- 在 `docs/PROJECT_PLAN.md` 阶段 5 下新增“附带 POC：AI/MCP 计算器控制”，明确标注为
  概念验证（POC）、不纳入阶段 0–8 兼容性验收门槛；记录 Swift 控制计算器 + 外部进程
  负责 AI 的架构、六个白名单 JSON-RPC 工具、首版安全边界、范围外项与 POC 级验收。
- 更新计划“最后更新”日期至 2026-09-04，并把 POC 宿主侧已完成状态与“当前工作”第 29
  项、开发日志记录 0166 相互衔接。
- 本记录仅修改中文项目文档，未修改源码；无需运行构建、测试或 `codegraph sync .`。

## 2026-09-04 — 记录 0168 — 为 AI 控制接口补充 LCD 文本位图

实现：

- 在 `LCDFrameDump` 新增 `textBitmap(pixels:width:height:)`：只输出 `#`/`.` 的
  纯网格文本（无 `.text` 的元数据头），复用既有行列渲染与尺寸/像素值校验，保持
  无副作用。
- `CalculatorControlService` 的 `read_display` 在返回 `pixelsBase64` 的同时新增
  `textBitmap` 字段，使非多模态模型无需理解二进制像素即可读取屏幕内容；网格渲染
  失败时省略该字段，不破坏原有像素响应。

验证：

- `LCDFrameDumpTests` 新增 `testEncodesTextBitmapWithoutMetadata`（3×2 网格精确
  输出）与 `testTextBitmapRejectsMismatchedDimensions`。
- `CalculatorControlServiceTests` 新增 `readDisplayReturnsTextBitmap`：以 131×80
  全量缓冲验证返回 80 行、首两行前缀正确；既有 `readDisplayReturnsBase64Pixels`
  保持通过。

范围与下一步：

- 本次只补文本位图；`read_stack` 的数值/文本解码、真实 ROM 端到端按键验收以及面向
  多模态模型的 PNG 渲染仍留待后续。白名单工具数量不变，仍为六个。

## 2026-09-04 — 记录 0169 — 为 AI 控制接口补充 LCD 截图与 Vision OCR

实现：

- 新增 `LCDImageRenderer`：把 0/1 LCD 帧缓冲按最近邻放大为黑字白底的灰度 `CGImage`
  并输出 PNG，无副作用；`read_display` 新增 `pngBase64`（131×80 放大 6 倍）作为
  多模态模型的屏幕截图。
- 新增 `LCDTextRecognizer`：用 macOS Vision `VNRecognizeTextRequest`（`.accurate`、
  关闭语言纠错）识别放大后的帧缓冲，按阅读顺序（行上→下、列左→右）返回文本与平均
  置信度。
- `CalculatorControlService` 新增白名单工具 `read_display_text`，返回
  `{ available, text, averageConfidence }`；OCR 函数可注入以便确定性测试，失败时
  返回 `available=false` + `error`，不抛协议错误。工具数由 6 增至 7。

验证：

- `LCDImageRendererTests` 5 项：放大尺寸、PNG 往返尺寸、非法像素值、尺寸不匹配与
  非正 scale。
- `LCDTextRecognizerTests` 1 项端到端冒烟：空白帧经 Vision 返回空文本。
- `CalculatorControlServiceTests` 新增 `readDisplayReturnsPNGScreenshot`（PNG 解码为
  786×480）与 `readDisplayText` 三项（识别成功/识别失败/无像素），能力表工具数改为 7。

范围与下一步：

- OCR 结果由系统 Vision 决定，具体点阵小字的识别精度仍需真实 LCD dump 端到端验收；
  `read_stack` 数值/文本解码与真实 ROM 按键验收仍待后续。

## 2026-09-04 — 记录 0170 — 新增 AI 控制接口命令行客户端

实现：

- 新增 `script/mac50g-control`（Python 3，仅标准库）：经 0600 Unix domain socket 以
  JSON-RPC 2.0 调用运行中 app 的七个白名单工具，提供 capabilities/status/keys/
  display/display-text/stack/cancel/call 子命令，支持 `--socket`/`--timeout` 与
  `display --png PATH` 导出截图。
- 客户端显式半关闭写端并带默认 30s 超时；socket 不存在或等待超时时给出明确错误。

验证：

- `--help` 通过；socket 不存在时按预期报“无法连接…请确认 app 正在运行”。
- 对运行中 app 实测 `capabilities` 往返成功（返回机型/51 键/工具表）；`display-text`
  与 `display --png` 因运行中 app 为旧构建（6 工具、无 read_display_text/pngBase64）
  未能端到端验证，需重建并重启 app 后再验收。

范围与下一步：

- 该工具是 AI/MCP POC 的本机客户端；TypeScript MCP 桥接与云模型转发仍属外部进程。
- 真实 ROM 端到端 OCR 精度验收留待 app 重建后执行。

## 2026-09-05 — 记录 0171 — 修复控制接口只读访问器死锁

问题：

- 外部控制接口的五个只读访问器（`isROMLoaded`/`copyProbeState`/`copyLCDPixels`/
  `readStackDepth`/`readStackLevel`）原用 `queue.sync` 查询 worker，但 worker 的
  `run` 循环是**永不返回**的串行队列块；`queue.sync` 会永久阻塞，导致
  `get_status`/`read_display`/`read_display_text`/`read_stack` 无响应，并进而塞满
  `listen` backlog 使后续连接 `Connection refused`。`sample` 抓栈确认：控制服务线程
  停在 `_dispatch_sync_f_slow`，worker 线程停在 `run` 循环的 `Thread.sleep`。

修复：

- 新增 `ControlQueryMailbox` 与 `performControlQuery`（信号量同步等待）；`run` 循环在
  空闲点新增 `processControlQueries()` 排空邮箱，五个只读访问器改走该邮箱，不再用
  `queue.sync` 与运行中的 run 块竞争串行队列。

验证：

- 重建并重启 app 后，`status`/`display`/`display --png`/`display-text` 均即时返回；
  `display --png` 导出 786×480 灰度 PNG。
- 真实 ROM 下 `status` 返回 `shutdown=true`、`romLoaded=true`；`display-text` 经 Vision
  返回文本（平均置信度 1，但 6×8 点阵识别内容与屏幕实际文字有误，精度待提升）。
- 全量 347 XCTest + 29 Swift Testing 通过，0 失败。

## 2026-09-05 — 记录 0172 — 提取 HP 50g SYSTEM 6/7/8 点阵字库

调查：

- 更正入口含义：`DOMINIFONT=0x026FE` 是 Type 27 MiniFont 对象的 prolog/执行入口，
  不是接收字符码并向 LCD 绘图的字符发生器；复用 Emu48 `DISASM.C` 反汇编所得首条指令
  为 `GOTO -0059F [0215F]`。本任务的 `FONT6`/`FONT7`/`FONT8` 实为 Type 30
  `DOEXT2=0x02BCC` 系统 Font 对象，三者与独立的 4×6 MiniFont 对象不能混同。
- 用既有 packed ROM 展开和 Q 机型 `Bank_FF` 映射扫描真实 2.15 `rom.49g`：三张表均在
  物理 bank 3。`SYSTEM 8`/`7`/`6` 对象 Saturn 地址分别为 `0x40D42`/`0x41D73`/
  `0x42DA4`，packed 文件偏移分别为 `0x0606A1 low`/`0x060EB9 high`/
  `0x0616D2 low`；字模起点分别为 Saturn `0x40D64`/`0x41D95`/`0x42DC6`。
- 每个对象的 size 字段为 `0x0101D` nibbles，头部 34 nibbles，随后固定 4096 nibbles：
  256 个字符按字符码直接索引，每槽 16 nibbles（8 字节、8 行、8 位槽宽），每行 bit 0
  为最左像素；真实三表的所有行字节高两位均为 0，所以有效宽度为 6。三表两两有
  244/227/248 个槽不同，确认是独立数据而非同表按高度截断。

实现：

- 把 `LegacyMemoryBus.c` 的 Q ROM 地址计算收敛为同一 helper；新增只读
  `hpemu48_legacy_resolve_rom_address` 与 `hpemu48_legacy_copy_rom_nibbles` C ABI，可显式给出
  bank-select 地址而不修改活动机器的 `Bank_FF`。
- 新增 `hpemu48_legacy_extract_hp50g_system_font`：校验 prolog、对象长度、高度、ID、
  `SYSTEM n` 名称和重复名称长度，再导出 256×8 行字节及完整 Saturn/展开/packed 定位元数据。
- 新增 `HP50gFontExtractor` SwiftPM 工具；从真实 ROM 生成
  `assets/hp50g-system-fonts-2.15.json`，含三张完整字模、HP 50g 0–255 字符码到 Unicode/
  控制字符说明映射、ROM SHA-256、位序和定位信息。ROM 本体仍为忽略的本地只读输入。
- 新增 `docs/HP50G_SYSTEM_FONT_EXTRACTION.md`，集中记录 ROM 身份、Q bank 映射公式、三表
  地址、对象与槽位格式、完整字符码语义、`DOMINIFONT` 纠正、提取 ABI、复现命令、真实
  LCD 证据和后续接入建议，避免后续 agent 重复逆向。

验证：

- 新增 `LegacySystemFontTests` 5 项，覆盖 Q bank/packed 高低 nibble 定位、不改变活动 bank、
  三表全量导出、损坏对象/小缓冲/非法参数/未载入 ROM；全量 352 项 XCTest 与 29 项
  Swift Testing 通过，0 失败。
- 真实 ROM SHA-256 为
  `b01c13e24a692f35e6087106d58ec205b4696d5b5e35d57f8f94015f8bb1f1ca`；导出结果每表
  均为 256 槽。
- 通过 JSON-RPC 键盘矩阵输入与 `read_display` 的 131×80 无副作用真实帧，以 6×8
  完整裁剪逐位比较 FONT8：`7` (`1F10080402020200`, x=0,y=16)、`A`
  (`0E11111F11111100`, x=0,y=64)、`→` (`0004081F08040000`, x=0,y=64)、`0`
  (`0E11191513110E00`, x=12,y=64) 全部精确相等；证据帧仅留在 `/tmp`，不提交运行状态。

范围与下一步：

- 未实现 EQW 大号比例/复合字库，也未把本次临时 LCD 验证输入保存为机器状态。
- `DOMINIFONT` 不存在任务假设的“字符码/高度/LCD 目标”寄存器 ABI；若后续研究 Type 27
  MiniFont 对象执行器的内部 RPL 调用约定，应作为独立任务，不能伪称为 FONT6/7/8 绘图 ABI。

## 2026-09-05 — 记录 0172 — 接入确定性字形匹配读屏

实现：

- 新增 `Mac50gHost/HP50gSystemFontData.swift`：从 `assets/hp50g-system-fonts-2.15.json`
  生成的 FONT6/7/8 静态字形（256×8 行字节）与字符码→显示符号映射。
- 新增 `Mac50gHost/HP50gGlyphMatcher.swift`：对 131×80 帧做 6 像素有效宽度的滑窗精确
  匹配（打包 6×h 位图指纹做 O(1) 查表），按 (行,列) 排序、去重叠，再按阅读顺序重建多
  行文本、列间空隙补空格。默认只匹配 FONT8。
- `CalculatorControlService.read_display_text` 改为先走确定性字形匹配，命中则返回
  `method="glyph"`、`averageConfidence=1`；无命中时降级到 Vision OCR（`method="vision"`）。

验证：

- `HP50gGlyphMatcherTests` 7 项：单字形、水平行顺序、多行、列空隙补空格、空白帧、
  尺寸不匹配、单字形单格定位。
- `CalculatorControlServiceTests` 新增 `readDisplayTextUsesGlyphMatching`，既有 OCR
  用例补 `method="vision"` 断言。
- 真实 ROM 端到端：`read_display_text` 对运行中机器返回确定性栈文本（6:/5:/4:/3: 13/
  2: "/1: "/C◄），`method=glyph`。全量 359 XCTest + 30 Swift Testing 通过，0 失败。

范围与下一步：

- 首版只读栈/编辑行；header 状态行与菜单软标签使用未提取的小号字体，FONT6/7/8 不匹配，
  暂不读（header 偶有 2 像素 `¨` 误报）。
- FONT6/7 已入数据表但匹配默认关闭，待按显示状态分区后再启用；EQW 大字库仍未提取。

## 2026-09-05 — 记录 0173 — 提取并接入 header Type 27 MiniFont

调查：

- 更正记录 0172 的范围判断：header 并非未知字库，而是记录 0172 已定位、但当时只写入
  调查文档而未导出的 Type 27 MiniFont。真实 ROM LCD dump 在 y=2、y=8 按 4 像素槽宽
  与其逐位匹配，确定性解出 `RAD XYZ HEX R= 'X'` 与 `{HOME}`。
- Type 27 对象位于 `Bank_FF=0x00006` 的物理 bank 3；对象 Saturn `0x40731`、展开偏移
  `0x0C0731`、packed `0x060398 high`，字模 Saturn `0x4073D`、展开 `0x0C073D`、packed
  `0x06039E high`。对象头 12 nibbles，随后为 256×6 nibbles；每 nibble 是 4 像素宽的
  一行，bit 0 为最左像素，字符码直接作为槽号。

实现：

- 新增 `hpemu48_legacy_extract_hp50g_minifont` C ABI，复用现有 Q bank 地址解析和 ROM nibble
  复制，校验 `DOMINIFONT=0x026FE`、size `0x00607` 与 ID，再导出 256×6 行字节和完整位置。
- `HP50gFontExtractor` 输出格式升至 v2，可一次生成 JSON 与 Swift；JSON 新增
  `miniFontLayout`/`miniFont`，`HP50gSystemFontData.miniGlyphs` 内嵌全部 256 个 4×6 字形。
- `HP50gGlyphMatcher` 新增 header 分区匹配：header 区（默认前 16 行）只匹配 Type 27，
  主显示区继续匹配 SYSTEM FONT8；菜单区先检测底部反相黑底块并验证顶边框横跨整屏，
  再局部反相匹配 Type 27。`read_display_text` 现可同时返回 header、主显示和标准菜单文本。

验证：

- `LegacySystemFontTests` 新增 Type 27 全量提取、精确地址、损坏 prolog 与小缓冲覆盖；
  `HP50gGlyphMatcherTests` 新增合成 header、真实 ROM header 固定像素以及 header/主显示区
  合并识别测试。
- 真实像素回归期望为 `RAD XYZ HEX R= 'X'\n{HOME}`，逐位精确匹配通过；菜单反色小字仍
  逐位解出 `EDIT VIEW RCL STO► PURGE CLEAR`；另验证缺少完整边框时不得误报。非标准菜单
  外观和第六行非空字符的裁剪行为仍未声称覆盖，EQW 大号比例/复合字库仍不在本任务范围。
- 全量 365 项 XCTest 与 30 项 Swift Testing 通过，0 失败。

## 2026-09-05 — 记录 0174 — 主显示区支持 MiniFont 字号

实现：

- `HP50gGlyphMatcher.recognizeDisplay` 主显示区在 SYSTEM FONT8 之外同时尝试 Type 27
  MiniFont（4×6），并对跨区域命中做统一去重。设置/模式对话框（如 CALCULATOR MODES）
  正文用 MiniFont，此前因主区只匹配 FONT8 而漏读。

验证：

- 真实 ROM CALCULATOR MODES 界面端到端：title、五个选项（Operating/Number Format/
  Angle Measure/Coord System/Beep…）、底部说明与六格菜单均已确定性读出；栈界面仍按
  FONT8 读出。全量 365 XCTest + 30 Swift Testing 通过，0 失败。

范围与下一步：

- 仍有零星小字误报（如装饰线被识别为 `¯`/`.`），以及 MiniFont 个别窄字形（如小写 `i`）
  未命中导致 `Radians`/`operating` 缺 `i`；FONT6/7 栈字号与 EQW 大字库仍未接入。

## 2026-09-05 — 记录 0175 — 规划 AI/MCP 桥接与 AI agent

内容：

- 新增 `docs/AI_MCP_AGENT_PLAN.md`：规划阶段 5 AI/MCP POC 尚未实现的两部分——
  `mac50g-mcp`（TypeScript stdio MCP server，7 个白名单工具 1:1 映射）与
  `mac50g-agent`（TypeScript 独立进程，可配置 Claude/OpenAI 的 LLM 工具循环 + 读回
  验证回环）。代码进入本仓库 `tools/` pnpm workspace 子项目，仍属外部进程、不参与
  SwiftPM 构建；宿主侧补充 `read_stack` 数值/文本解码为 v1 必做项。
- 同步修订 `docs/PROJECT_PLAN.md`：阶段 5 POC 段落把「TypeScript MCP 桥接与云模型
  转发…不在本仓库实现」改为「进入 `tools/` 子项目实现，仍属外部进程」，`read_stack`
  数值/文本解码移入 POC 范围，并更新「最后更新」日期与「当前工作」第 29 项。

范围与下一步：

- 本次仅新增/修订中文项目文档，未修改源码，无需构建、测试或 `codegraph sync .`。
- 后续按计划第 8 节切片推进：`tools/` 脚手架 → `mac50g-mcp` → 宿主侧 `read_stack`
  解码 → `mac50g-agent` 回路 → 真实 ROM 端到端验收。

## 2026-09-05 — 记录 0176 — 新增 tools pnpm workspace 与 shared socket 客户端

实现：

- 新增 `tools/` pnpm workspace（`pnpm-workspace.yaml`、根 `package.json`、
  `tsconfig.base.json`），`.gitignore` 追加 `node_modules/`；`dist/` 由既有规则忽略。
- 新增 `tools/packages/shared`（`@mac50g/shared`，ESM，零运行时依赖）：`types.ts`
  提供默认 socket 路径、7 个工具名与 `HP50gKey.rawValue` 的 51 个权威键名常量；
  `socket-client.ts` 提供经 Unix domain socket 调用宿主 JSON-RPC 2.0 的
  `ControlSocketClient`（每次请求建连并半关闭写端，与 `script/mac50g-control` 一致）。

验证：

- `pnpm install`、`pnpm test`（3 项 node:test，经临时 Unix socket 模拟服务验证
  result 解析、JSON-RPC error 拒绝与 socket 不存在拒绝）与 `pnpm typecheck` 均通过。

范围与下一步：

- 本片只落地 workspace 与 shared 客户端；`mac50g-mcp`（stdio MCP server + 7 工具映射）
  与 `mac50g-agent` 尚未实现，按计划第 8 节后续切片推进。

## 2026-09-05 — 记录 0177 — 新增 mac50g-mcp stdio 服务器与 7 工具映射

实现：

- 新增 `tools/packages/mac50g-mcp`（`@mac50g/mcp`，依赖 `@mac50g/shared` +
  `@modelcontextprotocol/sdk@1.30.0` + `zod@4`）。
- `src/tools.ts` 定义 7 个 MCP 工具（get_capabilities/get_status/press_keys/
  read_display/read_display_text/read_stack/cancel），用 zod 声明 inputSchema
  （press_keys 限 1–256 键、intervalMs 0–5000、holdMs 0–2000；read_stack 限
  level 1–1,000,000），`handleTool` 纯函数把 MCP 参数映射为宿主 JSON-RPC 调用
  （press_keys 使用 120s 超时），`registerTools` 注册到 `McpServer` 并把结果序列化为
  文本内容、错误返回 `isError`。
- `src/index.ts` 以 `StdioServerTransport` 启动，socket 路径取 `MAC50G_CONTROL_SOCKET`
  或共享默认值；附 `README.md`（构建/运行/Claude Desktop 注册示例）。

验证：

- `pnpm build`（shared→mcp 拓扑序）与 `pnpm test`（mcp 8 项 + shared 3 项）通过，
  覆盖 schema 校验、press_keys/read_stack/cancel 参数映射、未知工具抛错与注册不抛错。
- stdio 端到端冒烟：手写 `initialize` + `notifications/initialized` + `tools/list`
  经 stdin 得到协议 2024-11-05 的 serverInfo 与 7 个工具（draft-07 schema）完整列表。

范围与下一步：

- 本片只完成 MCP 桥接；宿主侧 `read_stack` 数值/文本解码与 `mac50g-agent` 尚未实现，
  按计划第 8 节后续切片推进。

## 2026-09-05 — 记录 0178 — read_stack 数值/文本解码

实现：

- `LegacyRPL.c` 移植 Emu48 Plus `STACK.C` 的对象转文本逻辑（`RPL_GetZInt`/
  `RPL_GetBcd`/`RPL_GetComplex` 与 `OnStackCopy` 的 DOCSTR 分支，仅保留 ANSI 路径），
  新增 C ABI `hpemu48_legacy_rpl_decode_object`：对 Integer/Real/Complex/String 输出
  可读文本，其余对象类返回 `Unsupported` + 空串；小数点固定为 `.`（不读 fnRadix 标志）。
  头部新增 `HPEmu48LegacyRPLObjectType` 枚举与函数声明。
- `CalculatorControlService.read_stack` 解码原始 nibbles，响应新增 `objectType` 与
  `text` 字段（可空、向后兼容，工具数仍为 7）；`script/mac50g-control` 的 `stack`
  子命令已直接展示解码结果，无需改动。

验证：

- 新增 `LegacyRPLDecodeTests` 12 项：正/负/零整数、无小数/带小数实数、复数、字符串、
  不支持类、非法参数、越界 nibble、截断与缓冲过小，均通过（实数/复数向量为手工
  按 `SetBcd` 编码构造，验证了 `RPL_GetBcd`/`RPL_GetComplex` 移植的精确性）。
- `CalculatorControlServiceTests` 新增 `readStackDecodesObjectText`，通过。
- 全量 377 XCTest + 31 Swift Testing 通过，0 失败；`codegraph sync .` 完成。

范围与下一步：

- 本片完成 `read_stack` 数值/文本解码；`mac50g-agent`（LLM 工具循环 + 验证回环）尚未
  实现，按计划第 8 节后续切片推进。

## 2026-09-05 — 记录 0179 — 新增 mac50g-agent 与 LLM 工具循环验证回环

实现（对应计划第 8 节切片 5–7）：

- 新增 `tools/packages/mac50g-agent`（`@mac50g/agent`，依赖 `@mac50g/shared` +
  `@modelcontextprotocol/sdk` + `@anthropic-ai/sdk@0.123` + `openai@7.10`）。
- `providers/provider.ts` 定义 `LLMProvider` 抽象与 `ConversationMessage`/`ToolCall`
  中性消息模型；`claude.ts`/`openai.ts` 实现 Claude（messages + tool_use）与 OpenAI
  （chat + function calling），并提供可测试的 `toAnthropicTools`/`toOpenAITools` 转换。
- `mcp-client.ts` 以 MCP 客户端（`Client` + `StdioClientTransport`）拉起 mac50g-mcp，
  工具调用结果自动解析为 JSON；`system-prompt.ts` 注入权威键名、RPN 硬约束与示例。
- `agent.ts` 实现 LLM 工具循环：启动取工具表/键名 → 逐轮执行工具调用并回填 →
  结束时读回；`verify.ts` 做 settle 等待后读 `read_display_text`/`read_stack` 形成
  证据与 `verified` 标志，并聚合 `press_keys` 的按键序列。安全护栏：最大迭代轮数、
  稳定等待、退出时关闭 MCP；密钥只读环境变量（`ANTHROPIC_API_KEY`/`OPENAI_API_KEY`）。
- `index.ts` 提供 CLI（`--provider`/`--socket`/`--server`/`--settle-ms`/
  `--max-iterations`），附 README。

验证：

- `pnpm build` 与 `pnpm test` 通过：workspace 共 17 项（shared 3 + mcp 8 + agent 6），
  覆盖工具模式转换、系统提示词、按键聚合、工具循环读回证据与最大迭代抛错（用
  `FakeLLMProvider`/`FakeMCP` 确定性验证，不依赖 API 密钥）。

范围与下一步：

- 本片完成 agent 回路；剩余计划切片 8——MCP 工具对运行中宿主做真实 socket 冒烟 +
  真实 ROM 端到端验收（需 app 运行与 API 密钥）——仍待执行。

## 2026-09-05 — 记录 0180 — mac50g-agent 支持 DeepSeek 与网页对话框

实现：

- 新增 `tools/packages/mac50g-agent/src/providers/factory.ts`：`createProvider(name,
  { apiKey, model, baseURL })` 统一构造 provider；`deepseek` 复用 OpenAI 兼容格式与
  官方端点 `https://api.deepseek.com`、默认模型 `deepseek-chat`。`OpenAIProvider`
  构造函数增加可选 `name`（默认 openai）。
- `index.ts` 重构为用工厂构造 provider，新增 `--provider deepseek`、`--model`、
  `--base-url` 与 `--web`/`--port`；密钥/模型/端点分别读 `DEEPSEEK_*`/`OPENAI_*`/
  `ANTHROPIC_*` 环境变量。
- 新增 `web.ts`：本地 127.0.0.1 HTTP 服务，内嵌单页对话框（意图输入、供应商下拉、
  模型/API Key/Base URL、运行与取消），`POST /api/run` 复用现有 `runAgent` 驱动真实
  ROM 并返回 JSON 结果。此为 POC 工具网页界面，不改变计算器 app 的 AppKit 界面规约。

验证：

- `pnpm build`/`pnpm test` 通过：workspace 共 18 项（shared 3 + mcp 8 + agent 7），
  新增 `factory.test.ts` 验证三种 provider 构造。
- 网页服务冒烟：`GET /` 返回 200 与 3997 字节页面；`/api/run` 对缺字段与非法 provider
  分别返回 400 JSON 错误；启动日志打印访问地址。

范围与下一步：

- 端到端运行（网页/命令行真正驱动计算器 + DeepSeek）需 app 运行与 API 密钥，留待
  用户确认后执行。

## 2026-09-05 — 记录 0181 — agent 系统提示补充关机唤醒指引

实现：

- `tools/packages/mac50g-agent/src/system-prompt.ts` 硬约束新增一条：先调用
  `get_status`，若 `shutdown=true`（计算器关机）先 `press_keys` 按 `on` 唤醒再输入，
  避免冷机首跑卡在关机态。

验证：

- `pnpm --filter @mac50g/agent build` 与 `test`（7 项）通过。

## 2026-09-05 — 记录 0182 — mac50g-agent 网页界面改用 ai-elements-vue

目的：

- 用 [ai-elements-vue](https://www.ai-elements-vue.com)（Vue 3 + Vite + Tailwind
  CSS 4 + shadcn-vue）重写 agent 的网页界面，替换原先 `web.ts` 里写死的单页 HTML，
  提供对话式 AI 计算器控制界面。

修改文件：

- 新增 `tools/packages/mac50g-web/`（`@mac50g/web`）：Vite + Vue 3 + Tailwind 4 +
  shadcn-vue 骨架（`package.json`、`vite.config.ts`、`tsconfig.json`、
  `components.json`、`src/style.css`、`src/lib/utils.ts`），以及由官方 registry
  落盘的 ai-elements-vue 组件（conversation / message / prompt-input / tool /
  loader / suggestion）与 shadcn-vue 基础组件（button / collapsible / input-group /
  input / textarea）。
- 新增 `src/App.vue`、`src/components/ToolCallCard.vue`、`src/stream.ts`、
  `src/tool-summary.ts`、`src/types.ts`、`src/types/ai.d.ts`（最小 `ai` 类型垫片，
  不接入 Vercel AI SDK 运行时）。
- 新增 `tools/packages/mac50g-agent/src/events.ts`：定义 `AgentEvent` 进度事件。
- 修改 `agent.ts`：`runAgent` 增加可选 `onEvent` 回调，逐步发布状态、工具调用、
  读回、答案与证据；`verify.ts` 的 `readBack` 通过 `onEvent` 把「读取屏幕/读取栈」
  暴露为工具事件。
- 修改 `web.ts`：`GET` 静态托管 `mac50g-web/dist`，`POST /api/run` 改为 SSE 流式
  返回，客户端断开时中止运行。
- 修改 `index.ts`：新增 `defaultWebDist()` 与 `MAC50G_WEB_DIST` 环境覆盖。
- 修改 `mac50g-agent/README.md`，新增 `mac50g-web/README.md`。

行为变化：

- 网页界面由「单次 POST 返回 JSON」升级为「SSE 流式对话」：运行中逐步渲染工具卡片
  （注入按键 / 读取屏幕 / 读取栈），最终答案附屏幕文字与栈层解码，并显示
  「已由计算器验证」标记。
- 命令行模式保持不变：`runAgent` 不带 `onEvent` 时行为与原来一致。

验证：

- `pnpm install`、`pnpm -r build`、`pnpm -r typecheck`、`pnpm -r test` 全部通过；
  workspace 共 18 项测试（shared 3 + mcp 8 + agent 7），agent/mcp 测试 0 失败。
- mac50g-web `vite build` 与 `vue-tsc --noEmit` 通过（2515 模块）。
- 网页服务冒烟：`GET /` 返回新前端 `index.html`，CSS 资产 200；`POST /api/run` 对
  缺字段返回 400 JSON；启动日志打印访问地址。

范围与下一步：

- 端到端（真实 ROM 计算 + DeepSeek/OpenAI/Claude + SSE 逐事件渲染）需 app 运行与
  API 密钥，留待用户确认后执行。
- 读回目前仍用固定 settle 等待（宿主无「LCD 已更新」信号），属 POC 级；后续可接
  `AI_MCP_AGENT_PLAN.md` §7.2 的 idle 信号替换固定 sleep。

## 2026-09-05 — 记录 0183 — agent 排除截图工具并流式展示思考过程

目的：

- 文本模型无法理解图片，从面向 LLM 的工具面排除 `read_display`（截图），避免模型
  调用后拿到无法使用的 base64 图。
- 流式返回模型的思考（reasoning/thinking）与答复，让网页界面实时展示思考过程。

修改文件：

- `tools/packages/mac50g-agent/src/agent.ts`：新增 `EXCLUDED_LLM_TOOLS` 过滤
  `read_display`；`provider.complete` 接入流式回调，把思考增量映射为
  `reasoning_delta`、正文增量映射为 `answer_delta`。
- `tools/packages/mac50g-agent/src/events.ts`：新增 `reasoning_delta` /
  `answer_delta` 事件，移除原一次性 `answer` 事件。
- `tools/packages/mac50g-agent/src/providers/provider.ts`：新增
  `LLMStreamCallbacks`，`complete` 增加可选 `callbacks` 参数。
- `tools/packages/mac50g-agent/src/providers/openai.ts`：改为 `stream` 流式，捕获
  `reasoning_content`（DeepSeek）与 `content`，流式回调并增量拼接 `tool_calls`。
- `tools/packages/mac50g-agent/src/providers/claude.ts`：改为 `messages.stream()`，
  监听 `text`/`thinking`，用 `finalMessage()` 取最终 content。
- `tools/packages/mac50g-agent/src/system-prompt.ts`：补充「按键前先思考拆分 RPN
  序列、逐步注入并读屏核对」指引。
- `tools/packages/mac50g-agent/test/agent.test.ts`：新增 `read_display` 排除测试。
- `tools/packages/mac50g-web/src/types.ts`、`App.vue`，新增
  `src/components/ThinkingPanel.vue`：思考过程折叠面板 + 实时追加思考/答复。

行为变化：

- 面向 LLM 的工具面从 7 个降为 6 个（去掉 `read_display`），模型只能通过
  `read_display_text` 读屏。
- 推理模型（deepseek-reasoner / o 系列 / Claude 扩展思考）的 reasoning/thinking 以
  `reasoning_delta` 实时流入「思考过程」面板；最终答复以 `answer_delta` 实时流入
  消息正文；工具卡片仍实时渲染。

验证：

- `pnpm -r build` / `pnpm -r typecheck` / `pnpm -r test` 全部通过；workspace 共 19
  项测试（shared 3 + mcp 8 + agent 8），agent 新增 `read_display` 排除测试 0 失败。

范围与下一步：

- 非推理模型（如 deepseek-chat）本身无 `reasoning_content`，思考面板只在模型产出
  思考/计划文本时显示；工具卡片与流式答复仍提供过程可见性。
- 端到端流式思考展示需 app 运行 + 推理模型密钥，留待用户确认后执行。

## 2026-09-05 — 记录 0184 — agent 模型下拉选择、持久化与思考开关

目的：

- 把最大 LLM 迭代轮数从 12 提升到 100，避免复杂计算过早中断。
- 模型改为从 provider `/models` 接口拉取的列表做下拉选择（不再手填文本框）；配置
  持久化到 localStorage；模型选择与「是否开启思考」开关移到聊天输入框。

修改文件：

- `tools/packages/mac50g-agent/src/agent.ts`：`maxIterations` 默认 12→100；
  `AgentOptions` 增加 `thinking` 并透传给 `provider.complete`。
- `tools/packages/mac50g-agent/src/index.ts`：`maxIterations` 默认 100，新增
  `--thinking` 与帮助文本。
- `tools/packages/mac50g-agent/src/providers/provider.ts`：`LLMProvider` 增加
  `listModels()`，`complete` 增加 `thinking` 参数。
- `tools/packages/mac50g-agent/src/providers/openai.ts`：实现 `listModels()`；
  `thinking` 映射为 DeepSeek 的顶层 `thinking{type:enabled/disabled}` 或 OpenAI 的
  `reasoning_effort=medium`。
- `tools/packages/mac50g-agent/src/providers/claude.ts`：实现 `listModels()`；
  `thinking` 映射为 `thinking{enabled,budget_tokens:2048}`（`max_tokens` 4096）。
- `tools/packages/mac50g-agent/src/web.ts`：新增 `POST /api/models`（拉模型列表），
  `/api/run` 读取 `thinking`。
- `tools/packages/mac50g-agent/test/agent.test.ts`：Fake 类补 `listModels`。
- `tools/packages/mac50g-web/src/App.vue`：模型下拉 + 思考开关移到聊天框 footer，
  设置面板只留供应商/API Key/Base URL；localStorage 持久化；从 `/api/models` 拉取
  并自动刷新模型列表。
- `tools/packages/mac50g-web/src/stream.ts`：新增 `fetchModels`。
- `tools/packages/mac50g-web/src/types.ts`：`RunPayload` 增加 `thinking`。

行为变化：

- 网页端模型选择为下拉（数据来自 provider `/models`），不再是文本框；供应商/模型/
  密钥/端点/思考开关刷新后保持。
- 思考开关按 provider 映射：DeepSeek 用 `thinking{type}`，Claude 用扩展思考
  `thinking`，OpenAI 用 `reasoning_effort`。

验证：

- `pnpm -r build` / `pnpm -r typecheck` / `pnpm -r test` 全部通过；workspace 共 19
  项测试（shared 3 + mcp 8 + agent 8）0 失败。
- `/api/models` 冒烟：缺字段 400、非法 provider 400、无效密钥经 provider 返回
  「401 Authentication Fails」并作为 500 JSON 上抛。

范围与下一步：

- 端到端（真实密钥拉取模型列表 + 下拉选择 + 思考开关驱动真实 ROM）留待用户确认。

## 2026-09-05 — 记录 0185 — agent 工具调用失败改为回喂纠正而非中断

目的：

- 修复模型给 `read_display_text` 误传 `level` 等参数导致 MCP `-32602` 校验错误时
  agent 直接退出整轮的问题；单次工具调用失败应作为 `tool_result` 回喂模型并继续，
  而不是中断整个运行。

修改文件：

- `tools/packages/mac50g-agent/src/agent.ts`：工具调用包 try/catch，失败时把错误
  文本作为 `tool_result` 回喂（content 前缀「工具调用失败：」），`press_keys` 失败时
  不累计按键，循环继续。
- `tools/packages/mac50g-agent/src/events.ts`：`tool_result` 事件增加可选 `error`
  字段，`result` 改为可选。
- `tools/packages/mac50g-mcp/src/tools.ts`：`read_display_text` 描述明确「不接受任何
  参数；读取指定栈层用 `read_stack(level)`」，从源头降低模型误传 `level`。
- `tools/packages/mac50g-web/src/types.ts`、`App.vue`：`tool_result` 处理 `error`，
  失败的工具卡片显示「失败」与错误信息。
- `tools/packages/mac50g-agent/test/agent.test.ts`：新增工具失败回喂不中断测试
  （`StrictMCP` 模拟 -32602，`MessageRecordingLLM` 断言错误回喂）。

行为变化：

- 工具调用失败不再抛出中断整轮，而是作为带错误说明的 `tool_result` 回喂模型，模型
  下一轮可据错误纠正；前端工具卡片对失败调用显示「失败」与错误文本。

验证：

- `pnpm -r build` / `typecheck` / `test` 全部通过；workspace 共 20 项测试
  （shared 3 + mcp 8 + agent 9）0 失败，agent 新增工具失败回喂测试。

范围与下一步：

- 端到端（真实 ROM + 真实密钥，观察模型据错误纠正）留待用户确认。

## 2026-09-05 — 记录 0186 — agent 增加主界面恢复与睡眠误判处理

目的：

- 修复 agent 操作几次后误判计算器关机（实为低功耗睡眠或落在陌生界面）而卡住的问题；
  增加「按 on 回到主界面再操作」的异常恢复指引。

修改文件：

- `tools/packages/mac50g-agent/src/system-prompt.ts`：新增「异常恢复」段，明确
  `shutdown=true` 只是低功耗睡眠、不代表关机，每次新计算先按 on 取消残留输入回主
  界面，读屏空白/陌生界面时按 on 恢复；硬约束第 4 条改为结合 read_display_text 判断。
- `tools/packages/mac50g-mcp/src/tools.ts`：get_status 描述说明 shutdown 为低功耗
  睡眠（可按键唤醒）而非关机。
- `tools/packages/mac50g-agent/test/agent.test.ts`：新增异常恢复指引断言测试。

行为变化：

- 模型不再仅凭 shutdown 字段判定关机；每次计算前先 on 回主界面，读屏异常时按 on
  恢复后再操作，降低在菜单/半截输入中卡住和误判关机的概率。

验证：

- `pnpm -r build` / `typecheck` / `test` 全部通过；workspace 共 21 项测试
  （shared 3 + mcp 8 + agent 10）0 失败。

范围与下一步：

- 端到端（真实 ROM 观察模型在陌生界面/睡眠态下的恢复）留待用户确认。

## 2026-09-05 — 记录 0187 — 读屏支持反色（高亮选中项）识别

目的：

- 修复 `read_display_text` 无法识别反色字（白字黑底），导致菜单等高亮选中项读不出
  的问题。

修改文件：

- `Sources/Mac50gHost/HP50gGlyphMatcher.swift`：`systemFontMatches` 增加 `inverted`
  参数；新增 `invertedBands` / `invertedRows` 辅助，识别主显示区内「以黑为底」的
  连续行段；`recognizeDisplay` 对这些行段做 MiniFont 与 FONT8 反相匹配（字形完全落
  在行段内），与正色匹配互补，最后由 `dedupeAcrossRegions` 去重。
- `Tests/Mac50gHostTests/HP50gGlyphMatcherTests.swift`：新增反色选中项识别测试与
  「普通正文不被误判为反色」回归测试。

行为变化：

- 主显示区内整行反色的选中项（白字黑底，如列表菜单被高亮条目）现可被确定性字形
  匹配读出；正色正文不受影响，短黑线（分隔线等）因不足一个字号高度不会误匹配。

验证：

- `swift test` 通过 379 项测试 0 失败；字形匹配测试由 12 项增至 14 项（含新增 2 项
  反色相关）。

范围与下一步：

- 端到端（真实 ROM 菜单选中项读屏确认）留待用户观察确认。

## 2026-09-05 — 记录 0188 — agent 按键在界面同步高亮反馈

目的：

- 让 AI/MCP agent 经 `press_keys` 注入的按键在计算器界面上有可见反应：按键按下时
  屏幕按键像鼠标点击一样高亮，释放后恢复，不再只改变核心矩阵而界面毫无反馈。

修改文件：

- `Sources/Mac50g/CalculatorControlService.swift`：新增 `Notification.Name
  .mac50gControlKeyVisualState`；新增 `KeyVisualFeedback`/`ClearVisualFeedback`/
  `VisualReleaseScheduler` 三个 `@Sendable` 类型别名；`CalculatorControlHandler`
  增加可注入的 `visualKeyFeedback`/`clearVisualFeedback`/`scheduleVisualRelease`
  （默认在主队列发布通知 / 延迟调度释放）；`press_keys` 改为经
  `enqueueVisualKeyTap` 注入，按下即发反馈、按 `max(holdMs, 50ms)` 调度释放；
  `cancel` 额外发布清空视觉反馈。
- `Sources/Mac50g/CalculatorKeyboardCoordinator.swift`：新增 `aiPressedKeys` 集合与
  `setAIKeyVisual`/`clearAIVisual`；`refreshHighlights` 改为把 `router.activeKeys` 与
  `aiPressedKeys` 合并后同时应用到默认键盘面板与 KML 皮肤。
- `Sources/Mac50g/CalculatorViewController.swift`：`loadView` 注册
  `mac50gControlKeyVisualState` 观察者，把按下/释放/清空转发给协调器。
- `Tests/Mac50gAppTests/CalculatorControlServiceTests.swift`：新增 3 项测试，覆盖
  按下/释放顺序与时长、holdMs 为 0 时的最短 50ms 视觉保持、cancel 清空反馈；新增
  `VisualFeedbackRecorder` 线程安全记录器支撑 `@Sendable` 注入闭包。

行为变化：

- agent 按键的按下/释放现在会实时反映到默认 HP50g 键盘按键与 KML 皮肤的按下态；
  视觉保持最短 50ms 与 worker `KeyboardInputState.minimumHold` 对齐，避免闪瞬不可见。
- 取消（`cancel`）会同步清除全部外部控制按键的高亮，不与自定义快捷键高亮混淆。

验证：

- `swift build` 通过，无并发警告；`CalculatorControlServiceTests` 20 项通过（含新增
  3 项）；全量 `swift test` 通过：380 项 XCTest + 35 项 Swift Testing，0 失败。
- `codegraph sync .` 完成。

范围与下一步：

- 端到端（真实 ROM + mac50g-agent 驱动时观察按键逐次高亮）留待用户观察确认；视觉
  释放为固定时长近似，与 worker 实际释放时刻存在毫秒级偏差，属 POC 级，后续可按
  `AI_MCP_AGENT_PLAN.md` §7.2 的 idle/LCD 更新信号对齐。

## 2026-09-05 — 记录 0189 — 修正关机状态读取（以显示 DON 位而非 CPU 深睡眠）

目的：

- 修复关机状态读取错误：此前 `shutdown` 字段直接取自内核 `Chipset.Shutdn`（CPU
  低功耗深睡眠），而 HP50g 开机空闲时 CPU 会进入深睡眠、显示仍点亮，导致开机状态
  被误报为关机——界面显示 SHUTDOWN、agent 收到 shutdown=true，严重干扰 AI 判断。
  参考 Emu48 原版（`DDESERV.C`「HP off」、`EMU48DLL.C`「calculator off, turn on」等）
  以 `DON`（Display On）位判定关机。

修改文件：

- `Sources/Emu48LegacyCore/include/Emu48LegacyCore.h`：`HPEmu48LegacyProbeState`
  新增 `displayOn` 字段，与 `shutdown`（CPU 深睡眠）分离。
- `Sources/Emu48LegacyCore/LegacyPlatformProbe.c`：`probe_copy_state` 用
  `Chipset.IORam[BITOFFSET] & DON` 填充 `displayOn`。
- `Sources/Mac50g/CalculatorControlService.swift`：`get_status` 的 `shutdown` 改为
  `displayOn == 0`，即真实关机（屏幕关闭）。
- `Sources/Mac50g/CalculatorViewController.swift`：状态区按 `lcdDisplayOn` 区分
  `POWER OFF` / `SLEEPING` / `CORE RUNNING`。
- `Sources/Mac50g/RegisterInspectorWindowController.swift`：状态改为
  `off` / `sleeping` / `running`。
- `tools/packages/mac50g-mcp/src/tools.ts`：`get_status` 描述改为 `shutdown=true`
  表示已关机（屏幕关闭，按 on 开机）。
- `tools/packages/mac50g-agent/src/system-prompt.ts`：硬约束与异常恢复段改为
  `shutdown=true` 即关机、需先按 on 开机，移除「shutdown 只是睡眠」旧指引。
- 测试：`Tests/Emu48LegacyCoreTests/Emu48LegacyCoreTests.swift` 新增
  `testProbeStateDisplayOnTracksDONIndependentOfShutdown`；`Tests/Mac50gAppTests/
  CalculatorControlServiceTests.swift` 更新 `statusReflectsHostState` 并新增
  `statusReportsOnWhileCPUIsSleeping`；`tools/packages/mac50g-agent/test/agent.test.ts`
  同步断言。

行为变化：

- agent `get_status().shutdown` 只在计算器真正关机（显示关闭）时为 true；开机但 CPU
  深睡眠时返回 false，AI 不再误判关机。
- 界面状态区在开机空闲时显示 `SLEEPING`（而非误导的 `SHUTDOWN`），关机时显示
  `POWER OFF`。
- CPU 深睡眠 `shutdown` 字段保留原语义，worker 睡眠/唤醒循环不受影响。

验证：

- `swift build` 通过；新增回归测试 `testProbeStateDisplayOnTracksDONIndependentOfShutdown`
  通过（置 DON 后执行 OFF，断言 `shutdown==1` 且 `displayOn==1`）；全量 `swift test`
  通过，0 失败。
- `pnpm -r test` 通过（shared 3 + mcp 8 + agent 10，0 失败）。

范围与下一步：

- 端到端（真实 ROM + mac50g-agent 观察关机/开机态读取）留待用户确认。

## 2026-09-05 — 记录 0190 — agent 前端按时间顺序展示思考与工具

目的：修复所有轮次的思考累加到顶部展开面板、持续撑高内容导致界面跳动的问题。

实现：

- 网页消息使用有稳定 id 的活动序列，思考、工具与正文按事件到达顺序显示；只有同一
  段连续思考增量合并，模型状态边界、工具、正文与运行结束封存当前思考。
- 思考改为无边框单行摘要，点击展开完整文字；工具默认折叠并去除卡片边框，结果返回
  只原位更新工具状态和详情。用户手动展开的条目不会因流式更新被自动收起。
- 会话区域增加最小高度约束，内容增长使用即时跟随，避免弹簧滚动追赶。
- 新增纯活动序列回归测试与 web test 入口，覆盖多轮思考、工具/正文交错、迟到结果、
  空增量及结束封存。

验证：

- `pnpm test`：shared 3、mcp 8、agent 10、web 2，共 23 项通过。
  初次沙箱执行因 Unix socket listen EPERM 失败，获准扩展执行权限后全部通过。
- `pnpm --filter @mac50g/web typecheck` 与 `pnpm build` 通过；`codegraph sync .` 完成。
- 本次未进行浏览器真实流式会话的视觉验收；刷新已有 agent 网页可加载新构建，长会话
  手动展开与上滚阅读的实际体验仍待确认。未修改计算器原生 AppKit 或内核。

## 2026-09-05 — 记录 0191 — 读屏保留空白软键槽位

目的：修复底部软键按普通文字拼接导致空键丢失、AI 将后续功能误映射到前一个键的问题。

实现：

- 检测到 HP50g 完整底部菜单框后，按固定六槽分别重建文字，输出 F1–F6 与明确的
  `[空]` 占位；有白色内容但无匹配字形时返回 `[未识别]`，不误报为空。
- 无菜单的空白帧不生成占位；正文继续使用原识别路径。MCP 描述及 agent 提示同步
  明确 F1–F6 对应 soft1–soft6，不得将后续功能前移。
- 回归覆盖 F1 空/F2 非空、中间及尾部空槽、全空菜单、无菜单空白帧和完整菜单。

验证：

- 定向字形测试 16 项通过；全量 `swift test` 通过（382 项 XCTest，Swift Testing
  同样通过）；`swift build` 与 tools 的 `pnpm test` 通过。
- 现有未提交的真实 ROM APPS LCD dump 在本地增加临时断言后通过，直接确认
  F1–F4 空、F5 CANCL、F6 OK；临时断言已移除，未将该已有测试改动夹带提交。
- `codegraph sync .` 完成。首次测试受编译缓存沙箱权限限制，扩展执行权限后通过。
- 未进行新的真实 AppKit 启动或 AI 会话验收；需重新运行新构建应用才能使用修复。

## 2026-09-05 — 记录 0192 — 修复局部反显漏读与正文串行

目的：修复用户当前 PLOT SETUP 页的反显 Y-Slice 漏识别，以及 Indep/Depnd 与
Save Animation 被读成混杂乱码的问题。

根因与实现：

- 原反色入口要求整行超过半屏黑色且连续覆盖完整字高，窄反显字段根本不会参与匹配。
  改为在正文和 header 内直接进行正反色完整字形精确匹配，背景像素仍参与校验。
- 原去重优先接受靠上的匹配，字母局部偶然形成的点号/逗号抢先覆盖真实字形；现在
  优先接受同一基线有相邻字形支持的候选，再以稳定坐标顺序处理同分候选。
- 行聚合改为固定行首锚点，避免连续小于容差的错位字符把多行串成一行。
- 去重按字形实际非空列判断横向重叠，保留紧排括号；MiniFont 冒号/括号允许缺少
  右侧间隔列，支持紧贴反显框的 Type 冒号。
- 新增独立 HP50gInvertedDisplayTests，固定真实 131×80 dump；覆盖本页各字段、
  两种字体的窄/密集反显、普通正文不引入反色误字符及六槽 soft key 输出。

验证：

- 修复前固定 dump 回归失败，修复后通过；全量 swift test：385 项 XCTest +
  35 项 Swift Testing，0 失败。既有未提交测试只参与本地回归，不夹带提交。
- ./script/build_and_run.sh --verify 构建与启动通过；恢复时计算器处于关机态，经
  控制接口注入 on 唤醒后，实际 read_display_text 读回 Type: Y−Slice、EQ:Y1(X)、
  Indep:'X' Depnd:'Y'、独立 Save Animation 行以及正确六槽菜单，与原 LCD 图像一致。
- codegraph sync . 与 git diff --check 完成。

限制：点阵背景、反显框或复选框仍可能读成 ▒/█/下划线等图形字符；本次修复文字
遗漏、错位和串行，不将反显统一解释为“选中”，也不改变工具 JSON 契约。

## 2026-09-05 — 记录 0193 — AI 网页服务增加嵌入式启动握手

目的：为 Mac50g 原生 AI 助手窗口管理本地 agent sidecar 建立无固定端口的启动与
就绪契约，避免默认 8080 端口冲突。

实现：

- `startWebServer` 在传入端口 0 时使用系统分配的回环端口，返回实际 URL、端口和
  可等待的关闭函数；CLI 启动成功后输出单行 `MAC50G_AGENT_URL=<url>` 握手。
- 新增 `GET /api/health`，供 AppKit 宿主在加载 `WKWebView` 前确认服务已就绪。
- 新增真实回环 HTTP 测试，覆盖动态端口、健康响应、静态首页和显式关闭。

验证：

- `pnpm --filter @mac50g/agent test` 通过；`pnpm --filter @mac50g/agent typecheck`
  通过。测试需要本机回环监听权限。

## 2026-09-05 — 记录 0194 — 在 AppKit 窗口内嵌 AI 前端

目的：把独立浏览器中的 AI 对话界面整合进 Mac50g，消除计算器与 agent 前端之间的
窗口和启动流程割裂。

实现：

- 新增纯 AppKit `AIAssistantWindowController`，以 `WKWebView` 承载现有 Vue 前端，
  提供启动进度、失败原因与重试界面；只允许导航到动态分配的 127.0.0.1 同源地址。
- 新增 `AIAgentSidecar`，首次打开窗口时解析 Node、agent、MCP 和 web 构建产物，
  通过 `Process` 启动 `--web --port 0`，读取握手 URL；应用退出时终止 sidecar。
  启动代次隔离避免旧进程的迟到退出回调污染新一轮重试。
- Window 菜单增加 `AI Assistant`（Command-Shift-A）；窗口尺寸与位置可恢复。
- 开发构建入口先执行 tools workspace build，并在开发/发布 Info.plist 允许本机网络。
- 新增路径覆盖与回环 URL 握手测试；显式环境变量优先于开发仓库和应用资源路径。

验证：

- `swift build` 与 `AIAgentLaunchConfigurationTests` 通过。
- `./script/build_and_run.sh --verify` 完成 Vue/TypeScript、Swift 构建和 AppKit 启动；
  真实 Window 菜单显示 AI Assistant，打开后 sidecar 监听系统分配端口，健康检查返回
  200，WKWebView 可见供应商、API Key、建议问题、输入框与模型控件。

限制：当前开发版复用本机 Node 20+ 与仓库 pnpm 依赖；公开发行包仍需内置并签名独立
Node helper、把 agent/MCP 打成无 node_modules 的 bundle，并补齐第三方许可材料。

## 2026-09-06 — 记录 0195 — AI 助手凭据迁入 Keychain 并完善 sidecar 回收

目的：避免内嵌前端继续把 API Key 明文写入网页 localStorage，并保证动态回环端口和
应用异常退出不会造成设置丢失或遗留 agent 进程。

实现：

- 新增按 bundle identifier 和供应商隔离的 Keychain generic-password 存储，使用
  when-unlocked 可访问级别；空值删除对应项，不配置共享 access group。
- `WKScriptMessageHandlerWithReply` 只接受当前 127.0.0.1 origin 的主 frame，请求体
  仅允许 deepseek/openai/claude 的 read/write；前端检测原生桥时不再把密钥写入
  localStorage，普通浏览器模式仍按供应商使用浏览器本地存储。
- provider/model/baseURL/thinking 经另一条受同源限制的桥写入 UserDefaults，解决
  `--port 0` 每次产生不同 web origin 后普通 localStorage 无法跨启动恢复的问题。
- AppKit 为 sidecar stdin 保持专用父进程存活管道；Node 仅在宿主设置
  `MAC50G_PARENT_PIPE=1` 时监听 EOF，并在 EOF/SIGTERM/SIGINT 后关闭 HTTP 服务，
  保留普通独立网页模式。旧启动代次回调继续由 generation 隔离。
- 增加 Swift 假存储桥接测试和前端 native/browser 凭据分流测试。

验证：

- Swift XCTest 390 项与 Swift Testing 35 项全量通过，其中 Keychain/设置桥接定向测试
  3 项通过；tools 测试 26 项通过（shared 3、web 4、MCP 8、agent 11），
  `pnpm typecheck` 和 `pnpm build` 通过。
- 真实 AppKit 窗口重启后在新动态端口完整加载，供应商、模型与 Keychain 凭据均恢复，
  证明设置不依赖端口 origin；API Key 仅以密码点显示。
- 记录宿主 PID 95298、agent PID 96026 和 MCP PID 96192 后再次运行启动脚本；宿主
  退出产生 stdin EOF，旧 agent 与 MCP 均自动退出。另清理了修复前遗留的孤儿 sidecar。

## 2026-09-06 — 记录 0196 — 内置 agent 按需加载 HP 50g 章节技能

目的：把官方 HP 50g User's Guide 转换成文本、按章归纳成技能，并让 mac50g 内置智能体
按需加载当前章节，避免把整本手册塞进上下文（“总索引 + 每章一个技能 + 按需跳转”）。

实现：

- 用 `pdftotext` 把 `reference/hp50g-users-guide-en.pdf`（887 页、27 章）抽取为每章文本，
  放在 gitignore 的 `.build/skill-work/ug/01-*~27-*.txt` 作为本地工作输入，不入库，
  不复制受版权保护的手册正文。
- 在 `.dsh/skills/` 新增 28 个技能 markdown：总索引 `hp50g-user-guide`（含 RPN 规则、
  7 个控制工具与 27 章分技能目录）+ 27 个 `hp50g-chNN-*`（每章一份中文正文：该章做什么、
  入口菜单/Shift、按键序列、可用 `press_keys` 驱动的示例与 `read_display_text`/`read_stack`
  验证方式、注意事项）。frontmatter 用 `name`/`description`/`whenToUse`，与 DSH 技能同构。
- `mac50g-agent` 新增 `src/skills.ts`：解析 frontmatter；`resolveSkillsDir()` 依次取
  `MAC50G_SKILLS_DIR`、向上找含 `.git` 的仓库根的 `.dsh/skills`、回退到相对模块路径；
  `listSkills()`/`loadSkill()` 读目录并校验 name/description（kebab-case）。
- `src/agent.ts`：技能目录存在时向 LLM 追加 `list_hp50g_skills`（目录）+ `load_hp50g_skill`
  （正文）两个本地工具，并在工具循环内按名称拦截处理，不转发给 MCP；`AgentOptions` 增加
  `skillsDir`，默认沿用推导结果。
- `src/system-prompt.ts`：存在技能工具时在提示词中补充章节技能指引，提醒先列目录、只加载
  当前章节、键名仍以计算器读回与 `get_capabilities().keys` 为准。
- `test/skills.test.ts` 新增解析/列举/加载/目录推导测试；`test/agent.test.ts` 新增
  技能工具暴露与按需加载拦截测试；README 增加技能与 `MAC50G_SKILLS_DIR` 说明。

验证：

- `pnpm typecheck` 全通过（shared / mac50g-web / mac50g-mcp / mac50g-agent）。
- `pnpm test` 全通过：shared 3、mac50g-web 4、mac50g-mcp 8、mac50g-agent 18（0 失败）。
- 从 `tools/` 运行 `resolveSkillsDir()` 解析到仓库根 `.dsh/skills`，`listSkills()` 返回 28，
  `loadSkill()` 成功读回 `hp50g-user-guide` 与 `hp50g-ch03-real-numbers` 正文。
- 当前 DSH 会话的技能目录已出现全部 28 项（含总索引），确认 `.dsh/skills` 被正常扫描。

限制：技能正文基于 `pdftotext` 抽取的原文由子代理归纳，个别菜单/软键/键位名称最终应以
计算器读回与 `get_capabilities().keys` 为准；官方 PDF 受版权保护，仅作为本地开发输入，
不进入发布制品。

## 2026-09-06 — 记录 0197 — read_display_text 读不出大字旋转栈数值时回退读栈值

目的：HP 50g 大字库 RPN 栈把数值旋转 90° 绘制（竖排窄字形），确定性字形匹配器只做
正向匹配、读不出这串数字，导致模型拿不到栈层数值。采用较小的改动：当主显示区墨迹
大量未被字形匹配器识别时，回退追加确定性读栈值，不改变字形匹配器既有行为。

实现：

- `HP50gGlyphMatcher` 新增纯函数 `mainRegionUnrecognizedRatio`：统计 header 与底部菜单
  之间主显示区的墨迹，减去被字形匹配器（SYSTEM FONT / MiniFont，正反两态）覆盖的墨迹，
  返回“未识别墨迹占比”。大字旋转栈数值无法匹配 → 占比趋近 1；普通小字界面 → 低。
- `CalculatorControlHandler`：`read_display_text` 在 glyph 文本非空且
  `mainRegionUnrecognizedRatio > 0.5` 时，追加 `readStackSummary()`（逐层 `N: <解码值>`），
  `method` 记为 `glyph+stack`；否则维持 `glyph`。`readStackSummary` 只读、无副作用，
  复用既有 `decodeStackObject` 解码 RPL 对象。
- 新增 `Tests/Mac50gHostTests/HP50gUnrecognizedRatioTests.swift`（4 项：空白帧为 0、
  不可解码主墨迹占比高、底部菜单被排除、可识别字形占比低），并在
  `Tests/Mac50gAppTests/CalculatorControlServiceTests.swift` 增加回退读栈的集成测试。

验证：

- `swift build` 通过；`swift test` 全量通过：XCTest 390 项 + Swift Testing 40 项，0 失败。
- 回退路径单测证明：主区含不可解码墨迹且栈层 1 为 Real 12.5 时，`read_display_text`
  返回 `method = glyph+stack`，文本含 `1: 12.5`；`readDisplayTextUsesGlyphMatching`
  等既有用例仍走 `glyph`。

限制：判定阈值 `> 0.5` 为启发式，针对旋转大字栈（未识别占比约 1）可靠；若后续发现
图形/绘图屏也被追加栈值造成噪音，可上调阈值或按界面类型收紧。字形匹配器本身仍只支持
正向字形，真正的旋转字形识别留待后续。

## 2026-09-06 — 记录 0198 — 按键保持时长按计算器时间折算，跟随运行速度

目的：

- 用户反馈高倍速（5×～20×，1× 正常）下按键出现“连按”，AI/MCP `press_keys`
  注入按住方向键滚动菜单时重复量过大。根因是按键保持与最短释放都按墙钟时间计：
  倍速 N× 时同样的墙钟按住时长在计算器内部相当于 N 倍时长，被 ROM 当作过长
  按住，按机器时间节奏触发过量重复键。

实现：

- `KeyboardInputPipeline.process` 增加 `speedMultiplier`（默认 1.0，行为不变）；
  内部新增“计算器时间”时钟，把两次 process 之间的墙钟增量 × 当前倍速积分推进。
  最短保持（`KeyboardInputState.minimumHold`，0.05s）与 tap 的 `holdDuration`
  均按计算器时间计，矩阵释放截止与 active tap 到期都在计算器时间域判断，使
  任意运行倍速下一次点按保持相同长度的计算器时间（1× 下与修改前完全一致）。
- `KeyboardInputState` 补充注释：所有 `at` 时间与 `minimumHold` 为计算器时间，
  由 `KeyboardInputPipeline` 把墙钟按倍速折算后传入。
- `Emu48Worker.drainKeyboardInput` / `cancelQueuedKeyboardInput` 按 stateLock
  中的当前 `speedMultiplier` 调用 process。
- `holdMs` 语义从墙钟毫秒改为**计算器毫秒**（倍速无关，1× 下等于墙钟毫秒；
  N× 下墙钟按住时长按 1/N 折算）；`intervalMs` 保持墙钟毫秒，只决定注入节奏，
  不随倍速折算。同步更新 `CalculatorControlService`、`EmulatorSession` 注释，
  `docs/AI_MCP_AGENT_PLAN.md` 工具表说明与 `tools/packages/mac50g-mcp` 的
  `tools.ts` 参数描述。

验证：

- 新增 4 项 `KeyboardInputPipelineTests`：20× 下 0.1 计算器秒 tap 约 0.005
  墙钟秒即到期释放；0.5× 下需约 0.2 墙钟秒；20× 下快速物理点按的最短保持约
  2.5ms 墙钟到期；倍速中途切换按墙钟增量 × 当时倍速积分，总计算器时长不变。
  原 8 项保持通过（合计 12 项 0 失败）。
- 全量 `swift test --disable-sandbox` 0 失败：XCTest 394 项（含新增 4 项）与
  Swift Testing 40 项；`swift build --disable-sandbox` 通过；tools
  `pnpm typecheck` 与 `pnpm test`（shared/web/mcp/agent）全部通过。

限制：实体键盘与鼠标点击的真实按住时长由用户动作决定，本修改只保证宿主自持的
保持（tap 时长、最短保持）不随倍速放大；高倍速下菜单滚动的可见结果留给用户
在真实运行中人工验收。

## 2026-09-06 — 记录 0199 — 控制接口新增 hold_key 按住/释放按键

目的：

- 支持“按住一个按键再按另一个”的组合键场景（如按住 `leftShift` 再按 F1，或按住
  `rightShift`/`alpha` 输入副功能），此前 `press_keys` 只有 tap（按后自动释放）语义，
  AI/MCP agent 无法表达和弦。

实现：

- `CalculatorControlHost` 新增 `holdKey(_ key: HP50gKey, down: Bool)`；`EmulatorSession`
  提供 `nonisolated holdKey`，按每键独立来源 `control/<key>` 走 worker `.change` 路径，
  因此可同时按住多个键（多来源互不覆盖）；`cancel`/退出/失焦沿用既有路径释放全部。
- `CalculatorControlHandler` 新增 `hold_key` 分派与 `heldKeys` 状态：`down=true` 按下并
  保持（幂等），`down=false` 释放；返回 `{accepted,key,down,held,heldKeys}`，未知键名
  返回 `accepted=false` + `reason`；按下/释放各发一次视觉高亮，`cancel` 清空 heldKeys
  与视觉。
- `get_capabilities().tools` 由 7 增至 8（插入 `hold_key`）；新增 `string`/`bool` 参数
  解析助手。
- 测试：`CalculatorControlServiceTests` 增加 4 项——按下/释放的状态与视觉、重复按下与
  未知键幂等、`down` 缺省报错、`cancel` 释放按住键并清理视觉；`capabilities` 工具数
  断言改为 8。

验证：

- `swift test --disable-sandbox --filter CalculatorControlServiceTests` 通过（25 项 0
  失败）；全量 `swift test --disable-sandbox` 通过（XCTest 394 项 + Swift Testing
  44 项，0 失败）。

限制：真实组合键（Shift+F1 的副功能）的屏幕可见结果仍需在真实 ROM 下人工验收；本提交
只落宿主与协议层，MCP 工具、agent 提示与技能文档在后续提交补齐。

## 2026-09-06 — 记录 0200 — mac50g-mcp 与 shared 新增 hold_key 工具映射

目的：

- 把宿主侧已落地的 `hold_key` JSON-RPC 工具经 `mac50g-mcp` 暴露为 MCP 工具，使任意
  MCP 客户端与内置 agent 都能表达“按住一个键再按另一个”的组合键。

实现：

- `tools/packages/shared/src/types.ts`：`TOOL_NAMES` 由 7 增至 8（`press_keys` 后插入
  `hold_key`）。
- `tools/packages/mac50g-mcp/src/tools.ts`：新增 `holdKeySchema`（`key` 必填 + `down`
  必填布尔）、`hold_key` 工具描述（含按住左 Shift 再按软键的组合示例）与 `handleTool`
  的 `hold_key` 分支（1:1 映射宿主）。
- `tools/packages/mac50g-mcp/src/index.ts` 注释由 7 工具改为 8 工具。
- 测试：`tools.test.ts` 增加 `holdKeySchema` 校验（缺 `down`、空 `key` 拒绝）与
  `handleTool` 的 `hold_key` 参数映射；工具清单与注册计数断言同步为 8。

验证：

- `pnpm typecheck` 全通过；`pnpm test` 全通过（shared/web/mcp/agent，0 失败）。

限制：本提交只覆盖 MCP 桥接层；agent 系统提示与技能文档对组合键的指引在后续提交补齐。

## 2026-09-06 — 记录 0201 — agent 系统提示与按键记录支持 hold_key 组合键

目的：

- 让内置 `mac50g-agent` 知道并会用 `hold_key` 表达组合键（按住修饰键再按目标键），
  并在最终报告的“实际按键序列”里体现按住/释放，便于人工核验和弦。

实现：

- `tools/packages/mac50g-agent/src/system-prompt.ts`：在键名与 RPN 示例后新增“组合键
  （hold_key，按住再按）”说明，给出 `hold_key{leftShift,true} → press_keys{[soft1]} →
  hold_key{leftShift,false}` 示例，强调完成后释放、出错用 `cancel` 一键释放。
- `tools/packages/mac50g-agent/src/agent.ts`：工具循环里对成功的 `hold_key` 把
  `key↓`/`key↑` 记入 `keys`，与 `press_keys` 提取的普通键名一起组成最终按键序列。
- 测试：`agent.test.ts` 增加 2 项——系统提示包含 hold_key 指引、`runAgent` 把
  `leftShift↓/soft1/leftShift↑` 记入结果按键序列。

验证：

- `pnpm typecheck` 全通过；`mac50g-agent` 测试 20 项 0 失败。

限制：组合键的屏幕可见副功能结果仍依赖真实 ROM 下人工验收；skill 文档对组合键的
描述在后续提交补齐。

## 2026-09-06 — 记录 0202 — 技能文档补充 hold_key 组合键约定

目的：

- 让 HP 50g 章节技能向内置 agent 说明如何用 `hold_key` 表达手册里 `leftShift+X`/
  `rightShift+X`（`„X`/`…X`）这类“按住修饰键再按 X”的组合键，避免 agent 只会
  `press_keys` 而无法输入副功能。

实现：

- `.dsh/skills/hp50g-user-guide.md`（总索引，始终先加载）：工具表新增 `hold_key`，
  「RPN 与按键约定」增加“组合键（Shift/Alpha 按住再按）”说明与 `leftShift+down`
  的三段示例，并强调完成后释放、出错用 `cancel`。
- `.dsh/skills/hp50g-ch02-introducing-calculator.md`：「注意事项」补一条把章节内
  `„X`/`…X` 组合键映射为 `hold_key` 三段表达的约定（指向总索引）。

验证：

- 文档为技能说明，无自动化断言；`list_hp50g_skills`/`load_hp50g_skill` 仍能正常
  解析（frontmatter 未变）。

限制：仅更新总索引与键盘入门章；其余章节仍以 `„X`/`…X` 记号出现，agent 依赖总索引
约定翻译为 hold_key 三段，未逐章改写。

## 2026-09-06 — 记录 0203 — 同步计划文档与控制客户端到 8 工具（含 hold_key）

目的：

- 把 AI/MCP 控制接口从 7 工具升级为 8 工具（新增 `hold_key`）的事实同步到长期计划
  文档，并给本地控制客户端补 `hold` 子命令，便于人工/脚本驱动组合键。

实现：

- `docs/AI_MCP_AGENT_PLAN.md`：工具清单、架构图、目录结构、工具映射表（新增
  `hold_key` 行）、关键设计、安全边界、实施切片与验收标准中的“7”统一改为“8”，并补
  `hold_key` 的按住/释放语义与组合键三段式说明。
- `docs/PROJECT_PLAN.md`：POC 段落工具清单补 `hold_key`，“只读/受限工具”与“当前工作
  第 29 项”表述同步为 8 工具，补充 `hold_key` 组合键与取消释放的安全边界。
- `tools/packages/mac50g-mcp/README.md`：工具数 7→8，工具列表补 `hold_key`。
- `script/mac50g-control`：新增 `hold KEY [--up]` 子命令（默认按下并保持，`--up` 释放），
  头注释与示例同步 8 工具。

验证：

- `script/mac50g-control` 经 `ast.parse` 语法校验通过，`--help` 列出 `hold` 子命令；
  文档为文字同步，无自动化断言。

限制：真实组合键（Shift+F1 副功能）在真实 ROM 下的端到端可见结果仍需人工验收。

## 2026-09-06 — 记录 0204 — agent 支持视觉模式：把截图喂给多模态模型

目的：

- 文字识别（字形匹配 + Vision OCR）对复杂界面精确度不足；为多模态模型增加“把
  `read_display` 截图直接注入模型输入”的能力，非多模态模型仍回退到文字识别结果。
  判定方式由用户手动开关（`vision` 选项）控制，不做 provider/model 自动判定。

实现：

- `providers/provider.ts`：`ConversationMessage` 的 `tool_result.content` 由纯字符串扩展为
  `string | ContentPart[]`；新增 `ContentPart`（`text` 或 `image{mediaType,data}`）。
- `providers/claude.ts`/`openai.ts`：导出 `toAnthropicMessages`/`toOpenAIMessages`，
  tool_result 内容为图片块时分别转成 Anthropic `image` block（base64 source）与
  OpenAI `image_url`（data URL）。
- `agent.ts`：`AgentOptions` 新增 `vision`；工具面按 vision 过滤 `read_display`（关闭时
  剔除、开启时保留）；模型调用 `read_display` 且 vision 时用 `readDisplayContent` 把
  `pngBase64` 转成图片内容块注入消息（缺 png 回退文本）；系统提示传入 vision。
- `system-prompt.ts`：vision=true 时新增“视觉模式”指引（优先 read_display 看截图，
  read_display_text 作辅助）；通用读屏指引改为“视觉/文本模式”双表述。
- `index.ts` 增加 `--vision` CLI；`web.ts` `/api/run` 接受 `vision` 字段。
- 测试：新增 8 项——系统提示视觉指引、readDisplayContent 转换、Anthropic/OpenAI 图片块
  转换、vision 开/关工具面、视觉模式 read_display 结果作为图片注入消息；修正既有 3 处
  `m.content.includes` 因 content 联合类型需先做字符串收窄。

验证：

- `pnpm typecheck` 全通过；`mac50g-agent` 测试 26 项 0 失败；`pnpm test` 全通过
  （shared/web/mcp/agent）。

限制：默认 `vision=false`（文本模式，行为不变）；用户需在网页/CLI 手动开启。真实
多模态模型下“看截图读屏”的端到端效果待人工验收；DeepSeek `deepseek-chat/reasoner`
本身不支持图像，开启 vision 会报错，属用户自行选择。

## 2026-09-06 — 记录 0205 — 网页前端增加“截图”视觉模式开关

目的：

- 让用户在 AI 助手网页里手动开启/关闭“把截图喂给模型”的视觉模式，并随设置持久化。

实现：

- `mac50g-web/src/types.ts`：`RunPayload` 增加 `vision?: boolean`。
- `settings-store.ts`：`AssistantSettings` 增加 `vision?: boolean`，随原生/本地设置持久化。
- `App.vue`：新增 `vision` 状态、载入/保存、`watch` 与发送到 `/api/run`；在“思考”旁
  新增“截图”切换按钮（ImageIcon），标题说明需模型支持图像输入。

验证：

- `pnpm typecheck`（含 `vue-tsc`）通过；`pnpm test` 全通过。

限制：前端只负责把 vision 传给后端并持久化；实际截图注入行为由记录 0204 的 agent 决定。

## 2026-09-06 — 记录 0206 — 原生设置桥接持久化视觉模式

目的：

- 把网页“截图”视觉模式设置经原生桥接写入 UserDefaults，跨重启恢复，与 provider/
  model/baseURL/thinking 同一通道。

实现：

- `Sources/Mac50g/AICredentialStore.swift`：`AIAssistantSettings` 增加 `vision: Bool`，
  自定义 `init(from:)` 对缺失字段按 `false` 解码（旧设置向后兼容）；读/写 handler 增加
  `vision` 字段（写侧缺省按 false）。
- `Tests/Mac50gAppTests/AICredentialScriptHandlerTests.swift`：既有往返测试补 `vision`
  断言，新增“缺失 vision 默认 false”测试。

验证：

- 全量 `swift test --disable-sandbox` 通过：XCTest 395 项 + Swift Testing 44 项，0 失败。

限制：视觉模式仅控制 agent 是否喂截图；宿主侧设置只负责持久化，不做模型能力校验。

## 2026-09-11 — 记录 0207 — 提取 HP 50g RPL 命令地址表并识别 58 条内建命令

目的：

- 为推进「由真实 RPL 代数对象还原实际公式」（而非从像素 OCR），需要先回答两个
  问题：代数对象内部如何表达运算符，以及运算符对应的 ROM 地址从何而来。
  此前项目只有 Emu48 参考源码的 prolog 常量，没有任何命令地址来源。

实现：

- 新增 `docs/HP50G_RPL_COMMAND_TABLE.md`，记录本次实验得到的结构与清单。
  本次**未修改任何产品代码**，`read_stack` 对代数对象仍返回 `unsupported`。

验证：

- 在本地只读 ROM（`rom.49g`，2,097,152 字节，SHA-256 `b01c13e2…f1ca`）与运行中
  的 Mac50g 上，通过控制接口注入按键构造代数对象并 `read_stack` 取回 nibbles。
- 位序确认：`hpemu48_rpl_pack_nibbles` 以 `nibbles[0]` 为最低位，实测 `8 B A 2 0`
  → `0x02AB8`（`DOSYMB`）、`4 1 6 2 0` → `0x02614`（`DOINT`），与 `LegacyRPL.c`
  常量双向一致。
- 结构确认：`'X^2'`、`'X+2'`、`'X-2'` 三者的对象均为
  `DOSYMB │ DOIDNT "X" │ 常量(0x273C2) │ 运算符 │ SEMI`，运算符字段随运算变化，
  证明内部为 RPN 后缀序且命令即 5 nibble ROM 地址。
- 命令入口表定位：基址 nibble `0x17DCE0`、步长 32 nibbles、地址字段偏移 26、
  元数字段偏移 31；**59/59 已识别地址全部命中，无例外**。元数经交叉验证
  （`∫`/`Σ`=4、`∂`=2、二元函数=2、一元函数=1）。
- 共识别 58 条内建命令（59 条记录，`NEG` 占 #21/#22）与 6 条 `DOROMP` 库命令
  （`QUOT`/`REMAINDER`/`GCD`/`LCM`/`PSI`/`GAMMA`），后者的分类与 AUR 附录 I
  的 Size 列（`5.5` 库 vs `2.5` 内建）独立吻合。
- 排除了「入口表偏移 0/5 字段是名字指针」的假设：按名字表内 `ABS` 字符串位置
  反查记录全部字段，无任何字段接近。
- 记录两条操作要点：Syntax 错误对话框必须按 `F6` 才能取消（`on` 无效，曾导致
  一批 10 项级联失败）；系统标志 117 为 CHOOSE 框时菜单需用上下方向键滚动、
  `F6` 确认，`NXT` 无效。

限制：入口表仍有约 19 条未识别；偏移 0/5/10/15/20 字段含义未解出，未做推断；
表的起止边界未确认；其余库命令的 `(库号, 命令号)` 未系统采集；结论尚未接入
产品代码，代数对象解码、元数消费与公式渲染均待实现。实验脚本位于 `/tmp`，
未纳入仓库。

## 2026-09-11 — 记录 0208 — agent 侧落地 RPL 代数对象到公式的确定性解码

目的：

- 记录 0207 提取的命令地址表尚未接入，`read_stack` 对代数对象仍只返回
  `nibblesBase64`。为让 agent 直接读到公式而不从像素或屏幕文字推断，在 agent
  侧落地确定性解码，并现场验证效果。

实现：

- `tools/packages/shared/src/rpl-object.ts`：新增解码器，固化 prolog 常量、
  58 条内建命令地址、6 条 `DOROMP` 库命令与 ROM 小整数常量表；按 RPN 后缀序
  建表达式树，输出线性公式与 LaTeX。未收录地址、未支持数值类型、截断对象
  一律返回明确 `error`，不产出可能错误的公式。
- `tools/packages/mac50g-agent/src/stack-formula.ts`：把解码结果并入
  `read_stack` 的工具结果（补 `objectType=algebraic` 与 `formula`/`latex`）；
  宿主已给出 `objectType`/`text` 时自动让位，便于内核将来接入后收敛。
- `agent.ts` 在发布 `tool_result` 前统一富化 `read_stack` 结果；`verify.ts` 的
  读回证据纳入公式并计入 `verified`；系统提示新增一条「以 `formula` 为准、
  不从屏幕推断公式结构」的硬约束。
- 为支撑解码，另补两项实测：ROM 小整数常量表（`0`…`9`，`1`…`9` 满足
  `0x273B6 + (N-1)*12`，`0` 在 `0x273AB`；这些地址不在命令入口表内，不先判定
  会被误判为未知命令），以及 `DOINT` 的 BCD 位序（低位在前、末位为符号 nibble，
  实测 `12` → `[2,1,0]`、`345` → `[5,4,3,0]`、`1000` → `[0,0,0,1,0]`）。
- 新增测试：shared 13 项、agent 4 项，全部使用本次实验采集的**真实 nibbles**。

验证：

- `pnpm typecheck` 全通过（shared/mcp/agent/web）。
- `pnpm test` 全通过：shared 16、mcp 10、agent 30、web 4，0 失败。
- 现场演示（对真实运行中的应用构造对象后解码，4 个表达式）：

| 构造 | 宿主 `read_stack` | agent 解码后 |
| --- | --- | --- |
| `X^2` | 仅 `nibbleCount=29` | `X^2` / `X^{2}` |
| `X+2` | 仅 `nibbleCount=29` | `X+2` / `X + 2` |
| `SINH(X)` | 仅 `nibbleCount=24` | `SINH(X)` / `\sinh\left(X\right)` |
| `∫(1,2,X,X)` | 仅 `nibbleCount=63` | `∫(1,2,X,X)` / `\int_{1}^{2} X \, dX` |

限制：宿主内核仍未接入代数解码，`HPEmu48LegacyRPLObjectType` 枚举尚无代数类型；
`DOBINT`/`DOREAL`/`DOCMP` 因缺少实测位序证据明确返回未支持而非猜测；入口表仍有
约 19 条命令未识别；列表、程序与单位对象不参与公式还原。

## 2026-10-11 — 记录 0209 — 深度逆向模拟器 ROM 并更正符号表对齐

目的：

- 对用户指定的 `emu48/hp4950emurom/rom.49g` 做可重复的只读逆向，建立物理
  银行、启动、RPL、符号表及库名字索引证据，继续解答记录0207的未知项。

实现：

- 新增 `docs/HP50G_ROM_REVERSE_ENGINEERING.md`：记录样本SHA-256、16 bank
  布局、CPU/物理/packed地址映射、初始启动、RAM换银行trampoline、RPL对象、
  BUSCC解码限制、85条符号元数据及17个库；明确结构验证与运行证据的区别。
- 新增 `script/inspect_hp50g_rom.py`，使用标准库只读解析；先限定精确ROM摘要，
  导出库头、名字bucket/倒向索引/link、符号表、常量、字库头和bank摘要JSON。
  不修改ROM、机器状态或产品行为；再生证据只输出到`/tmp`。
- 新增`script/rom-disasm/`最小离线兼容桩，临时复制原`DISASM.C`即可编译，
  报告给出完整命令；无需依赖本轮临时目录。校验输入大小、参数与物理bank边界。
- 更正记录0207及其文档中的完整记录起点：旧`0x17DCE0+26`仍能读命令字段，
  但跨接了前一条名字。实际`/`记录起于物理nibble`0x17DCFA`，命令/元数/名字
  分别在`+0/+5/+18`，两个字段为相对处理入口，不是名字绝对指针。
- 直接从ROM解出XROOT、IFTE、APPLY、LNP1、MOD、RATIO等原未知标签；记录0208
  的产品解码器仍只支持原58条，本次未扩大产品支持范围。
- 更正常量与命令地址的银行解释：`0x273AB`、`0x39B58`等是CPU地址，实际对象
  在bank1的`0x673AB`、`0x79B58`。字库说明§8原bank0 `0x026FE`反汇编不能
  证明常驻bank1同名地址语义；bank1实际是压栈/续跳序列，绘字ABI未建立。

验证：

- REA固件扫描明确返回`capability_unavailable`（需要Linux/Binwalk），未产生
  成功REA Evidence ID；按技能继续使用原Emu48参考及直接二进制结构证据。
- 脚本执行通过：17个严格结构候选库、215条名字、214条倒向索引、27个非零
  名字长度bucket全部一致；2788个link槽含内部无名入口，不当作用户命令数。
- 85条元数据中80条非FFFFF入口、79个唯一入口；两个相对字段各47条归到共享
  物理入口`0x1773E8/0x178B3F`。10个小整数对象、四个字库头校验通过；错误
  SHA样本拒绝测试通过。ERABLE/CAS2的6条已知库命令与旧真实按键采样一致。
- 机械复用只读原`DISASM.C`，在`/tmp`编译兼容桩，核对启动配置、bank1续跳、
  RAM trampoline及两个相对入口的局部机器码；没有线性反汇编RPL数据冒充代码。
  持久化兼容桩重新编译无警告，与临时调查工具的选定输出逐字节一致；非法参数、
  截断输入与bank边界拒绝检查通过。
- 首次Swift测试因默认用户缓存目录不可写失败；将Clang/SwiftPM缓存改到`/tmp`
  后，定向真实ROM测试`testRepositoryROMExecutesThroughInitialMemoryConfiguration`
  通过，执行1项、0失败、未跳过：前10步累计89 cycles，I/O/P0配置正确。
  构建成功，存在原有的size_t转换及Swift Testing宏警告。
- 执行`codegraph sync .`及`git diff --check`，提交前仅暂存本次分析工具、报告、
  两份更正文档及本日志；保留原有测试、tools包文件与count_lines脚本改动。

限制与下一步：

- 未验证库CRC、无名link槽语义、元数据尾标志或两个处理入口的具体职责；17库
  仅覆盖内部驻留DOHSTR表的格式，不宣称为完整目录。
- 未动态观测最终选bank1的锁存瞬间；未完成CAS/数值算法反编译或新增实时LCD
  验收。后续可沿`314:02C` GCD建立对象感知调用图并进行确定性差分执行。

## 2026-11-08 — 记录 0210 — 补真实 ROM 反色菜单读屏回归测试

目的：

- 反色高亮菜单项（反显标题与正色列表项同屏）此前只有局部修复，缺少真实 ROM
  帧的回归覆盖，字体匹配调整时容易再次漏识别。

实现：

- `Tests/Mac50gHostTests/HP50gGlyphMatcherTests.swift`：新增
  `testRealROMMenuScreenRecognizesInvertedSelection`，用 131×80 的真实 APPS
  目录屏点阵（反色标题 `1.Plot functions…` 与正色 `Numeric solver` 等项）
  构造帧，断言两段文字都能被 `HP50gGlyphMatcher.recognizeDisplay` 识别。

验证：

- 定向运行
  `swift test --filter 'HP50gGlyphMatcherTests/testRealROMMenuScreenRecognizesInvertedSelection'`
  通过：1 项、0 失败。
- 全量 `swift test --disable-sandbox`：XCTest 395 项与 Swift Testing 44 项中，
  仅 `LCDTextRecognizerTests.testRecognizesBlankFrameWithoutObservations` 失败
  （Vision `perform` 抛 `nilError`，与本次改动无关，需在正常桌面会话复跑
  确认）；`HP50gGlyphMatcherTests` 其余用例全部通过。

限制：

- 该用例固定当前字体匹配实现能够识别的真实帧，不证明任意反色布局；
  Vision OCR 的失败未在本记录中修复。

## 2026-11-08 — 记录 0211 — 新增代码行数统计脚本

目的：

- 提供不依赖第三方工具的项目源码规模统计入口，便于进度汇报与迁移盘点，
  避免临时命令或统计口径不一致。

实现：

- 新增 `script/count_lines.sh`：优先调用 cloc，缺失时回退到兼容 macOS
  bash 3.2 的内置计数器；按扩展名归类，输出文件数、空行与非空行。
- 默认排除 `.git`、`.build`、`.swiftpm`、`.codegraph`、`node_modules`、
  `.pnpm-store`、`dist`、`docs`、`reference`、`emu48` 等目录；
  `--include-docs` 与 `--include-reference` 可放开对应目录，`--no-cloc`
  强制使用内置计数器。
- 使用 `find -print0` 读取路径，可处理含空格的目录。

验证：

- `script/count_lines.sh --help` 正常输出用法与选项。
- `script/count_lines.sh --no-cloc` 通过：214 个文件、4,706 空行、
  46,785 非空行（不含文档、参考源码与构建产物）。
- 默认 cloc 路径同样通过：249 个文件、47,258 行代码（cloc 另计入 Vue、Java、
  CSS、HTML 等扩展类型）。
- 初版未排除 `node_modules` 与 `.pnpm-store`，统计一度膨胀到 5,869 个文件；
  补齐排除项后复跑得到上述结果。

限制：

- `wc -l` 只统计以换行结尾的行，末行无换行时会少计一行；
- 不统计无扩展名文件，也不区分注释与代码行（未使用 cloc 时）。

## 2026-11-08 — 记录 0212 — 迁移 RPL_Push / RPL_Replace 并补齐栈写入 ABI

目的：

- 阶段 5B 第 1 项的剩余部分：对象导入、剪贴板和菜单写入需要把宿主缓冲区中的
  RPL 对象落到计算器数据栈；此前只有只读的 depth/pick。
- RPL_SkipOb 的地址遍历已经由既有 hpemu48_rpl_core_object_size 与
  hpemu48_legacy_rpl_object_size 承载，本轮补齐写入侧，不新增重复遍历实现。

实现：

- Sources/Emu48LegacyCore/LegacyRPL.c：新增 hpemu48_rpl_allocate_object
  （校验对象、调用无 GC 的 CreateTemp、按对象长度 Nwrite 复制）、
  hpemu48_legacy_rpl_push（校验 level ≤ depth+1，预留对象与 5-nibble 栈条目
  空间，更新 DSKTOP/AVMEM 并按 level 下移条目）和
  hpemu48_legacy_rpl_replace（校验 level ≤ depth，分配后改写对应栈条目指针）。
  失败路径不改变栈指针、AVMEM、TEMPTOP 或 RSKTOP。
- Sources/Emu48LegacyCore/include/Emu48LegacyCore.h：公开上述两个缓冲区式
  C ABI，不向宿主暴露核心地址。
- Tests/Emu48LegacyCoreTests/LegacyRPLTests.swift：新增 6 项测试，覆盖 Level 1/2
  插入、替换、参数与 ROM 校验、畸形对象回滚、临时区不足回滚，并核对新对象在
  TEMPTOP+1、长度尾字段为对象长度+6、AVMEM 递减与栈深度变化。

验证：

- 定向 swift test --filter LegacyRPLTests：37 项全通过，0 失败。
- 全量 swift test --disable-sandbox：XCTest 395 项与 Swift Testing 44 项；仅既有
  LCDTextRecognizerTests.testRecognizesBlankFrameWithoutObservations 因 Vision
  nilError 失败，与本次改动无关。
- git diff --check 通过。

限制与下一步：

- 本轮不接垃圾回收重试；临时区不足直接返回 OutOfMemory，不破坏运行中机器。
- 尚未提供 Swift 宿主封装、菜单入口或剪贴板接线；下一项按 5B.2 迁移
  HPHP49- 二进制头、packed byte/nibble 转换与 Level 1 对象导入导出。
