# 项目计划旧版进度与首版 POC

> **历史摘录。** 来自 `32ff8c7` 的项目计划第 9 节和阶段 5 首版 POC。下文的“当前”指各条写入时，
> 包括后来已完成或调整的任务。请以[现行计划](../PROJECT_PLAN.md#9-当前工作)和[迁移盘点](../EMU48_MIGRATION_AUDIT.md)为准。

## 9. 当前工作

阶段 0、阶段 1，以及阶段 2 的 CPU 状态、nibble 运算、Saturn 字段选择器、
HP50g 银行化 ROM 取指和单指令执行边界已经完成。接下来按以下小功能依次推进，
每项独立提交：

上述机型在 Emu48+ 中的用户功能、设备行为、调试工具、Win32 替代方案及迁移优先级，
统一记录在 [`EMU48_MIGRATION_AUDIT.md`](../EMU48_MIGRATION_AUDIT.md)。本节用于追踪
当前连续开发切片；两处状态不一致时，以开发日志中的最新验收记录为事实依据，并
同步修正迁移盘点。

1. **已完成：** HP50g `Q` 机型的银行化 ROM 取指。以 Saturn 20 位地址为输入，
   按照 Emu48 的 `Bank_FF`/`RomSwitch` 规则选择上下 ROM 视图，连续读取时在
   `0xFFFFF` 后回绕，并保持只读和确定性。
2. **已完成：** 单指令执行边界。已建立一次 step 的确定性取指、解码和状态
   提交契约；尚未实现的指令前缀明确返回未实现，不产生部分 CPU 副作用。
3. **已完成：** 第一组无需 MMU 的基础 opcode：P 控制族 `20`～`2F` 与
   `0C`/`0D`。已对齐二级分派、PC、周期和 carry 边界。
4. **已完成：** `SETHEX`/`SETDEC` 十六进制与十进制模式切换。已对齐二级
   分派、PC、周期、decimalMode 和其他 CPU 字段保持语义。
5. **已完成：** `GOTO` 相对跳转。已对齐 12 位有符号位移、PC 20 位回绕和
   周期，并验证真实 ROM 首条指令跳转到 `0x1F`。
6. **已完成：** `GOSUBL` 长相对调用。已对齐 16 位相对位移、8 槽环形返回栈、
   返回地址和周期；真实 ROM 第二步到达 `0x14F`。
7. **已完成：** Saturn `RESET` 前置模块配置状态模型。已建立 IOC、P0、BS、P1、
   P2 的完整配置 POD、存档复制/恢复 API 和内部 reset helper。
8. **已完成：** `80A` Saturn `RESET` opcode。已对齐三级分派、PC、周期和模块
   配置清除语义，且不误用全机硬复位 API。
9. **已暂停：** 单条手写 `LCHEX`。真实 ROM 在 `0x154` 的 `3400100` 仍作为
   回归锚点，但该指令改由整核移植后的 Emu48 分派执行，不再逐条重写 CPU。
10. **已完成：** CPU 源码编译探针。机械导入 Plus 版 `Types`、`Ops`、
    `Opcodes`、`Fetch`、`Apple.h`、`IO.h`，通过最小 Clang 兼容头和独立
    SwiftPM target 一次编译完整 opcode 跳表。
11. **已完成：** 原版 CPU 可链接执行与差分基线。通过最小宿主桩和状态快照直接
    驱动 `EvalOpcode`，已连续执行真实 ROM 的 GOTO、GOSUBL、RESET，并执行 LCHEX。
12. **已完成：** 原版 CPU 真实 ROM `MemoryBus` 首切片。已接通 ROM/
    `Bank_FF`、P0 RAM、映射/读写/CRC、Q 配置操作和同步 step；真实 ROM 前
    10 步精确通过，带外设空桩的 10 万步仅作为无崩溃烟雾测试。
13. **已完成：** 可运行 AppKit 宿主里程碑。应用可自动载入本地 ROM，在专用
    后台队列持续驱动原版 Emu48 `OPCODES`/`FETCH`，并向主线程发布运行状态；
    墙钟节流已按 Q 型 6,045,696 cycles/s 校准。worker 已能把 SHUTDOWN 作为
    睡眠状态，在不执行 opcode 的前提下推进设备 Timer 并于 WKE 后恢复同一会话。
    该里程碑只证明宿主运行与 Timer 睡眠闭环，不等同于 HP50g 完整启动或功能复刻。
14. **部分完成，仍阻塞运行正确性：** 已建立 Emu48 Plus `APPLE.C` 的独立迁移
    载体，移除 `o80BExt` 空桩，并按原版接通真实 ROM 首轮命中的 `0x38`、
    `0x2C`、`0x33`、`0x11`，同时接通 Q 型机型/屏幕查询。后续仍须按纯 CPU、
    64 位 ALU、RPL/内存、display、audio/network 和 Flash 分组机械移植；
    `0x10` OFF 的 CPU/WKE 判定及 worker Timer 睡眠推进与唤醒均已接通，任何
    未接宿主能力继续计入运行正确性阻塞。上游明确的 KEYDN/doslow/time/native/
    remote/data-streamer/ARM 兼容 no-op 及 `0x57`、`0x66`、`0x7F` 的
    状态副作用也已按原版接通；display 分组的 `0x30/31/32/34/35` 已恢复
    d0 page、刷新命令消费及 11 位 offset 往返，未知 selector 仍保持净 PC+3 回退。
    Q 型 `81B1` 与 BUSCC `0x00` 调用的 RPL2/LOOP2 已移除空桩并恢复 D0→A→PC
    两级读取；BUSCC `0x03/0x04` FALSE/DOFALSE 也已恢复 D.A 递减、D1 压栈、
    `FALSE=0x03AC0` 和 RPL 续跳。真实 ROM 不再因 PC 原地不动而停在
    “Recovering Memory”；恢复流程首个缺失的 BUSCC
    `0x09` 也已按 Emu48 恢复 ROM 检查时序、P/carry 状态和返回栈跳转。64 位 ALU
    `0x80`～`0x8A` 已按上游字段/寄存器编码接通；除零和大移位另以确定性边界消除
    宿主未定义行为。`0x06/0x07` MOVEDOWN/MOVEUP 也已按上游分块和重叠复制方向
    接通；`0x08` CREATETEMP 已用独立 Legacy RPL helper 恢复 Q 型系统指针、
    AVMEM、返回栈上移、link 字段和 no-GC 失败语义。仍待迁移其他纯 CPU、
    audio/network 和 Flash 分组。`0x40` 基础内存配置也已复用 Legacy MemoryBus
    的 `Reset/Config`，恢复 I/O `0x00100` 与 256KB P0 `0x80000` 原生布局。
    SD 已另起文件级 ABI 迁移：首切片用受约束宿主目录实现 Port 3 挂载、弹出、
    容量、`0x64` 卡检测和 `0x65` 写保护；`0x61 PORTTAG?` 也已恢复五类端口
    标签、D1 消费和未知标签失败语义；`0x62` 已支持 Global Name、String 和
    List 逐级目录探测及 D1 精确消费；ACCESSSD P=3/5/8/9/12 已接通临时
    String 读取、长度/空间、`HPHP49-X` 写入和删除；`0x66` 已按 C/carry ABI
    接通，并只允许格式化带专用安全标记的卡目录。`0x63` Filer 枚举仍继续推进。
15. **已完成：** `OUT=C` 外设桥首切片。已接通确定性 OR[11] 音频边沿队列、
    9 行键盘矩阵/ON 键扫描和外设状态快照；worker 已有锁保护输入 mailbox 和
    50ms 最短按键保持，AppKit 已接入数字、四则、Enter、小数点和 Esc→ON 的
    keyDown/keyUp；根视图已按实体 keyCode/屏幕键来源聚合，同键多来源不会提前
    释放。纯 AppKit 屏幕键盘已按 HP50g 分组完成全部 51 键，支持按下、拖出、
    拖回、释放和辅助功能操作；F1–F6、应用/方向区及 7×5 主键区均已可见，
    Alpha 和左右 Shift 也已使用独立主色。`HP50gKey` 后台定义和参数化矩阵基线
    已覆盖完整 51 键；Mac 实体键另已接入 F1–F6、方向、Delete→Backspace、
    Space 和 Tab→NXT。固定 AppKit 键盘的键帽副功能图例和音频播放尚未完成；
    Emu48 KML 皮肤兼容路径见第 18 项。
16. **部分完成，仍阻塞运行正确性：** Timer1/Timer2 已按 Emu48 的 Q 型规则接通
    确定性计数、控制寄存器、SRQ/中断和真实 ROM 分支基线；Q 型 P1/P2 的
    128KB backing、卡状态和基础映射也已接通，BS 读写锁存已能选择两个 ROM
    view，`LCR.LED` Flash window 已完成永久 array-read 路由并隔离 P2 写入。
    Timer/WKE worker 睡眠调度已接通并通过真实 ROM 首次 SHUTDOWN/T1 唤醒轨迹；
    I28F160 WSM 已从 Emu48 迁移数组/ID/CFI/状态读取，以及 byte program、写缓冲、
    block/full-chip erase、suspend/resume 和锁状态语义。Flash 修改目前只保存在
    运行时 ROM 副本，状态文件持久化仍未实现。
17. **部分完成，仍阻塞运行正确性：** 已恢复 Q 型显示 I/O 的 main/menu 地址、
    bit offset、带符号 line offset、line counter 和 contrast 派生状态，并能无
    副作用输出 131×80 单色 frame；worker 已按 50ms 状态节奏复制不可变帧，
    AppKit `LCDView` 已能显示真实 ROM main/menu 内容。d0 overlay 连续两页已按
    I/O 之外最高优先级接入读写总线，header 已按 34-nibble 行和 offset 裁剪合成
    到帧顶部；KML 视图已能读取并绘制 6 个 annunciator 状态；显示时序和灰阶仍未完成。
18. **已完成：** Emu48 KML 皮肤系统首个完整兼容路径。已迁移原版 token、
    Include/Locale、Global/Lcd/Annunciator/Button/Scancode 块和嵌套动作解释器，
    保留按钮命中、NoHold/Virtual、Map、Press/Release、IfFlag/IfPressed/IfMem、
    MenuItem/SysItem 与键盘映射语义；AppKit 视图按原始位图坐标绘制背景、LCD、
    annunciator 和按下态，并支持透明色容差与 Scale。宿主可从 KML 加载相对路径
    ROM、文本 Patch 和资源。已隐藏皮肤菜单，保留 `--kml` 供开发回归。已用 Calypso 2K 的
    `calypso2k.kml`、PNG、KMI 和 packed ROM 实机验证渲染及 F6 矩阵输入。当前入口
    校验会话与 KML 的 Model/Class。50g 要求 `Q/50`，48GX 要求 `G/0`，省略 Class 视作 0。
    Real 48GX 中号皮肤已验证 64 行 LCD、KMI 映射和加法。
19. **部分完成：** 已建立同时驱动 `HPEmuCore` 与 `Emu48LegacyCore` 的独立差分
    测试 target，首个 synthetic ROM 轨迹覆盖 ROM 取指、P/模式控制、相对跳转、
    长调用、周期、返回栈和 `RESET` 配置清理。通用 RAM/MMU 与更多 opcode 差分仍待
    扩展，并继续保留全部现有测试和真实 ROM 启动轨迹作为回归基线。扩展只能增加
    `Emu48LegacyCore` 观察边界、上游参考轨迹和测试断言，不得向冻结的 `HPEmuCore`
    增加 CPU、MMU、IO、Flash 或设备功能。
20. **已完成：** 8 个机械导入的 `Legacy` CPU/Apple 相关文件已补齐
    GPL-2.0-or-later SPDX 标识；[`THIRD_PARTY_SOURCE_MATRIX.md`](../THIRD_PARTY_SOURCE_MATRIX.md)
    已区分机械复制、选择性改写、行为重写、项目 ABI、只读参考快照和本地忽略输入，
    `NOTICE` 已覆盖 KML、冻结测试对照、LodePNG 与文档皮肤截图；发布脚本已从干净
    HEAD 生成确定性源码归档，并把提交号、归档名和 SHA-256 固化到已签名应用中；
    键位矩阵包/许可证据、KML、Legacy 混合文件及冻结测试对照的文件级来源标识均已
    补齐。公开发布时仍须实际成对上传 DMG 与源码，并完成文档图像内容审查。
21. **已完成：** 建立版本化 canonical JSON 差分跟踪格式，逐步记录双方共同可观察的
    PC/opcode、周期、D0/D1、P/模式、完整返回栈、A–D/R0–R4、硬件状态和 IO/P0
    配置；失败时按稳定字段顺序报告首个分歧并附完整可保存轨迹。格式和扩展约束见
    [`CORE_DIFFERENTIAL_TRACE.md`](../CORE_DIFFERENTIAL_TRACE.md)。
22. **部分完成：** 阶段 6A 内置 HP82240B 已完成计算器侧 Redeye 与串口发送、以及
    打印机协议核心。`WriteIO` 已恢复 `LCR/LBR`、`LSRQ` 和中断副作用，并新增
    `0x10–0x17` 串口 UART（`LegacySerial.c` 移植 Emu48 `MOPS.C`/`SERIAL.C` 的
    `IOC/RCS/TCS/TBR` 与 `USRQ` 语义）；独立可复位状态机已能识别 `000111` 起始
    模式、解码 12 位帧、纠正最多两个遗漏位，并通过有界 C ABI 队列输出带 cycle 和
    诊断状态的打印字节。独立 `HP82240Core` 已移植 HP82240B Roman-8/ECMA-94、
    ESC/图形协议、166 点分块纸带、原始流确定性重放和纸尽语义。
    `EmulatorSession` 已提升为 `AppDelegate` 持有并显式注入计算器窗口，为打印机
    窗口共享同一 worker 生命周期建立边界。`Emu48Worker` 已逐批排空 Redeye 队列与
    串口 `TBR` 队列，通过 mailbox 串行执行电源/走纸/清除/原始流命令，并发布不可变
    dirty-line 纸带快照和纠错、错误、溢出诊断。原生 AppKit 打印机面板已通过“显示”菜单和
    `⌘⇧P` 接入共享会话，提供电源、走纸、确认清除、自动滚动、状态与 166 点纸带
    显示。独立 `PrinterStateStore` 已将活动纸卷原子保存到 Application Support，
    启动时重放恢复；File 菜单可无损打开/保存兼容 `.bin` 原始流，并已接通原生
    1:1 灰度 PNG、分页 Letter PDF、剪贴板 PNG 与 `NSPrintOperation`。确定性 CLI
    已可恢复正式状态、清空纸卷，并直接导出 `.bin`、`.raw`、`.png` 或 `.pdf`
    纸带；尚待真实 ROM 文本/图形可见内容验收。
 23. **已完成：** BUSCC `0x42` Flash 写辅助、`0x56` OUTBYT 与 `F1–F7` 用户字段回退。
     `0x42` 移植 `FlashROMAddr` 线性地址解码与绕开 WSM 的数组直写；`0x56` 置
     Transmitting annunciator 并落宿主网络队列（UDP 属 P3）；`F1–F7` 与参考一致回退
     整 W。均配单元测试与指令消费/副作用断言。
 24. **已完成：** 状态快照升级为 v3 版本化分块（`CORE/MMU/IORE/TIMR/DISP/FSTA/STOR`），
     消除 `sizeof(CHIPSET)` ABI 绑定，纳入 Timer1 phase、Timer2 remainder 与 Flash WSM
     瞬态，恢复前全量校验、事务式提交。支持兼容的 v2 快照迁移，损坏或未知版本拒绝。
 25. **已完成：** 灰阶裁定为不直接迁移（Win32 GDI 时序呈现细节）；新增周期自动保存
     （`autosaveInterval`）+ 原子写 + 启动重放的崩溃安全恢复。剩余宿主侧工作：系统
     sleep/wake 挂起墙钟节流、RTC/系统时间语义、其他机型、调试器与产品工作流。
 26. **进行中。** 阶段 5A 已接入含 ROM 的独立存档、最近打开、关闭确认、旧档迁移与崩溃恢复。
     显式备份仍待实现。阶段 5B～5E 继续推进对象、剪贴板、拖放、存储卡与宏。
 27. **首版已完成：** 可自定义快捷键的 K1～K9 已落地：51 键配置、统一矩阵来源与
     取消、持久化、默认/KML 双模式、录制与 Keyboard 设置页。全量测试、隔离真实
     LCD 运算、AppKit 录制/Command/跨界面和重启恢复验收通过；覆盖与硬件限制见
     [`KEYBOARD_SHORTCUTS_PLAN.md`](KEYBOARD_SHORTCUTS_PLAN.md)。宏、菜单重绑定和
     系统全局热键不属于首版范围，不据此标记其他兼容工作完成。
 28. **已完成：** 阶段 5B 第 1 项——迁移 Emu48 `RPL.C` 的对象与栈访问。已迁移
     `RPL_ObjectSize`（纯缓冲容量查询）、`RPL_Depth`/`RPL_Pick`（只读栈深度与按层
     复制），以及 `RPL_Replace`/`RPL_Push` 的缓冲区式写入 ABI（无 GC、失败不改栈）；
     `RPL_SkipOb` 的地址遍历由 `hpemu48_rpl_core_object_size` 承载。配 37 项 RPL
     单元测试。下一项为 5B.2 `HPHP49-` 对象头与 packed byte/nibble 导入导出。
 29. **进行中：** AI/MCP 附带 POC。已有宿主控制接口、`mac50g-mcp`、`mac50g-agent`、
     手册检索、结构化读屏与栈读回、RPN 和数值录入。首版设计见
     [AI/MCP 控制计划](AI_MCP_AGENT_PLAN.md)。[升级清单](../AI_AGENT_ROADMAP.md)记录各项实施范围。
     已接入会话授权、稳定读回、分层计划、执行核验和只读复盘。已确认的矩阵可在同一会话中断后续算。
     [分层规划与按需重规划](../AI_AGENT_ARCHITECTURE.md#顶层架构决策)方向已定，通用能力未验收。
     从第 1 步请求接收与会话上下文开始统一入口和任务记录，
     在禁用设备时完成[模型自主规划验收](../AI_AGENT_ROADMAP.md#全局验收)，再统一执行、取证和恢复。
     [可运行评测](../../tools/evals/README.md)覆盖 100 道 ROM 参考路径和 34 个离线样本。
     [Flash 实测](../AI_AGENT_EVALUATION.md)另列四题配对和矩阵七配置。当前集中验证计算器任务，
     长任务和跨模型收益仍待评估。RPN 乘法首课仅保留隔离回归。
     [手册检索对照](../AI_AGENT_EVALUATION.md#手册页面检索对照)已完成 50g 两册 48 题的纯向量测试。
     [当前评审位置](../AI_AGENT_KNOWLEDGE_BASE_PLAN.md#从这里继续评审)为第 3 步的手册分块。
     已归档原分块的 2B 正文与整页向量，另完成两册手册的语义分块试验。先复核模式分支和跨页边界，
     再按[知识库重构计划](../AI_AGENT_KNOWLEDGE_BASE_PLAN.md#实施顺序与退出条件)用同一 2B 模型验证新索引、
     按目标召回和低内存回退。尚未切换运行时。
 30. **多机型扩展进行中。** 50g 和 [48GX](../MODEL_EXPANSION_PLAN.md#第一个里程碑)
     在同一扇窗口[打开计算器存档](../MODEL_EXPANSION_PLAN.md#计算器存档)。已接入原生面板、
     最近打开、独立存档和失败回滚。已验证 50g 和 48GX 在同一窗口往返恢复。
     KML 暂限开发回归。48GX 外卡和对象交换仍待实现。48SX、49G 仅提供配置查询。

## 首版 POC 设计与验收范围

首版宿主基线：

- 已在本仓库实现 0600 Unix domain socket 上的 JSON-RPC 2.0 白名单工具：
  `get_capabilities` / `get_status` / `press_keys` / `hold_key` / `read_display` /
  `read_display_text` / `read_stack` / `cancel`；宿主只读栈/LCD/状态访问器与
  `AppDelegate` 接线完成，`read_display_text` 已走确定性字形匹配读屏。
  详见“当前工作”第 29 项与开发日志记录 0166–0174。
- MCP 桥接（`mac50g-mcp`）与 AI agent（`mac50g-agent`）的详细设计、目录结构、
  工具映射、实施切片与验收见
  [`AI_MCP_AGENT_PLAN.md`](AI_MCP_AGENT_PLAN.md)。

首版工具与安全边界：

- 只读/受限工具固定为上述八个；AI 只能调用白名单，不开放内存读写、shell、文件系统
  或核心全局状态。
- `press_keys` 携带键名序列 + interval/hold，限制单请求键数、超时与醒目 Stop；
  `hold_key` 按单个键名 + `down` 表达“按住/释放”，支持组合键（按住 leftShift 再按
  F1 等），幂等且 `cancel` 一键释放全部按住的键；AI 运行期间锁定普通输入，使用
  每键独立输入来源（`control/<key>`），取消释放全部 AI 按键。
- API 密钥不打包进应用：个人版存 macOS Keychain，公开发行版由服务端保存。
- 默认只发送用户意图与必要的 LCD/栈结果，不上传 ROM、机器快照或 SD 卡内容。
- 对重置内存、删除栈等破坏性动作必须再次确认。

范围外（POC 不承诺）：

- `mac50g-mcp` 与 `mac50g-agent` 在 `tools/` 子项目独立构建，首版 POC 不以发布打包为验收条件。
  当前 DMG 已包含助手和桥接服务，具体范围见[发布打包说明](../RELEASING.md#本地验证制品)。
- `push_object`/`create_checkpoint`/`restore_checkpoint` 等增强工具留待 POC 后续，
  不据此标记任何阶段完成。

验收（POC 级别，非阶段门槛）：

- 一个外部进程能通过 socket 驱动一次代表性四则/函数计算，并读到真实 LCD dump 与经
  校验的栈结果；失败、取消、超时与非法按键不破坏运行中机器。
