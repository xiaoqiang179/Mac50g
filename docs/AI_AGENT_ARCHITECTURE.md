# Mac50g Agent 架构导读

先用一次矩阵求秩讲清调用链，再用一次中断解释为什么需要本地执行器。
配套材料有[五段演示与面试追问](AI_AGENT_DEMOS.md)、[实测记录](AI_AGENT_EVALUATION.md)和[升级清单](AI_AGENT_ROADMAP.md)。

## 用半分钟介绍项目

Mac50g 在 macOS 上用 AppKit 提供界面，用 Swift 管理设备会话，用 C 内核运行 HP 50g ROM。
我把 AI 助手做成独立的 TypeScript 进程。用户可以问操作方法，也可以让助手实际按键。
模型提出动作，本地程序校验后依次执行。模拟器把屏幕和栈读回，助手据此回答。
为了检查模型有没有做错题，我把模型建议、实际按键和计算结果分开记录，并用隔离的 ROM 宿主回放。

## 一条请求如何穿过系统

下图描述 `9bbcc3b` 的现有分流。部分请求在进入两阶段模型调用前已由本地逻辑接管，
候选检索、普通计划和对象计划也各有判断。图中的“通用请求”只代表其中一条路径。
[目标架构](AI_AGENT_ROADMAP.md#统一任务记录)要求所有自然语言先由模型解释，
提案、授权、执行和证据都关联到同一任务版本。迁移进展见[实施批次](AI_AGENT_ROADMAP.md#实施批次与退出条件)。

```text
网页 / CLI
    │ 用户请求
    ▼
runAssistant ─────── 通用请求 → 模型提出目标、依赖、实体、约束与检索词
    │                         ├── 证据缺失或需要澄清 → 不连接设备
    │                         ├── 手册问题 → SQLite 检索 → 模型解释并引用来源
    │                         └── 已知能力 → 候选与手册 → 模型填槽 → 整份计划预检
    ├── 有待澄清任务 → 模型判断补充、委托、取消或换题 → 只合入可核对的回答
    ├── 跟练 → 只读观测，等待用户操作
    ├── 复盘 → 查当前对话记录
    ├── 对象引用 → 本地查询或澄清，需要操作时持锁核对对象、执行并验证
    ├── 清栈 → 持锁、独立确认、复核所有对象后单次执行
    ├── 恢复 → 有可续算步骤时先持锁，再核对现场
    │ 计算器操作
    ▼
CalculatorSession 获取输入锁
    │
    ▼
runAgentLoop ←───────── 工具结果 / 下一轮 ──────────┐
    │                                               │
    ├─ requestModel ↔ Vercel AI SDK ↔ 所选模型      │
    │                                               │
    ├─ 计划或基础工具 → Zod 校验 → 执行器 → 按键授权  │
    │                              │                │
    │                        MCP 客户端             │
    │                              │ stdio          │
    │                         mac50g-mcp            │
    │                              │ 本机 JSON-RPC  │
    │                    CalculatorControlService   │
    │                              │                │
    │                  EmulatorSession → worker     │
    │                              │ C ABI          │
    │                         HP 50g ROM            │
    │                              └── LCD / 栈 ────┘
    │
    └─ 最终声明 → 稳定读回 → 核对本轮操作与声明 → 展示证据或请求修正

任务结束、失败或停止 → 释放本会话按键与输入锁
```

图中省略了读回时经过的同一套 MCP 和宿主接口。需要模型规划的计算器操作也会先检索手册。
**模型没有计算器连接。** SDK 收到工具定义，返回工具名和参数。只有本地执行器能将模型建议变成按键。
显式的串行循环让前一步改变的菜单、光标和栈可以影响下一步操作。

## 谁持有什么状态

- **对话级**的导师进度和检查点由[网页服务](../tools/packages/mac50g-agent/src/web.ts)关联到当前对话。切换对话或退出进程会失去这份内存状态。传入的聊天文本不能充当按键记录。
- **任务级**的原题、计划、动作预算和验证器在一次运行中共享。锁令牌由计算器会话在提交时添加，模型无权管理锁。
- **设备级**的队列、长按、LCD 和栈归 Swift 宿主和模拟器管理。用户紧急停止会撤销输入。恢复前必须重新读取现场。

## 讲一遍矩阵求秩

> 帮我在计算器上生成一个 10×10 随机整数矩阵，再求它的秩。

1. 对通用请求，入口只向模型提供 [interpret_request](../tools/packages/mac50g-agent/src/planning/intent.ts)。模型提出开放目标、前序依赖、检索词、实体角色与原文片段、约束。程序核实摘录覆盖本轮全文、依赖顺序及实体位置。提案无效或需要澄清时不连接设备。原文摘录正确也无法证明模型理解正确。
2. 确认为代操作后，用目标、原文及检索词查[能力目录](../tools/packages/mac50g-agent/src/planning/catalog.ts)，用原文及检索词查手册。[请求解析](../tools/packages/mac50g-agent/src/planning/request.ts)只为召回的技能和命令组合 Zod 参数定义。支持内置 SQLite 时在内存建索引，旧版 Node 使用相同关键词匹配。
3. 模型提议 `RANM(rows=10, cols=10)` 和 `RANK(source=previous)`。[执行前核对](../tools/packages/mac50g-agent/src/planning/prepare.ts)检查全部目标、尺寸来源、步骤引用和权限。手册示例不能替用户提供操作数。通过后才申请输入锁、读取现场。执行器接收已核对的同一次提案，在发键前复核条件。
4. [规划器](../tools/packages/mac50g-agent/src/planning/index.ts)的每次读写都经过[公共执行器](../tools/packages/mac50g-agent/src/execution.ts)。L1 技能核对 RPN 主栈、尺寸列表和生成的 100 个整数。L2 命令在求秩前重读[同一个矩阵](../tools/packages/mac50g-agent/src/planning/matrix.ts)，求秩后检查栈深、整数类型与范围。遇到未登记操作，L3 可以查手册、读现场，再由模型逐步提议基础工具。
5. [任务验证](../tools/packages/mac50g-agent/src/task-verification.ts)与计划执行器共同核对本轮操作。只生成矩阵却漏求秩，界面会列出缺失步骤。[计划答复](../tools/packages/mac50g-agent/src/plan-answer.ts)直接展示稳定读回值、已完成步骤和接收按键。[隔离评测](../tools/evals/plan.smoke.mjs)另用整数消元独立复核秩，避免预设随机矩阵满秩。

**如何处理两种中断。** 生成请求丢失回包时，先重读完整矩阵，核对尺寸、元素和栈深。无法确认时停止。若用户在第一步已核实、第二步尚未发出时停止，可在同一对话发送 `/resume`。程序重新持锁核对现场，只续做原计划中唯一剩余的 RANK、DET 或 TRN。写入状态未知、屏幕变化或对象不一致均不能继续。打印与写变量不自动重发。

## 缺少参数时怎样继续

进入两阶段解析时，`interpret_request` 保留开放的目标、原文片段和约束。召回候选后，模型用
`execute_plan` 填写步骤，必要时用 `bindings` 将已有实体编号关联到候选字段，例如把
“左端”绑定为积分下限。模型也可以返回待补问题。未解决的问题与全部目标一起保存在
[本机会话](../tools/packages/mac50g-agent/src/checkpoint.ts)，与上一份执行记录分开。
未知操作仍可按 L3 受限探索。已提交的结构化计划未通过时，不能换用原始按键绕过检查。

[续接协议](../tools/packages/mac50g-agent/src/planning/dialogue.ts)只让模型从最新回复摘录补充，
按原目标编号和未决角色交回。首轮追问也可以使用开放角色。模型在看到候选后使用
[字段映射](../tools/packages/mac50g-agent/src/planning/bindings.ts)关联原实体和问题。
例如，“函数”引用原始表达式，“坐标范围”通过 `questionBindings` 对应同一候选中的四个边界。
程序逐轮核对原文位置，保留旧值和依赖。缺项未齐时继续问，
取消或换题时清除旧任务。客户端历史、手册例题与模型指令都不能提供操作授权。

用户明确委托选择时，[参数核验](../tools/packages/mac50g-agent/src/planning/grounding.ts)
只开放能力目录里与当前输入一致且尚未给出的值。当前仅支持两组实测窗口。
`X^2` 的横轴为 −2 到 2，纵轴为 −1 到 5。`SIN(X)` 的横轴为 −3.2 到 3.2，纵轴为 −1.5 到 1.5。
这些值不授权覆盖现有函数，也不授权打印。绘图只能独立执行，组合请求不会先画图再放弃打印。

## 计算器关机时怎样开始执行

普通计划和本地对象计划共用[执行前的唤醒检查](../tools/packages/mac50g-agent/src/planning/wake.ts)。只有通过整份计划的参数检查、用户授权了操作、尚未发过键，才会在首个写步骤检查是否需要唤醒。等待补参、只读查询、探索、复盘、恢复和执行中途都不会自动开机。黑屏或 CPU 空闲本身不足以判定关机。

助手须确认宿主已加载 ROM、输入已锁定、设备报告关机、CPU 空闲、没有排队或按住的键且栈深有效。非空栈还要先取得可核对的栈顶。复读状态一致后才单独按一次 ON。之后只读状态，等待屏幕连续两次稳定可读，核对栈深和原栈顶，再由当前步骤检查模式及界面。回执不明、持续黑屏、失去输入锁、栈变化或取消时停止，不补按。复盘保留 ON 记录，开机不计作重录，也不增加打印份数。

## 一句话里怎样分清输入和计算结果

[对象计划](../tools/packages/mac50g-agent/src/object-plan.ts)把输入、计算和打印目标分别绑定。输入可以是本轮新建的随机矩阵、原题给出的整数矩阵、指定的栈顶矩阵，或当前会话中已核实的对象。一条计划支持一个输入、至多一次计算。可只打印输入、只打印结果，也可按指定顺序各打印一份。若“它”有两个可能的指代，或两个名称指向同一目标，先澄清再执行。

新请求涉及创建对象时，模型先解释原题，再按[对象操作的候选定义](../tools/packages/mac50g-agent/src/planning/objects.ts)选择输入、计算和输出次序。程序独立核对原文授权、各步依赖和打印目标。校验失败时不打开计算器。本机负责绑定已核实的历史对象和指定栈顶，模型负责新建对象的提槽和计算步骤。模型不会收到旧对象的原始内存。

“生成随机矩阵并计算 rank，计算完成后打印这个矩阵和秩，矩阵 10*10”中，末尾的尺寸属于新建矩阵。助手先绑定尺寸，再按顺序选中输入和求秩结果。独立尺寸声明也可以放在句首或中间，遇到重复声明、多个输入或未知目标时不发键。“把刚才的结果乘以 3，并打印计算结果和原数”使用相同的规则，先打印新结果，再打印上轮的原数。

例如“计算一个随机行列式的 rank 并将此矩阵打印到纸带上”中，结合“秩”和“此矩阵”，助手按随机方阵理解，先询问阶数并复述要执行的动作。回复“3 阶”或“3×3”即可继续。只在当前会话接续，尺寸不合法时保留原问题。取消或提出新任务会结束这次等待。模型、客户端历史和旧对象都不能提供缺失尺寸。

若要打印原输入，[执行器](../tools/packages/mac50g-agent/src/object-execution.ts)保留一份输入，求值后核对栈顶两层，再用 SWAP 暂时交换顺序，让 PR1 打印原输入。确认新增纸带内容、份数和两层身份后再交换回来。最终计算结果在第 1 层，原输入在第 2 层。若要打印计算结果，直接核对结果并打印。每个目标单独核实。中途回执不明时立即停止，说明计算值和各项的核实状态，不再发键。

## 下一轮怎样引用同一个对象

同一对话可以引用已经离开栈顶的对象。[会话对象记录](../tools/packages/mac50g-agent/src/object-memory.ts)保留最近 8 个有已核实对象的计算轮次，每轮最多 8 项。普通按键任务记下稳定读回的结果，计划还可记下将被消耗的栈输入和核实过的中间值。每项有独立编号，变换结果可沿来源编号追溯输入。切换对话或退出助手后清空记录。日志、聊天文字和网页请求里的自报对象都不能恢复这份状态。

| 在同一对话中输入 | 助手如何处理 |
| --- | --- |
| `/objects`、`查看对象 #1` | 本地列出编号、来源、类型和摘要，指定编号可看完整值。查询不连计算器 |
| `打印这个数组`、`打印这个结果` | 若上轮生成矩阵后求秩，前一句选中矩阵，后一句选中秩。每句只授权打印所选对象一份 |
| `取回对象 #1` | 栈顶已经是该对象时不发键，否则在允许的范围内按原值重录 |
| `把刚才的结果乘以 3，就地替换。` | 验证整数仍在栈顶，再录入操作数并核对两层。栈顶已变就停止 |
| `用它求行列式，矩阵也留着。` | 确认唯一的方阵，复制后计算，复查原矩阵仍在下一层 |
| `查看刚才求秩的结果`、`打印刚才求秩用的矩阵` | 从上次操作的结果编号或输入编号中选择对应对象。第一句只读，第二句仅允许打印指定矩阵一份 |
| `再打印一次` | 上次任务只打印一个对象时，在栈顶两层中核对该对象，追加一份并保留栈序。上次打印了两项时，先询问要重印哪一项 |
| `把刚才打印的数乘以 3，就地替换。` | 取上次打印使用的对象，只执行本轮明确要求的乘法 |

[引用解析](../tools/packages/mac50g-agent/src/object-request.ts)先找出本轮指定的对象和动作。上次只使用一个对象且没有新结果时，“它”可以指向那个对象。其余代词看最近一个有记录的轮次，指定类型可定位到最近包含该类型的一轮。尺寸只用于核对。来源过期、多个候选或动作不明确时，请用户指定编号或澄清，不发键。已识别的引用由[本地执行器](../tools/packages/mac50g-agent/src/object-execution.ts)处理，不调用模型重建对象。

[操作引用](../tools/packages/mac50g-agent/src/operation-reference.ts)使用上一次通过验证的设备任务里的动作、输入编号和结果编号。新设备任务开始后，旧操作关联即失效。新任务若失败或被取消，不会向前寻找另一次成功操作。打印按实际顺序记录使用的对象编号，不产生新的计算结果。只有所有编号与读回值逐一相符，整组打印记录才可供下一轮引用，避免漏记一项后误判目标唯一。历史动词只用于定位来源，执行权限仍由本轮指令给出。

省略宾语时，本轮须明确要求单次打印、求秩、求行列式或取回，并且上次任务中的对应动作只有一个可核实的输入。没有上次任务记录时，“这个结果”不能自动指向栈顶。原地追加打印只在当前栈顶或第 2 层核对到目标时执行。第 2 层先交换、打印再换回。缺少目标时请明确指定对象，助手不会自行重录、扩大到全栈或重放上次计划。

[范围解析](../tools/packages/mac50g-agent/src/operation-scope.ts)只接受当前请求明确指定的范围。引用旧对象不会继承创建、打印、改写或清栈的权限。各步骤共享输入锁、预算和取消信号。[按键授权检查](../tools/packages/mac50g-agent/src/authorization.ts)在每次 PR1 前核对顺序、输入或结果的身份、实际栈顶和完整命令。每项授权在发送前消耗一次。模型工具不能自行指定这份清单，纸带异常或打印回执丢失时不补印。

[按原值重录](../tools/packages/mac50g-agent/src/planning/restore-object.ts)限精确十进制 RPN 主栈，支持整数和最多 10×10 的整数矩阵，另受按键预算限制。重录会在原栈上增加一层，打印后该层仍在。程序核对类型、完整值、宿主提供的原始对象字节、栈深和原栈顶。其他可识别类型可查询，离栈后不通过执行表达式或重放旧按键恢复。

## 用两条测试讲清执行边界

### 成功路径：在原栈上计算 12 × 34

[隔离联调](../tools/evals/agent.smoke.mjs)的 `basic-02` 用固定模型响应驱动真实 MCP 和 ROM。
起始栈中有 73，以下按键属于 RPN 模式。

| 环节 | 可以检查的证据 |
| --- | --- |
| 模型提出动作 | `press_keys` 的参数为 `one two enter three four multiply` |
| 本地执行 | 工具在本轮列表中，键名和时长符合定义，预检通过后按序提交 |
| 设备接收 | 测试宿主记录 6 次按下、6 次释放，建场按键另计 |
| 独立读回 | 栈从顶到底为 408、73，原有对象仍在 |
| 生成答复 | 固定模型从实际读回提取结果。测试另行检查栈和矩阵边沿 |

工具调用成功只能说明调用已经返回。比如用户要求重新计算 42，事先就有 42 的栈顶无法证明本轮做过乘法。
重算 6×7 需要核对本轮的两个操作数、乘法和新增栈层。原栈 `[42, 73]` 应变成 `[42, 42, 73]`。

### 拒绝路径：模型换一种工具请求清栈

用户说“不要清空栈，计算 2+3”。[离线故障 06](../tools/evals/probes/faults.mjs)
分别尝试准备工具清栈、原始组合键、技能被拒绝后改发原始按键。三次都应零发键、保留原栈。
在隔离宿主的另一项测试中，脚本连续尝试准备工具、RPN 命令、右 Shift 加退格和 F6。
实际矩阵没有边沿，栈保持不变。即使答复复述旧值也不会显示验证成功。

- **参数和权限分开判断。** Zod 能确认键名及参数类型。F6 可能对应主栈 CLEAR，也可能对应表单 OK，
  需要从当前 LCD 核对。未加修饰键的 F6 需单独发送，避免同一批前面的按键改变菜单。
- **确认必须绑定现场。** 单独的清栈指令才触发[独立确认](../tools/packages/mac50g-agent/src/clear-stack.ts)。网页或 CLI 由用户批准，30 秒过期。执行前复核主栈、软键与全部原始对象，最多 64 层。完成后确认栈深为 0。
  删除变量和重置内存仍禁用。已识别的变量名、模式与打印范围受原题约束，自定义程序副作用无法穷举。
- **授权范围有限。** 这些检查位于内置 Agent。其他 MCP 客户端直接连接桥接进程时，
  只经过 MCP 与宿主自身的校验，不会运行 Agent 的任务策略。

## 没有数值栈顶时如何验收

- [绘图](../tools/packages/mac50g-agent/src/planning/plot.ts)从空函数表开始。X² 使用横轴 [−2, 2]、纵轴 [−1, 5]，SIN(X) 使用横轴 [−3.2, 3.2]、纵轴 [−1.5, 1.5]。程序先按原题核对四个窗口边界，再对连续两次一致的原始 LCD 逐列比较函数位置，允许两像素误差。坐标轴、刻度、软键菜单单独处理，空图与多余曲线都不能通过。
- 打印前后各读一次纸带。[PR1 校验](../tools/packages/mac50g-agent/src/planning/paper.ts)按对象类型和打印机自动折行规则比较本次新增的完整内容与字节数，确认只打印一份、原纸带前缀一致、打印前后栈顶和栈深未变。纸带不可读时不补印。
- 蜂鸣器缺少音频回传。即使模型声称听到声音，程序也只能展示有无 BEEP 键序回执。

## 读代码时从哪几个函数开始

| 想讲清的问题 | 从这里读 | 设计取舍 |
| --- | --- | --- |
| 什么时候接管计算器 | [runAssistant](../tools/packages/mac50g-agent/src/assistant.ts) 和 [CalculatorSession](../tools/packages/mac50g-agent/src/calculator-session.ts) | 手册不连设备，跟练只读，代操作才申请写锁 |
| 如何接入多家模型 | [createProvider](../tools/packages/mac50g-agent/src/providers/factory.ts)、[streamCompletion](../tools/packages/mac50g-agent/src/providers/sdk.ts)、[消息转换](../tools/packages/mac50g-agent/src/providers/messages.ts) | AI SDK 6 处理流式协议，保留 DeepSeek 推理回传和 Claude 签名。用可注入的 LLMProvider 做离线回放 |
| 手册从哪里来 | [手册检索](../tools/packages/mac50g-agent/src/manual-search.ts) 和 [只读索引](../tools/packages/mac50g-agent/src/manual-index.ts) | Agent 在 Node.js 进程内读取 SQLite。两库共享一次本机查询向量，摘要不匹配的库只按关键词检索 |
| 一轮对话如何继续 | [runAgentLoop](../tools/packages/mac50g-agent/src/agent.ts) 和 [requestModel、observeTool](../tools/packages/mac50g-agent/src/run-steps.ts) | 主循环选择下一步，共用函数将同一工具编号写入日志和界面事件 |
| 谁能发键 | [createToolExecutor](../tools/packages/mac50g-agent/src/tool-executor.ts) 和 [guardInput](../tools/packages/mac50g-agent/src/authorization.ts) | 每个任务单独注册允许的工具，Zod 生成声明并检查实际参数。高级录入展开后的按键也要受检 |
| 怎样跨进程 | [MCP 客户端](../tools/packages/mac50g-agent/src/mcp-client.ts)、[桥接工具](../tools/packages/mac50g-mcp/src/tools.ts)、[Swift 控制服务](../Sources/Mac50g/CalculatorControlService.swift) | 子进程通过标准输入输出通信，桥接层通过本机 Unix 套接字访问宿主 |
| 谁运行 ROM | [EmulatorSession](../Sources/Mac50g/EmulatorSession.swift) 和 [Emu48LegacyCore.h](../Sources/Emu48LegacyCore/include/Emu48LegacyCore.h) | worker 处理排队输入，通过稳定 C 接口运行模拟内核。AppKit 与 Agent 均不直接操作 CPU 寄存器 |
| 结果为什么可信、何时不够 | [按键后等待](../tools/packages/mac50g-agent/src/key-readback.ts)、[最终读回](../tools/packages/mac50g-agent/src/verify.ts)、[一致性检查](../tools/packages/mac50g-agent/src/verification.ts) | 共用队列和 CPU 空闲判据。最终读回比较相邻两次 LCD、焦点、栈、深度和长按状态，单独核对最终声明 |
| 如何暂停和复盘 | [检查点](../tools/packages/mac50g-agent/src/checkpoint.ts)、[续算](../tools/packages/mac50g-agent/src/resume.ts)、[复盘](../tools/packages/mac50g-agent/src/recap.ts) | 分开记录请求、接收、观察到变化、已验证和未知。复盘不连设备 |
| 如何跟练 | [导师](../tools/packages/mac50g-agent/src/tutor.ts) | 每条消息触发一次观测，明确请求演示才另开持锁任务 |
| 如何限制长对话 | [上下文](../tools/packages/mac50g-agent/src/context.ts) | 压缩保留原题和最近六轮完整工具配对，重复观测或多次输入失败会暂停 |

## 怎样复现和解释数据

先按[项目说明](../README_ZH.md)安装工具依赖，在仓库根目录运行。
前两项不需模型密钥或 ROM，最后一项需要[本地测试 ROM](../tools/evals/rom/README.md)。

```sh
pnpm --dir tools --filter @mac50g/agent... run build
pnpm --dir tools eval:probes
pnpm --dir tools eval:all
```

- [协议测试](../tools/packages/mac50g-agent/test/sdk.test.ts)替换 HTTP 传输，让 SDK 实际编码请求和解码流。
  [授权测试](../tools/packages/mac50g-agent/test/authorization.test.ts)检查模拟宿主实际收到的调用。
- [离线评测](../tools/evals/probes/README.md)覆盖声明、任务判定与故障处理共 34 个定向样本。100 道固定路径和 281 个检查点复核设备。隔离联调用脚本提供模型提案。
- [Flash 对照](AI_AGENT_EVALUATION.md)展示四题配对与单题七配置。通过设备验收、产品显示已验证、独立评审通过是三个不同指标。
