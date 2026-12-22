# Mac50g 项目计划

最后更新：2026-12-22

## 1. 产品目标

Mac50g 是原生 macOS 计算器模拟器。保留 HP 50g 作为运行和回归基线，
按[多机型扩展计划](MODEL_EXPANSION_PLAN.md)依次新增 **48GX、48SX 和 49G**。
产品范围仅限这 4 款，逐款对齐 Emu48+ 的功能和设备行为。

长期兼容目标包括：

- Saturn 指令执行和设备时序。
- 各机型的内存映射、RAM 卡、端口和 Flash 行为。
- LCD、状态指示符、对比度、灰阶和计算器皮肤。
- 完整键盘矩阵、鼠标输入、Mac 键盘映射和宏。
- 状态保存、自动备份、Flash 持久化、最近文档和对象导入导出。
- 剪贴板、拖放、打印或截图、声音、串口、红外和网络传输。
- 反汇编器、RPL 对象检查器、内存查看器、断点、跟踪以及 Emu48 的其余调试工具。
- 多种计算器配置和机型特有行为。

## 2. 不可变更的架构决策

通用开发、验证、文档和 Git 强制规则统一维护在
[`PROJECT_CONVENTIONS.md`](PROJECT_CONVENTIONS.md)；本节只保留直接影响目标架构的
决策。两处重复规则应保持一致。

1. **只使用 AppKit。** 应用生命周期、菜单、窗口、视图控制器、控件、绘制、
   响应链、拖放和面板全部使用 AppKit。应用源码不得导入 SwiftUI。
2. **无界面模拟内核。** CPU 和设备模拟位于不依赖 AppKit 的跨平台 C/C++ 库中。
3. **稳定的运行时 C ABI。** Swift 只能通过 `Emu48LegacyCore.h` 的公开接口访问
   实际模拟器；AppKit 控制器不得直接依赖 Emu48 内部数据结构。早期 `HPEmuCore`
   已冻结为测试对照样本，不得再承载新的 CPU、MMU、IO、Flash 或设备迁移实现。
4. **确定性执行。** 内核按请求的周期预算运行；线程、时钟、画面刷新节奏和应用
   生命周期由宿主层管理。
5. **参考源码保持只读。** 导入的 `emu48/` 目录仅用于比对。移植后的代码进入
   职责明确的内核模块，并保留来源和修改声明。
6. **先支持单实例。** Emu48 大量使用全局状态。首个里程碑只支持一个计算器窗口；
   只有在 `Emu48LegacyCore` 将全部状态收拢到明确的机器上下文后才开放多实例。
7. **每次修改都要记录。** 源码、构建、测试、资源或文档的修改，必须在同一提交
   中追加到 `DEVELOPMENT_LOG.md`。
8. **小步规约式提交。** 每完成一个可独立测试的小功能就创建一次规约式提交，
   不得把多个无关功能合并提交。

## 3. 目标架构

```text
NSApplication / AppDelegate
            |
CalculatorWindowController -- 菜单 / 面板 / 响应链
            |
CalculatorViewController -- LCD / 键盘 / 状态 / 拖放
            |
EmulatorSession（Swift 宿主协调器）
            |
Emu48LegacyCore.h（运行时 C ABI）
            |
CPU | MMU | IO | 定时器 | 键盘 | LCD | Flash | 持久化
```

`HPEmuCore` 不在上述运行架构中。它只由测试 target 链接，用于读取早期已存在实现并与
`Emu48LegacyCore` 做有限差分；不得因增加差分覆盖而继续扩展第二套运行核心。待现有
对照价值被原版轨迹和固定回归完全替代后，应删除该 target 或收敛为不含重复实现的门面。

界面只消费不可变的帧缓冲快照；输入转换为排队的计算器矩阵事件。界面不得直接
读取或修改 CPU 寄存器。

## 4. 源码移植对应关系

初始可复用行为来自 `emu48/e48sp67plus/emu 48 plus source/`：

| 模块 | 参考文件 | macOS 处理方式 |
| --- | --- | --- |
| Saturn CPU | `OPCODES.C`、`FETCH.C`、`OPS.H` | 移植到无界面内核，保持指令行为 |
| MMU 和 IO | `MOPS.C`、`IO.H` | 移除 Win32 回调，改为注入宿主服务 |
| HP 50g 扩展 | `APPLE.C`、`APPLE.H` | 优先移植 `Q`/Class 50 Saturnator 操作 |
| Flash | `I28F160.C` | 移植状态机，通过宿主持久化接口保存 |
| 键盘 | `KEYBOARD.C`、KML 按键映射 | 内核矩阵加原生机型配置 |
| 时序 | `ENGINE.C`、`TIMER.C` | 分离确定性内核周期与宿主时钟限速 |
| LCD | `DISPLAY.C` | 保留显存解码，GDI 替换为像素帧缓冲 |
| 文件和状态 | `FILES.C`、`STACK.C`、`RPL.C` | 替换 Win32 文件 API，增加版本化状态格式 |
| 界面和皮肤 | `EMU48.C`、`KML.C` | 使用 AppKit 重写，后续可导入旧 KML |
| 声音和传输 | `SOUND.C`、`SERIAL.C`、`REDEYE.C`、`UDP.C` | 内核对齐后使用 macOS 框架实现 |
| 调试工具 | `DEBUGGER.C`、`DISASM.C`、`DISMEM.C`、`DISRPL.C` | 后期实现原生 AppKit 工具窗口 |

## 5. 阶段和验收门槛

### 阶段 0：仓库与规格基线

交付内容：

- AppKit-only 规则、架构、阶段计划和变更日志制度。
- 可重复使用的构建、运行和测试入口。
- 参考 ROM 身份以及 HP 50g 初始配置事实。

验收：新开发者无需逆向仓库结构，即可找到事实来源、构建命令、测试命令和下一步任务。

### 阶段 1：内核外壳和 ROM 导入

交付内容：

- 带公开 C ABI 的 `Emu48LegacyCore` 运行 target；早期 `HPEmuCore` 仅保留为冻结的
  测试对照，不属于应用依赖。
- HP 50g 配置：`Q`、Class 50、131×80 LCD。
- 与 Emu48 一致的 packed ROM 低半字节/高半字节展开。
- AppKit 应用、窗口、控制器外壳和原生 ROM 打开面板。
- 机型配置与 ROM 导入单元测试。

验收：应用以前台 `.app` 启动，载入 ROM 后准确报告 packed 和展开后的大小，
且不伪造任何 CPU 输出。

### 阶段 2：Saturn CPU 和内存映射

交付内容：

- 寄存器模型、运算辅助函数、字段选择器、指令分派和周期统计。
- HP 50g RAM、端口、Flash 分配和 MMU 映射。
- 无界面单步执行和固定周期执行 API。
- opcode 金丝雀测试以及与 Emu48+ 的差分跟踪。

验收：选定启动区间的 PC、寄存器和内存轨迹与 Emu48+ 一致。

### 阶段 3：HP 50g 启动、LCD 和键盘

交付内容：

- ROM 2.15 启动所需的 Apple/Saturnator BUSCC 操作。
- 冷启动需要的定时器和中断行为。
- 包含 16 行 display-0/header 区域的 131×80 帧缓冲。
- 完整 HP 50g 键盘矩阵，以及 AppKit 鼠标和实体键盘处理。
- 可缩放的原生计算器外观与按键状态。

验收：冷启动进入计算器界面，所有计算器按键产生与 Emu48+ 一致的矩阵变化。

#### 阶段 3 输入补全：可自定义快捷键

用户可编辑、可保存的快捷键首版已完成。实施细节、模式边界、数据模型、K1～K9
实施结果与未测硬件范围见
[`KEYBOARD_SHORTCUTS_PLAN.md`](KEYBOARD_SHORTCUTS_PLAN.md)。

首版支持 HP 50g 全部 51 键、多快捷键、冲突提示、录制、删除和恢复默认；新增原生
Keyboard 设置页。默认“跟随当前界面”保留原路径，显式“自定义”模式在默认界面和
KML 皮肤间共用配置，停止物理 KML Scancode 输入，避免脚本与自定义双触发。
已统一来源聚合和输入取消边界，为阶段 5E 宏提供可复用的事件边界；不依赖阶段 5A。
操作说明见 [`KEYBOARD_SHORTCUTS.md`](KEYBOARD_SHORTCUTS.md)。

验收：自定义与重启恢复生效，删除不回落到默认；多来源、失焦、切换模式/ROM 和
录制不会粘键或误输入；矩阵事件、真实 LCD dump 及最终 AppKit 路由分别取得证据。

### 阶段 4：运行正确性和持久化

交付内容：

- 实时时钟限速、关机唤醒、应用睡眠和系统唤醒处理。
- Flash 脏页持久化和原子化、版本化状态文件。
- 自动备份恢复和崩溃安全恢复。
- LCD 对比度、灰阶和声音。

验收：会话可精确恢复，60 分钟时序测试保持在记录的误差范围内。

### 阶段 5：文件和对象工作流

交付内容：

- HP 对象载入保存、栈集成、剪贴板和拖放。
- 端口或存储卡镜像管理及最近文档。
- 键盘宏录制和回放。

验收：代表性对象和存储卡镜像可以和 Emu48+ 双向往返。

#### 阶段 5 当前基线

Mac50g 在同一窗口管理一份活动的 [`.mac50g` 存档](MODEL_EXPANSION_PLAN.md#计算器存档)。
新建时选择 ROM，保存后可直接从文件、最近菜单或 Finder 恢复。每个存档代表一台独立的计算器。
原生设置、打印机纸卷和 50g 目录型 SD 卡继续由宿主管理，后续补齐显式备份、对象、栈、
拖放、卡介质和宏工作流。

#### 阶段 5 架构边界

1. 首版继续只支持一个活动计算器文档；不得为文件工作流绕过“单实例核心”决策，或
   让 AppKit 直接访问 `Chipset`。
2. 用户文档为版本化、带校验的单文件容器，嵌入用户提供的初始 packed ROM，记录 UUID、
   Model/Class、ROM SHA-256、RAM、设备状态和可写 Flash 差量。外部 SD、纸卷和第三方皮肤资源独立保存。
3. 机型由新建时的选择和 ROM 校验确定。普通打开直接验证内嵌 ROM 和机型，不需要单独的 ROM 库。
   同一镜像可建立多台计算器，另存为新文件时分配新 UUID。不得回写用户原始 ROM。
4. 用户文档和崩溃恢复副本使用同一种格式，分开写入。旧版按机型和 ROM 摘要保存的
   `.mac50gstate` 仅在新建时供用户选择导入，导入成功并另存后保留旧文件。
5. 所有 RPL 对象/栈读取和修改都在 worker 串行队列的指令边界执行，通过稳定 C ABI
   传递有界副本；失败操作必须回滚，不留下半分配对象或部分栈修改。
6. Finder 打开、应用菜单和拖放统一经过内容优先的文件类型路由；普通 `.bin` 不得在
   HP 对象、ROM 和打印机原始数据之间靠扩展名猜测。

#### 阶段 5A：计算器文档、最近文档和备份

1. **已接入** [单文件格式 v1](CALCULATOR_DOCUMENT_FORMAT.md)。保存初始 ROM、
   核心 v3 状态和 4 KiB 的 Flash 变更页。对 50g 去掉 v3 中重复的完整 Flash，48GX 的核心状态
   只含两个内部端口及机器状态。校验文件长度、版本、摘要、机型与内存布局。
2. **已接入** [AppKit 文档流程](../Sources/Mac50g/CalculatorDocumentCoordinator.swift)。
   新建、打开、关闭、保存、另存为、最近打开和 Finder 文件事件共用机型校验与单窗口会话交接。
   显式指定文件优先，常规启动先检查待恢复副本，再尝试上次存档，无可用文档时显示欢迎页。
3. **已接入** 退出与换机确认。未命名时询问保存、不保存或取消。已命名时按通用设置决定
   自动保存或询问。取消另存为、写入失败或外部替换文件都会保留当前机器。目标恢复失败时回滚。
4. **已接入** 旧档只读导入和周期性恢复。内部副本位于 Application Support 的
   `Mac50g/Recovery`，默认每 60 秒更新。异常退出后可恢复为未命名计算器，用户存档保持原状。
5. **待实现** 按文档 UUID 在 Application Support 管理显式 Save Backup、Restore Backup 和
   Delete Backup，恢复前先全量验证，失败不得改变当前会话。

验收：创建文档、执行代表性按键、保存、退出并重新打开后，真实 LCD dump 和栈内容与
保存点一致；错 ROM、损坏文档、取消打开和备份恢复失败均保持原会话不变。

#### 阶段 5B：HP 对象、RPL 栈与剪贴板

1. 从 Emu48 `RPL.C` 迁移 `RPL_ObjectSize`、`RPL_SkipOb`、`RPL_Depth`、`RPL_Pick`、
   `RPL_Replace` 和 `RPL_Push`，只通过查询容量/复制缓冲的 C ABI 暴露，不公开核心地址。
2. 从 Emu48 `FILES.C` 迁移二进制头、packed byte/nibble 转换、对象校验和 Level 1
   导入导出。50g 和 49G 使用 `HPHP49-`，48GX 和 48SX 使用 `HPHP48-`。
   非二进制输入按参考行为作为 RPL String。
3. 首先实现有完整预检和回滚的无 GC 对象导入；随后单独接通参考垃圾回收重试，内存
   不足必须返回可诊断错误，不能破坏运行机器。
4. 在 File 菜单增加 Load Object 与 Save Stack Level 1 Object；无 ROM、栈为空或核心
   状态不允许操作时由菜单验证禁用。
5. 从 Emu48 `STACK.C` 迁移 Integer、Real、Complex、String 的文本复制/粘贴；同时
   定义 Mac50g 私有 pasteboard 类型，使任意 RPL 对象可以无损复制。
6. 计算器通过标准 `copy:`/`paste:` 响应链处理栈，打印机 `NSTextView` 继续处理文字
   选择，两条路由不得冲突。

验收：代表性 Integer、Real、Complex、String、List 和 Program 与 Emu48+ 双向字节
往返；文本剪贴板遵守精确/近似模式与小数点设置，失败操作有直接错误说明。

#### 阶段 5C：统一文件打开和拖放

1. 新增可独立测试的文件类型路由器，按内容识别 `.mac50g`、KML、合法 ROM、带
   `HPHP49-` 或 `HPHP48-` 头的对象和目录型 SD 卡，按机型检查可用操作。歧义 `.bin` 要求用户明确用途。
2. 计算器窗口注册 `NSDraggingDestination`，Finder 拖入、系统 Open File、菜单打开
   共享同一事务式路由；目录插卡和会替换当前文档的操作必须确认。

验收：每类文件均能从菜单、Finder 双击和拖放进入同一处理路径；多文件、错类型、损坏
内容和用户取消均不改变当前机器。

#### 阶段 5D：存储卡工作流

1. 完善现有目录型 Port 3：保存安全 bookmark，按设置决定启动时重挂载，并在菜单或
   状态区显示卡名、只读状态与容量；失效 bookmark 必须安全退化为“无卡”。
2. 完成 SD BUSCC `0x63` Filer 枚举，让真实 HP 50g Filer 可以浏览当前宿主目录。
3. 为 48GX 和 48SX 实现 Port 2 RAM 卡镜像挂载、卸载、共享、只读、大小和 CRC 校验及
   原子写回。分别验证 48GX 的换页和 48SX 的可见容量限制。
4. 仅 50g 接入 Emu48+ SP68 的 Port 3 FAT16 镜像、新建、格式化与文档重挂载，
   保留现有目录后端并分别验收。49G 使用内部 Port 2，不提供 SD 卡入口。

验收覆盖目录型 Port 3、FAT16 镜像和 Port 2 RAM 卡的插入、重开、写入与弹出。
两类镜像均须与 Emu48+ 双向往返，格式化仍只允许带专用安全标记的目标。

#### 阶段 5E：键盘宏

1. 定义版本化 `.mac50gmacro`，记录目标机型、逻辑按键或矩阵位置、press/release 与
   相对时间；从多输入源聚合后的事件边界录制，避免鼠标和实体键重复。
2. 通过现有 worker keyboard mailbox 支持真实时间与固定间隔回放；Stop、失焦、ROM
   切换和应用退出必须释放所有仍按下的键。
3. 增加 Record、Stop、Play、Open、Save 菜单，并把已有 KML `MenuItem`/`SysItem`
   回调逐项接到已经存在的文档、对象和宏命令。

验收：宏记录/保存/打开/回放的按键矩阵序列确定性一致；取消、重入、窗口失焦和异常
文件不会产生粘键或绕过现有输入聚合。

#### 阶段 5 提交与完成门槛

- 上述条目均按“核心/格式、宿主协调、AppKit 接线、验收”拆成可独立说明和回退的小
  提交；每次修改同时更新开发日志，源码修改后运行 `codegraph sync .`。
- 格式与核心逻辑使用无界面单元测试；对象、栈和宏使用 worker/C ABI 确定性集成测试；
  文件面板、响应链和拖放最后做真实 AppKit 路由验证。
- 栈、对象和文档恢复结果必须由 LCD dump、可识别截图/OCR 或用户观察直接确认；不得
  用日志、PC、像素数量或帧 hash 推断屏幕内容。
- 只有文档/备份、对象/栈/剪贴板、统一打开/拖放、卡介质和宏五个子阶段均达到各自
  验收条件，阶段 5 才可标记完成。

#### 阶段 5 附带 POC：AI/MCP 计算器控制（概念验证，非阶段验收）

> 本节保留**概念验证（POC）**定位，不纳入阶段 0–8 的兼容性验收门槛，也不承诺进入正式产品。
> 2026-12-21 已确定[顶层架构](AI_AGENT_ARCHITECTURE.md#顶层架构决策)。
> 以 HP 50g 为助手已测基线，按机型逐项验证知识、能力、执行与读回。

**2026-12-22 起只开放 Calculator。** 优先完成计算器操作、现场观察、跨轮补参和结果核验。
暂缓[导师跟练](AI_AGENT_ROADMAP.md#计算器导师模式)（Tutor）和独立手册问答（Manual）。
保留计算任务所需的 SQLite 手册检索、命令资料和已验证技能。

采用**单 Agent 分层 Plan-and-Execute**。模型理解目标并制定计划，本机状态机管理任务版本、
许可和证据，真实 ROM 执行计算。现场变化时按需动态重规划，ReAct 仅用于已授权步骤的局部探索。

**当前 50g 的设备调用链**

```text
TypeScript 单 Agent（Vercel AI SDK + Zod）
        ↓ MCP
mac50g-mcp 适配器（外部进程）
        ↓ 本机 JSON-RPC（0600 Unix domain socket）
CalculatorControlService（Mac50g 宿主控制接口）
        ↓
EmulatorSession → worker → HP 50g ROM
```

##### Agent 当前实现与后续规划

[架构导读](AI_AGENT_ARCHITECTURE.md)记录现有调用链。已用 Vercel AI SDK 统一三家模型，
用 Zod 生成候选能力与工具参数定义并在本地检查。单独请求清栈须经独立批准并复核所有栈层。
删除变量和重置内存仍禁用。

**2026-12-21 复核更正。** 通用意图理解与提槽尚未通过验收。部分请求已接入
[模型理解](../tools/packages/mac50g-agent/src/planning/intent.ts)、
[候选填槽](../tools/packages/mac50g-agent/src/planning/prepare.ts)和
[跨轮澄清](../tools/packages/mac50g-agent/src/planning/dialogue.ts)，但入口仍能提前分流，
检索词仍能决定缺项，不同执行路径还会重新判断目标。固定提案联调只证明
[已测路径](AI_AGENT_ROADMAP.md#跨轮澄清与参数来源)的行为。

Mac50g 内嵌助手和浏览器共用网页服务。已移除无法保留跨轮状态的单次命令行问答入口。
**首要交付**是让网页服务和完整评测在禁用设备时，从同一输入和会话状态生成可比的任务记录。
以[六个运行步骤](AI_AGENT_ARCHITECTURE.md#六个运行步骤)为评审顺序，
按[七批迁移计划](AI_AGENT_ROADMAP.md#实施批次与退出条件)实施。新措辞与任务组合不得引入专用判断分支。

| 评审顺序 | 交付与验收重点 |
| --- | --- |
| 1. 请求接收与会话上下文 | 先统一原文、来源、对话、轮次、待办与可信记录的归属。显式控制事件单独处理。接收自然语言时不提前分派业务、不清除待办、不连接设备 |
| 2. 意图理解与任务更新 | 模型提出开放目标、实体、约束、依赖及跨轮变更。本机核实原文和出处，允许共享证据，保留已执行的事实 |
| 3. 知识与能力检索 | 按[知识库重构计划](AI_AGENT_KNOWLEDGE_BASE_PLAN.md)分开检索机型资料与审定能力。无关检索词和候选顺序变化不得增加动作、追问或权限 |
| 4. 能力选择与参数绑定 | 第二阶段模型提交带类型的步骤依赖图（DAG），支持目标与步骤多对多关联。参数可追溯到原文、已核实对象、具名输出或获准的审定默认值 |
| 5. 整体预检与授权 | 区分无效提案、用户缺项、能力不足和缺少授权。核对全部目标、输入输出、对象消耗与副作用后才允许写入。模型无权批准动作 |
| 6. 串行执行、核验与恢复 | L1 技能、L2 命令和 L3 局部探索共用执行器、授权、预算、取消和逐目标验收。重规划只处理剩余目标并重新预检。回执不明的写入不得自动重发 |

**验收**分为[协议回归、真实模型无设备测试和隔离端到端测试](AI_AGENT_ROADMAP.md#全局验收)，各自报告结果。
先验证步骤 1–5 的任务记录和决策，再接入步骤 6。隔离联调须覆盖任务中断、对象已消耗、机型或
设备会话更换以及打印回执丢失。换机后旧许可失效，复用输入前重新核对[对象身份](AI_AGENT_ARCHITECTURE.md#下一轮怎样引用同一个对象)。
模拟器支持某机型后，助手仍须单独验证该机型的能力和证据。

##### 首版 POC 设计与验收范围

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
  当前 DMG 已包含助手和桥接服务，具体范围见[发布打包说明](RELEASING.md#本地验证制品)。
- `push_object`/`create_checkpoint`/`restore_checkpoint` 等增强工具留待 POC 后续，
  不据此标记任何阶段完成。

验收（POC 级别，非阶段门槛）：

- 一个外部进程能通过 socket 驱动一次代表性四则/函数计算，并读到真实 LCD dump 与经
  校验的栈结果；失败、取消、超时与非法按键不破坏运行中机器。

### 阶段 6：传输和外设对齐

交付内容：

- 串口、红外抽象、网络或 UDP 传输，以及 Emu48 暴露的打印或截图功能。
- 阶段 6A 先实现进程内直连的 HP82240B：恢复 `LCR/LBR` 和 Redeye 解码（HP48 兼容
  红外路径），并实现串口 UART `TBR` 发送路径（HP50g 实际打印路径），接入无界面
  打印协议/光栅核心、独立纸带持久化和计算器主窗口内的原生 AppKit 打印机面板。
- HP82240B 的详细模块边界、状态归属、实施切片和验收见
  [`HP82240B_INTEGRATION_PLAN.md`](HP82240B_INTEGRATION_PLAN.md)。
- Emu48+ SP68 已加入 SD 卡镜像，相关兼容性验收归入阶段 5D。

验收：传输回环测试通过，失败行为能通过原生 AppKit 诊断界面观察；HP82240B 从
HP 50g 串口 `TBR` 写入（及 HP48 兼容的 `LBR` Redeye 写入）到纸带显示形成真实闭环，
原始数据可无损往返，并由用户直接确认代表性文字和图形打印结果。

### 阶段 7：调试器和专家工具

交付内容：

- 断点、单步、跟踪、寄存器和内存检查。
- 反汇编器、RPL 检查器、栈查看器和符号文件。
- 带菜单验证和响应链路由的原生 AppKit 辅助窗口。

验收：能够复现 Emu48 的核心调试场景，并且不会阻塞或破坏运行中的机器。

### 阶段 8：更多机型与发布

#### 阶段 8A　多机型扩展

按[机型矩阵与验收顺序](MODEL_EXPANSION_PLAN.md)推进，可与阶段 5～7 的共用功能并行。
保留 50g（`Q/50`）运行基线和旧存档迁移。三款新增机型共用经典 Saturn 指令路径与 64 行显示。

1. **48GX（`G`）** 先打通 ROM 自动识别、导入、复位、计时和状态隔离。用无外卡冷启动、
   按键矩阵注入和真实 LCD dump 验证 `50g → 48GX → 50g`，再验收 Port 2 换页与 48 系对象。
2. **48SX（`S`）** 复用 48GX 的显示、对象和 RAM 卡工作流，单独验证内存布局、
   端口优先级、卡状态位、时钟偏移和按键映射。
3. **49G（`X`）** 复用 50g 的分页 ROM、Flash 和 49 系对象处理，验证经典 Saturn
   分派、Flash 写回及与 50g 的存档隔离。

逐款验收启动、输入、显示、计时、状态恢复和适用的文件、卡、外设与调试功能。
以 Plus SP67 为移植基线，对照 Plus SP68 单独验收 50g 的扩展指令和 SD 镜像差异。

#### 阶段 8B　发布

交付 Intel 与 Apple Silicon 构建、辅助功能、本地化、签名、公证、GPL 源码分发和发布文档。

[多语言计划](I18N_PLAN.md)首版已接入菜单、工作区、打印机、计算器、设置和 AI 助手。
“设置 → 通用 → 语言”可即时切换简体中文和英语，默认跟随系统。已在 Apple Silicon
验证调试包和本地双架构测试镜像，Intel 实机及最低系统版本仍待验证。

验收：各机型启动、输入和状态兼容套件在两种支持的 Mac 架构上通过。

## 6. 验证策略

- nibble 运算、opcode、MMU、IO、定时器、Flash 和状态格式的单元测试。
- 固定周期的确定性集成测试。
- 与 Windows 参考实现比较 PC、寄存器和内存的差分轨迹。
- 帧缓冲校验值和选定界面截图测试。
- 同时按键、重复、焦点丢失和 ON 唤醒输入测试。
- 长时间时序、关机、持久化和损坏恢复测试。
- 发布前在 Apple Silicon 和 Intel 上验证 Debug 与 Release 构建。

任何阶段都不能因为“界面已经出现”而宣告完成，必须通过对应验收门槛。

## 7. 许可和 ROM 处理

本项目机械导入的 Emu48 Plus 核心文件声明为 GPL v2 or later。移植或派生代码
必须保留来源和许可声明，相关提交必须同时加入 `COPYING` 与 `NOTICE`，发布的应用
也必须履行对应的源码分发义务。用户自行导入合法取得的 ROM。`.mac50g` 存档及内部恢复副本
包含固件和用户数据。应用包、源码归档和仓库均排除这些文件，保存面板提醒用户注意分享范围。

## 8. Git 工作规约

- 提交格式：`<类型>(<可选范围>): <简短中文说明>`。
- 每个提交只包含一个可独立说明、测试和回退的小功能。
- 功能实现、相应测试和本次开发日志放入同一提交。
- 文档整理、构建配置和代码功能使用不同提交。
- 提交前运行相关测试和项目源码差异检查。
- 禁止使用“完成大量工作”一类无法判断范围的提交信息。

## 9. 当前工作

阶段 0、阶段 1，以及阶段 2 的 CPU 状态、nibble 运算、Saturn 字段选择器、
HP50g 银行化 ROM 取指和单指令执行边界已经完成。接下来按以下小功能依次推进，
每项独立提交：

上述机型在 Emu48+ 中的用户功能、设备行为、调试工具、Win32 替代方案及迁移优先级，
统一记录在 [`EMU48_MIGRATION_AUDIT.md`](EMU48_MIGRATION_AUDIT.md)。本节用于追踪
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
    GPL-2.0-or-later SPDX 标识；[`THIRD_PARTY_SOURCE_MATRIX.md`](THIRD_PARTY_SOURCE_MATRIX.md)
    已区分机械复制、选择性改写、行为重写、项目 ABI、只读参考快照和本地忽略输入，
    `NOTICE` 已覆盖 KML、冻结测试对照、LodePNG 与文档皮肤截图；发布脚本已从干净
    HEAD 生成确定性源码归档，并把提交号、归档名和 SHA-256 固化到已签名应用中；
    键位矩阵包/许可证据、KML、Legacy 混合文件及冻结测试对照的文件级来源标识均已
    补齐。公开发布时仍须实际成对上传 DMG 与源码，并完成文档图像内容审查。
21. **已完成：** 建立版本化 canonical JSON 差分跟踪格式，逐步记录双方共同可观察的
    PC/opcode、周期、D0/D1、P/模式、完整返回栈、A–D/R0–R4、硬件状态和 IO/P0
    配置；失败时按稳定字段顺序报告首个分歧并附完整可保存轨迹。格式和扩展约束见
    [`CORE_DIFFERENTIAL_TRACE.md`](CORE_DIFFERENTIAL_TRACE.md)。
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
     [AI/MCP 控制计划](AI_MCP_AGENT_PLAN.md)。[升级清单](AI_AGENT_ROADMAP.md)记录各项实施范围。
     已接入会话授权、稳定读回、分层计划、执行核验和只读复盘。已确认的矩阵可在同一会话中断后续算。
     [分层规划与按需重规划](AI_AGENT_ARCHITECTURE.md#顶层架构决策)方向已定，通用能力未验收。
     从第 1 步请求接收与会话上下文开始统一入口和任务记录，
     在禁用设备时完成[模型自主规划验收](AI_AGENT_ROADMAP.md#全局验收)，再统一执行、取证和恢复。
     [可运行评测](../tools/evals/README.md)覆盖 100 道 ROM 参考路径和 34 个离线样本。
     [Flash 实测](AI_AGENT_EVALUATION.md)另列四题配对和矩阵七配置。当前集中验证计算器任务，
     长任务和跨模型收益仍待评估。RPN 乘法首课仅保留隔离回归。
     [手册检索对照](AI_AGENT_EVALUATION.md#手册页面检索对照)已完成 50g 两册 48 题的纯向量测试。
     [当前评审位置](AI_AGENT_KNOWLEDGE_BASE_PLAN.md#从这里继续评审)为第 3 步的手册分块。
     已归档原分块的 2B 正文与整页向量，另完成两册手册的语义分块试验。先复核模式分支和跨页边界，
     再按[知识库重构计划](AI_AGENT_KNOWLEDGE_BASE_PLAN.md#实施顺序与退出条件)用同一 2B 模型验证新索引、
     按目标召回和低内存回退。尚未切换运行时。
 30. **多机型扩展进行中。** 50g 和 [48GX](MODEL_EXPANSION_PLAN.md#第一个里程碑)
     在同一扇窗口[打开计算器存档](MODEL_EXPANSION_PLAN.md#计算器存档)。已接入原生面板、
     最近打开、独立存档和失败回滚。已验证 50g 和 48GX 在同一窗口往返恢复。
     KML 暂限开发回归。48GX 外卡和对象交换仍待实现。48SX、49G 仅提供配置查询。
