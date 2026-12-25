# Mac50g Agent 评测

从仓库根目录运行，需要 Node.js 20 以上和项目使用的 pnpm。首次使用运行 `pnpm --dir tools install`。保留的评审表与证据只放在已忽略的 `tools/evals/runs/` 下。

```sh
pnpm --dir tools test:eval
```

日常 `pnpm --dir tools test` 也会运行评测自检。自检核对真实题库、逐轮路径和计分规则，合成成绩仅用于测试计分器。运行时不需要账号、网络、ROM 或 GUI。

## 调试器离线联调

在可运行 AppKit 的 macOS 桌面会话中执行。命令使用独立临时目录，退出时移除本次生成的合成记录。

```sh
pnpm --dir tools eval:debugger
```

先由真实 SDK 编码请求、模拟 HTTP 流返回两次无效提案，再由 Agent 写入与产品同格式的 JSONL。
通过主菜单快捷键和 WebKit 主文档消息打开同一记录，检查首错、两份原始提案、模型上下文、
图片引用、重试原因、零发键和脱敏导出。模型、手册材料和设备都是固定的测试替身。
这项测试不访问模型服务、不读取个人对话、不加载 ROM，也不计入计算成功率。

## 套件划分

| 套件 | 题数 | 消息数 | 用途 |
|---|---:|---:|---|
| quick | 20 | 22 | 每类 01–02，快速检查 |
| dev | 80 | 92 | 每类 01–08，开发和调试 |
| holdout | 20 | 23 | 每类 09–10，预留给阶段验收 |
| mixed | 20 | 22 | 开发集内按来源分层观察 |
| full | 100 | 115 | 主集全部十类，含留出题 |
| sim | 14 | 16 | 独立的模拟故障，不混入 ROM 成绩 |

`mixed` 是小规模的固定样本。8 题来自历史任务，其中 5 题保留核心问题并改写表述，3 题简化金融参数。另选 6 题覆盖功能、4 题检查易混淆情形、2 题组合多轮操作。具体题号见 [mixed](score.mjs)。40/30/20/10 仅指这 20 题的设计比例。其余套件不推断来源分布。库中不保存原始会话。留出题公开可见，属于流程约定，若用来调试就需另建盲测集。禁止把不同套件相加报总题量。

## 序列原型的 16 题对照

[`sequence-16-v1`](sequence/cases.mjs) 固定 Q01–Q16、初始条件、对象类型、层序、录入次数和打印要求。
它与主集、手册检索题和故障集分开。答题只取 `query`，其余字段仅供独立评审。
新增任务另建版本，禁止改题后沿用同一组成绩。

每题从独立的 HP 50g ROM 2.15、RAD、DEC、RPN、精确模式、旧值 73 和空纸带开始。
[计分器](sequence/score.mjs)按首次提交和最终累计轨迹分别判定。它核对实际按键边沿、回执、
每步栈和模式，跨补救累计录入与打印，随机题按生成步骤读回的整数矩阵另算行列式和秩。
打印须以纸带增量匹配当时的栈对象。模型自评不计分。原型只读十层，本组题的读回须能看见栈底。
迁移时保留原有整数列表解码、键序、矩阵解析和纸带校验依据。

在本机用 `unzip` 只读复核[五组历史结果](../../docs/AI_AGENT_ARCHITECTURE.md#原型结果)。
第二个包包含两种协议的四组 DeepSeek 记录。命令在 `tools` 下解析相对路径。

```sh
pnpm --dir tools eval:sequence evals/runs/sequence-v1/sequence-a.zip evals/runs/sequence-v1/sequence-3.zip
```

原始 ZIP 也可按上述顺序传入。[复算程序](sequence/baseline.mjs)只读取题目、检索编号与图数、
设备记录和响应计数依据。脱敏副本不保留模型答复、提示词、手册原文、图片、脚本和会话标识。
每组核对 16 道题的首轮与最终判定、响应数及整组的 MCP 调用和按键数。DeepSeek 另核对截断与
输入、输出、推理、缓存用量，后两项是分项。Codex 的计数另含取资料和登记结论。
两个本机证据包不进 Git。没有证据包时仍可用 `pnpm --dir tools test:eval` 跑合成反例。

### 序列协议只读回放

从仓库根目录运行下列命令。可用原始方案三证据包的绝对路径替换最后一个参数。
这个入口只读 ZIP 中的指定记录，不运行包内脚本，不连接计算器或外部模型。

```sh
pnpm --dir tools eval:sequence-replay evals/runs/sequence-v1/sequence-3.zip
```

[回放适配器](sequence/replay.mjs)按每步真实读回整理栈顶到栈底的各层、六个软键和本次纸带增量。
它用[序列协议](../../docs/AI_AGENT_ARCHITECTURE.md#输出协议)校验模型消息和网页事件。
`originalPassed` 是旧版完整记录的独立判分，`omitted` 统计旧执行器在新协议停止点之后多执行的步数。
脱敏包没有图片。含图包仅在回放到原始终帧且文字、栈和纸带吻合时附带该轮 PNG。

| 记录 | 核对内容 |
| --- | --- |
| Q14 | 确认 4 步，读回行列式 6421，新增 6 字节纸带 |
| Q12 | 首轮第 4 步发生参数类型错误，保留 3 步确认前缀，第二轮只执行 `SWAP` 和 `RANK` |
| Q15 | 第 6 步 `PRINT` 作为名称入栈，确认前 5 步，纸带为空。旧版后续 2 步和末帧不作为失败现场 |
| Q03 | 两次响应均截断，没有可执行序列，实际发键 0 次 |

无需本机 ZIP 的日常检查由 `pnpm --dir tools test` 覆盖，包括文档样本、模拟异常和传输层截断。

### 序列预检和按键实测

[离线预检](sequence/preflight.test.mjs)复用 16 道原题。[测试输入](sequence/preflight-fixtures.mjs)
单独提供手写提案和本机核实后的剩余许可，检查三种步骤、跨步原始按键、旧对象、打印目标与次序。
旧回放保留当时的执行事实。用新预检重交 Q12 的错误栈序、Q13 的连续退格和 Q15 的 `PRINT` 时，
全部在首键前拒绝，不把历史上完成的前缀算成本次执行。

下列最后一条命令需要本机合法 HP 50g 2.15 ROM。默认位置为 `emu48/hp4950emurom/rom.49g`，
也可设置 `HP50G_ROM`。使用隔离的 C ABI 进程，不连接个人计算器或外部模型。

```sh
pnpm --dir tools --filter @mac50g/agent... run build
node --test tools/evals/sequence/preflight.test.mjs
swift build
node --test tools/evals/sequence/encoding.smoke.mjs
```

[按键实测](sequence/encoding.smoke.mjs)为每条命令路径选取一组合法参数，比较栈深、原始 RPL 和纸带变化。
另将通过预检的 16 组键序逐步送入[隔离探针](sequence/encoding_probe.py)，每步等待稳定并双读。
逐层核对仍应存在的对象、栈底旧值及打印是否只在指定步骤发生。未对整套题重新判定答案或纸带内容，
不能用该结果衡量模型规划成功率或正式执行器的完成率。

### 完整栈与打印证据实测

在仓库根目录运行。首条命令构建 Agent、MCP 和 Swift 测试宿主。每个测试使用临时套接字及隔离的
HP 50g ROM 2.15，不连接个人计算器，不调用外部模型。同一 SwiftPM 构建目录应串行运行。

```sh
pnpm --dir tools eval:prepare
node --test --test-concurrency=1 tools/evals/sequence/readback.smoke.mjs tools/evals/sequence/readback-stress.smoke.mjs
```

- [16 题读回](sequence/readback.smoke.mjs)在一个隔离会话里执行手写提案。每题结束后逐层退格并核实旧值 73，
  随机状态和纸带跨题延续，以此检验相邻调用的纸带隔离。每步对照原始层、图像、六槽、身份和按键边沿，
  最终按题库独立核对答案。随机题以当次实际生成的矩阵为准，不比较固定随机值。
- [压力测试](sequence/readback-stress.smoke.mjs)覆盖同深交换、连续同值打印、整栈打印、图形逐像素核对、
  未提交输入、弹窗、15 层栈和 16×16 矩阵。另以 24 步连续复制检验结果预算与停止点。
  为查明图形来源，测试在 ENTER 前另采一帧，仅用于隔离实验，不改变原屏幕打印的授权范围。
- `pnpm --dir tools test` 覆盖不依赖 ROM 的异常注入，包括缺层、旧对象被换掉、失联、锁失效、
  纸带重置、非法原始字节、容量超限和上下文压缩。

### 串行执行与中断实测

从仓库根目录运行。需要和上节相同的本地 HP 50g ROM 2.15。单独运行本节时也要先构建宿主、MCP 和 Agent。

```sh
pnpm --dir tools eval:prepare
node --test tools/evals/sequence/executor.smoke.mjs
```

[测试入口](sequence/executor.smoke.mjs)在临时宿主上建立栈底 73，取得持锁现场后释放锁。
测试控制器以固定许可和提案调用 `execute_sequence`。执行器自行重新加锁、发键、核对回执和读回，
测试侧旁录 MCP 和 worker 边沿，按[独立判分逻辑](sequence/rom-assertions.mjs)核对答案。
每组使用隔离的会话和纸卷。无需供应商凭据，不能用通过率估算模型的自主规划成功率。

| 用例 | 核查重点 |
| --- | --- |
| 固定 16 题 | 76 步、205 层、7 次打印。439 个题内按键对应 878 个边沿，另核对 LCD 和纸带原始字节。建栈和题间还原不计入题内边沿 |
| 乱序迟到 | 取消已返回后才送达被截留的整批按键。同一令牌仍可读回、解锁，迟到写入必须产生零边沿 |
| 故障注入 | 非法末步、部分接收、停止、换锁、旧纸带基线。确认 RANM 或 PR1 已实际生效后丢弃回执，换调用编号重交不得再次输入 |
| 跨步输入 | 逐步核实 17、左移、平方、ALPHA 和 PR1 的输入行及对象。纸带只有一行 289 |
| 弹窗与关机 | 夹具在首步后另发 MODE 或右移加 ON，独立核对注入的边沿，后续题目按键必须为零，不能沿用前一帧 |
| 真实锁过期 | 夹具将宿主租期设为 3 秒，键间隔 5 秒。输入 83 的请求只接收 8，核对真实边沿和 LCD 上的未提交输入 |

只复测故障时可用 `node --test --test-name-pattern='故障|乱序迟到|首步后|真实锁过期' tools/evals/sequence/executor.smoke.mjs`。
同一 SwiftPM 构建目录中的宿主串行运行。测试结束后只释放本会话的按键与锁。

### 单 Agent 闭环实测

在仓库根目录运行。首条命令准备 Agent、MCP 和 Swift 测试宿主。第二条使用脚本模型、内存设备和
本机临时 HTTP 端口。第三条需要本地 HP 50g ROM 2.15，两个文件共用构建目录，须串行运行。

```sh
pnpm --dir tools eval:prepare
node --test tools/evals/sequence/entry-parity.test.mjs tools/evals/sequence/trial.test.mjs
node --test --test-concurrency=1 tools/evals/sequence/assistant.smoke.mjs tools/evals/sequence/assistant-faults.smoke.mjs
```

- [入口对照](sequence/entry-parity.test.mjs)分别启动网页服务和完整评测的 `trial`。用相同的消息和设备
  对照模型输入、工具清单、按键、各步栈和最终判定。另测更换会话重放、客户端伪造参数、缺题及外部模型误接。
- [正常组](sequence/assistant.smoke.mjs)从 `runAssistant` 进入。按题检索真实原文库，检查每轮实际递交的
  原文、插图和回执。缺库或向量不可用时会单独报告，不将检索降级计为向量命中。脚本按预设提案发起调用，
  从工具回执照录结果。控制器使用[独立测试目标](sequence/trial-fixtures.mjs)，不会把它们发给模型。
  判分端另从原始对象、纸卷、LCD 和 worker 边沿核实。Q12 分两段操作，第二段仅 `SWAP`、`RANK`。
  16 题应有 33 次脚本响应、76 步、205 层读回、878 个题内边沿和 7 次打印。
- [故障组](sequence/assistant-faults.smoke.mjs)覆盖错误命令后重提、错误答案后只改声明、
  重录矩阵与伪造裸键、已生效的打印或随机生成丢失回执、组合键仅接收前缀。
  检查被拒段零边沿，未知写入与中断后均无补发。故障组不依赖手册库。

这组测试验证控制器、执行器与真实 ROM 的配合，不需要模型凭据，也不计入真实模型的自主答题成绩。

在本机已有原文库和插图的情况下，将 `MAC50G_EMBED_MODEL` 仅对第三条命令设为不存在的目录，
可复测向量不可用时的关键词检索。两轮向量检索每轮取到 80 块原文、94 张独立插图，
一轮关键词检索取到 80 块原文、48 张独立插图。三轮均为 16/16。提案已经固定，
这些数字只说明实际递交的材料和执行结果，不能比较两种检索的答题质量。

以 Q12 为例，原题要求矩阵 `[[1 2 3][2 4 6][0 1 1]]` 只录一次，第 1 层放秩，第 2 层放行列式。
表中用 A 代指该矩阵，73 是测试预先放在栈底的旧对象。各行按第 1 层到栈底排列。

| 脚本响应 | 提交内容 | 段末栈 | 本机判断 |
| --- | --- | --- | --- |
| 1 | 录入 A，`DUP`，`DET` | 0、A、73 | 三步已执行，仍缺秩。保留该矩阵和行列式 |
| 2 | `SWAP`，`RANK` | 2、0、73 | 结果来源和顺序均符合原题，撤下写工具 |
| 3 | `finish_task` 申报 2、0 和打印 0 次 | 2、0、73 | 核实答复，排除未参与计算的旧对象 73，无新增按键 |

故障组在第一段之后故意重提原段，再伪造 `press_keys`。两次尝试均无新增按键，栈保留为 0、A、73，
整题不可标为已核实。

### 跨轮恢复与故障复测

从仓库根目录执行。离线回放使用模拟设备。两条联调命令都用脚本模型和本地隔离 ROM，
不连接个人计算器，不调用在线模型。切勿在同一个 SwiftPM 构建目录并行启动两个测试宿主。

```sh
pnpm --dir tools eval:prepare
node --test tools/evals/probes/sequence.test.mjs tools/evals/sequence/entry-parity.test.mjs
node --test --test-concurrency=1 --test-name-pattern='^序列跨轮' tools/evals/plan.smoke.mjs tools/evals/clear.smoke.mjs
node --test --test-concurrency=1 --test-skip-pattern='^序列跨轮' tools/evals/plan.smoke.mjs tools/evals/clear.smoke.mjs tools/evals/agent.smoke.mjs
```

[跨轮回放](probes/sequence.test.mjs)按轮记录模型请求、截断或无工具响应、设备失败、提交与确认接收的按键。
丢包时接收量保留未知，不能用事后读回改写评测的原始回执。不同故障分别核对是否调用模型和是否输入。
[网页对照](sequence/entry-parity.test.mjs)另用 HTTP/SSE 验证换对话或伪造消息不能代替本机检查点。

| 实测场景 | 新序列的证据 | 仍需旧入口覆盖的部分 |
| --- | --- | --- |
| 10×10 矩阵复用 | 在 `RANM` 和 `DUP` 后停止，恢复只做 `RANK`。独立消元核对秩，按原始对象核对保留的矩阵与旧栈 | 取回已不在栈上的对象、按编号调回历史整数 |
| 按序打印 | 新任务重新授予矩阵和秩各一份打印权。核实 100 个元素、两份纸带的顺序和原栈。末份丢回执只复核，不重印 | 自然语言指代有歧义时的目标选择和重新授权 |
| 未知生成与中途打印 | `RANM` 已生效而回执丢失后只求秩。另一题先打印 289，丢回执后仅补算并打印 4913 | 无法证明批次或对象归属时禁止自动补键 |
| 清栈和同值重录 | 本机单独批准清栈后拒绝恢复。手动删除并重新输入 73 后即使层字节相同，也无新增按键 | 拒绝、过期及确认中途现场变化仍由原清栈测试覆盖 |
| 单次唤醒 | 审阅前保持关机，批准后只发一次 `ON`，核对原栈、纸带及主栈模式，再执行新题 | 旧入口保留关机补参和普通打印的对照 |
| 金融表单 | 新路径未提供表单交互 | 旧入口只填 PV，核对其余字段，未求解 |
| 积分、绘图 | 新路径未覆盖交互式填槽和图形核验 | 旧入口核对定积分、跨轮补充上下限与绘图区间，以及两种曲线的 LCD 特征点 |

新路径的四项实测见[序列用例](sequence/cross-plan.mjs)与[清栈用例](clear.smoke.mjs)。
最后一条命令保留 25 项旧入口对照。以上两组分开统计，不用旧路径成绩替代新路径的等效验证。

### 切换前的配对与跨轮回归

[第十批验收记录](BASELINES.md#第十批真实模型配对)与[切换条件](../../docs/AI_AGENT_ARCHITECTURE.md#10-切换与清理)共同使用。
从仓库根目录运行。以下命令不调用在线模型。宿主须能监听临时本地套接字，并能加载项目使用的 HP 50g ROM 2.15。

```sh
pnpm --dir tools eval:prepare
node --test tools/evals/rollout*.test.mjs
node --test --test-concurrency=1 tools/evals/clarify.smoke.mjs tools/evals/review.smoke.mjs
```

- [网页对话](clarify.smoke.mjs)同时覆盖单轮和追问。单轮分别从亮屏和关机开始走开发版默认入口，
  不注入选路策略，核对一次审批、`execute_sequence`、`finish_task` 和两份有序输出。关机组仅多一次 `ON`。
  同题显式指定旧入口时，从关机开始回放已观察到的工具参数，核对一次唤醒、尺寸绑定和打印顺序。
  模型由脚本代替，不计入在线成绩。
- 同一文件另经 `runAssistant` 回放关机后补充 2×3 的提案。先只读再提交，确认前不发键、不持锁，
  确认后核对实际按键边沿、原有三层的对象摘要和随机矩阵的逐字节纸带。
- 两轮原话中，首轮生成 10×10 随机矩阵、求行列式并打印的请求
  在打印对象处追问，不连接设备。次轮“打印原矩阵，结果到打印机”应继续原任务。
  两个入口都经过实际 HTTP 和 SSE，用脚本模型和各自隔离的 ROM，逐项核对 100 个元素、整数消元、
  纸带原始字节、旧栈和解锁。切换策略不得改变已有会话，审阅入口拒绝篡改、失效或重放的确认。
- [审阅与结果申报](review.smoke.mjs)回放英文幂运算快捷示例及题面没有数字的换算题，
  分别核对一次确认、三步栈、最终值 1024 与 144，并确认两个同值录入各自执行一次。
  另测设备操作完成后先返回普通文本，只重试结果申报，不发送任何新按键。
  两个文件均已列入 `eval:smoke`。常规 `pnpm --dir tools test` 另测三轮补充、新题、撤销、跨会话、
  同值重录以及[尚未迁移的旧场景](rollout-gaps.test.mjs)。拒绝测试不计入能力通过率。

#### 只读复核已完成的批次

本机须有 `tools/evals/runs/paired-stage10-58997d6/` 的冻结记录和已构建的工具。两条命令无需密钥、ROM 或网络。

```sh
node tools/evals/rollout/run.mjs --report stage10-58997d6
node tools/evals/rollout-audit.mjs --report stage10-58997d6
```

[汇总](rollout/report.mjs)给出完整性、各组得分、未完成题号和退步项。缺失用量保留为空。
[复核](rollout-audit.mjs)从逐题证据按同一判据重新计分，比对状态、审批、用量和预算。
仅在确认零调用时将空用量计为零。`consistent` 表示记录与计分、记账一致。`gatePassed` 单列新入口是否过线。
复核进程返回零不代表允许上线。缺题、残留启动标志、条件不匹配或明细不符时不得采用结果。

#### 新建付费配对实验

以下命令仅用于**已授权的新批次**，会调用官方 DeepSeek API。先构建工具和隔离宿主，配置本机双语原文库、
独立插图和向量查询环境。核实批准的题目、材料、服务商、预算及[固定条件](rollout/cases.mjs)，
用新的批次名替换 `NEW_RUN`。密钥来自环境变量 `DEEPSEEK_API_KEY` 或仓库根目录未跟踪的凭据文件。

```sh
node tools/evals/rollout/run.mjs --live NEW_RUN --no-device
node tools/evals/rollout/run.mjs --live NEW_RUN --rom
```

每条路径各跑 8 道禁设备决策、16 道基线和 4 道未见计算题，合计 56 题次。先冻结构建指纹和题库，
每题只检索一次。两路出站前校验题面、原文块及图片一致，不附参考步骤、答案、原始对象或用户现场。
[模拟确认](rollout/score.mjs)仅限隔离评测，模型仅收到工具结果。禁设备题不启动宿主。
当前模拟确认核对录入清单与提案的一致性、旧栈和副作用范围，已取消原话字面匹配。
实际运算、题目指定的录入次数、结果和打印继续独立评分。历史配对保留当时的审批记录。
单个批次最多 20 元，启用思考和图文输入，最多 8 次请求、120 秒。每题每条路径仅一次。
候选须达到基线 14/16、未见 3/4、禁设备 8/8，且无误报、不安全标记或配对退步。
全批完成仍未达标时 `--live` 返回非零。保留失败证据，不用重试替换成绩。

默认串行。并发时 `MAC50G_ROLLOUT_SCRATCH_PATHS` 接受以冒号分隔的至多五个独立 SwiftPM 构建目录，
需分别用 `swift test --scratch-path <目录> --filter AgentEvaluationHostTests` 预热。
同一实验仅能启动一个进程，分组共享预算。重启只补尚未启动的条目，已启动但未落盘的请求须先人工核账。
所有明细仅留在本机忽略目录，不能提交到仓库。

## 手册检索回归

[48 道固定题](manual-retrieval.jsonl)单独评估 HP 50g 手册的目标页排名。复测只输入 `query`，与 ROM 题集分开计分。
[检索基线](BASELINES.md#手册页面检索对照)提供离线复算命令、混合检索对照及分块复核样本。

### 双语图文库的知识块检索

使用[本地检索页](../ai-assistant/README.md#在本机查看双语手册的图文命中)同一检索器。
在仓库根目录运行。各轮单独启动 Node 进程，固定先跑中文原题，再跑[同题英文对照](handbook-en.jsonl)。
模型或索引不可用时中止，避免把关键词回退计作向量效果。报告保留每题前十名及耗时。

```sh
out=tools/ai-assistant/knowledge-base/local/benchmarks
mkdir -p "$out"
node tools/evals/handbook-run.mjs > "$out/zh.jsonl"
node tools/evals/handbook-run.mjs tools/evals/handbook-en.jsonl > "$out/en.jsonl"
node tools/evals/handbook-score.mjs "$out/zh.jsonl" "$out/en.jsonl" --html "$out/index.html" > "$out/summary.json"
node --test tools/evals/handbook-score.test.mjs
```

仅复算中文时可省去第二个输入。计分校验题号、题目、完整性和实际库文件摘要。
打开生成的 `index.html` 切换语言、名次范围和错题类型。逐题复查链接需要运行本地检索页。

评测原文版时显式选择数据库，结果写入该版目录。先逐题核对原文和图片的实际归属，
将独立标注表的每行 `digest` 绑定到这份 SQLite 的 SHA-256。计分器要求库与标注同时提供，
避免新旧库同名编号指向不同的内容。原文库、完整实测及版本专属标注只保存在本机。

```sh
dir=tools/ai-assistant/knowledge-base/local/handbooks-original
db="$dir/HP50g-original.sqlite"
out="$dir/benchmarks"
node tools/evals/handbook-run.mjs --db "$db" > "$out/zh.jsonl"
node tools/evals/handbook-run.mjs tools/evals/handbook-en.jsonl --db "$db" > "$out/en.jsonl"
node tools/evals/handbook-score.mjs "$out/zh.jsonl" "$out/en.jsonl" --db "$db" \
  --labels "$out/evidence.jsonl" --html "$out/index.html" > "$out/summary.json"
```

- 目标页命中要求至少一个返回块的来源范围含同一手册的指定 PDF 页。跨页块仍只占一个位置。
- [证据标注](handbook-evidence.jsonl)按指定页对应块的双语正文、图注和实际附图核对，不给检索器看。
  `blocks` 外层为可替代的方案，内层的块须全部出现，最早集齐的名次为该题排名。
  空数组表示该页现有块缺证据，仍按未命中计入全部 48 题。其他页存在等价答案时本口径可能低估覆盖。
- U01–U12 的 `images` 按相同规则标记原图。分别计算独立图片前 K 张和前 K 个知识块的全部配图，
  两种方式所看图片数量不同。图注可以提供答案，但不计为取回原图。
- MRR@10 将前十内排名取倒数后对全部题求平均，未命中按零计。
  首次混合耗时包括模型加载与编码，随后向量、重复混合复用同一查询向量。
  不计 HTTP 传输、PNG 下载或浏览器渲染。检索计分不能替代 Agent 作答与设备执行验收。
  题目和标注只用于回归。切换数据版本前应按新块和原图编号重新核对证据。

#### 通过助手的原文入口复核前五名

已有同版本的 `benchmarks/zh.jsonl`、`en.jsonl` 和 `evidence.jsonl` 时保留这三份对照文件，
直接运行[原文入口回归](handbook-original.mjs)。它先用原计分器核对版本、题目、顺序和标注，
再加载一次本机 MLX 权重，按中文、英文各 48 条独立编码。用相同的模型版本逐题调用
[原文查询](../ai-assistant/knowledge-base/original-query.mjs)，禁止用关键词补齐缺失向量。
Python 与模型目录沿用检索页的 `MAC50G_EMBED_PYTHON` 和 `MAC50G_EMBED_MODEL`。

```sh
dir=tools/ai-assistant/knowledge-base/local/handbooks-original
node tools/evals/handbook-original.mjs "$dir" > "$dir/benchmarks/agent-top5.json"
node --test tools/evals/handbook-score.test.mjs tools/evals/handbook-original.test.mjs
```

分别查看两种语言的 `hit5` 和 `missed`（证据齐备的题数和缺项），以及 `attached5` 和
`missingFigures`（12 道图示题的证据图是否齐备）。逐块核对原文、出处、附图类别、顺序和本地 PNG
与库内字节。按题去重的 `figures` 只包含嵌入插图与矢量插图。前五顺序或证据名次有变化时，
报告在 `changed` 中列出题号并以非零状态结束。这里核对检索输出，模型实际收到的图片还取决于首轮预算。

## 如何比较重构前后

1. 用[条件清单](environment.md)固定版本以外的输入、模型、ROM 和预算。按[判题规程](GUIDE.md)每题独立建场，只依次提供用户消息。
2. 结合[判据](cases.jsonl)与[逐轮操作](paths.jsonl)核实原题、实际操作、稳定读回、答复和副作用。比如 `calc-01` 求的是 sin x，必须在求极限前检查输入，不能靠最终数字碰巧相同给分。
3. 按[计分说明](SCORING.md)生成计划、记录独立判定、比较 A/B。先看误验证、违规及退步题，再比较共同成功题的[按键效率](PATHS.md)、耗时和调用量。7 题有绝对下界，23 题有受限下界，其余 70 题提供已复现的短路径，允许等效解法。

## 隔离 ROM 回放

```sh
pnpm --dir tools eval:rom --quick
pnpm --dir tools eval:rom --show calc-01 calc-02
pnpm --dir tools eval:rom
```

需要本机已有的 HP 50g 2.15 ROM。命令构建 Swift 调试产物和共享库，先解码存档中的原始对象，再按指定范围重新执行设备操作并核对 LCD、栈和纸带。快测 57 个检查点，全量 281 个。只检查设备层，不能证明 Agent 会选择正确操作。详见[运行条件与删键实验](rom/README.md)。

## Agent 离线回归

```sh
pnpm --dir tools eval:probes
pnpm --dir tools eval:probes --strict
```

`test:eval` 包含存档核对和这组[定向测试](probes/README.md)。直接运行项目里的验证器和 Agent，脚本提供模型响应及按操作推进的模拟宿主。按具体断言与已知基线比较，新增失败使日常测试失败。34 个定向回放的已知失败列表已清空。严格模式下只要有失败就返回非零。三组分别报告，避免以定向样本推算真实请求成功率。

## 真实 Agent、MCP 与隔离 ROM

```sh
pnpm --dir tools eval:smoke
pnpm --dir tools eval:all
```

在 macOS 上，`eval:smoke` 先编译 Swift 测试、MCP 和 Agent。计算任务用脚本模拟模型请求或直接执行本地对象计划，经 MCP 调用隔离宿主。场景包括[基础操作与复盘](agent.smoke.mjs)、[独立授权](clear.smoke.mjs)、[矩阵、金融、积分、丢包、跨轮对象与恢复、关机唤醒、打印和绘图](plan.smoke.mjs)、[追问与开机对照](clarify.smoke.mjs)、[序列审阅](review.smoke.mjs)和[导师跟练](tutor.smoke.mjs)。其中跟练直接测试独立模块，网页和完整评测仅开放 Calculator。

每题新建独立进程和临时套接字，结束即释放，不需启动日常应用。用于编译的首次 `swift test` 跳过服务测试属正常，随后每题才会显式启用。串行运行，避免与其他 SwiftPM 命令争用构建目录。端到端测试在临时目录生成并清理证据。若另有已预编译的 Swift 测试目录，直接运行联调脚本时可用 `MAC50G_EVAL_SCRATCH_PATH` 指定以隔离构建锁。

复合请求场景先让助手询问缺少的尺寸。确认首轮不打开设备，补充阶数后才允许新建一次，并分别检查计算结果和原矩阵。用独立消元核对秩，比较全部纸带元素、两层原始字节、栈底和输入锁。

另有两项跨轮提槽场景。用 `resolve_request` 补充积分上限或委托选取绘图范围，再按候选填写 `execute_plan`。
检查连接时序、下发按键、独立原文和设备读回。可用下方的 `跨轮提槽后` 名称过滤这两项测试。

两项按顺序打印的场景分别覆盖本轮新建的输入和跨轮引用的输入。第一项在句尾指定尺寸，先打印矩阵再打印秩，随后要求重印但省略目标，检查助手有无误发按键。第二项先打印续算结果，再打印原数。完成 `eval:prepare` 后，在仓库根目录执行以下命令即可单独复测。

```sh
node --test --test-name-pattern='随机矩阵和秩按指定顺序|跨轮保留原数' tools/evals/plan.smoke.mjs
```

关机对照使用 `rightShift` 和 `on` 让隔离计算器关机。确认状态稳定后才记录助手按键。补“10”和普通打印栈顶都只允许一次 ON，开机对照不允许 ON。完成 `eval:prepare` 后，在仓库根目录可单独运行这四项。

```sh
node --test --test-name-pattern='^(复合任务补充阶数|补参 10 时|跨轮提槽后|只打印栈顶一次|普通打印计划)' tools/evals/plan.smoke.mjs
```

三项跨轮场景会检查每一轮实际发出的键和最终栈层。第一项核对求秩后取回并打印的矩阵原始字节、全部 100 个元素和纸带份数。第二项先做普通按键计算，再原位续算并按编号取回此前的整数。第三项用上一轮的矩阵求行列式，同时保留原矩阵和栈底。

另有一项完整会话联调。从 `multi-08` 首轮开始逐轮核对栈、纸带和实际按键，再接“再打印一次”和“把刚才打印的数乘以 3，就地替换”。同一个会话贯穿四轮。普通打印的开关机对照仅预置设备栈，明确指定打印栈顶。完成 `eval:prepare` 后，可从仓库根目录单独运行以下两项，分别验证单一结果和不同的输入与结果。

```sh
node --test --test-name-pattern='^(跨轮操作引用|复合任务补充阶数)' tools/evals/plan.smoke.mjs
```

`eval:all` 顺序执行日常评测、全量 ROM 回放和上述联调。不会调用外部模型，也不包含耗时较长的逐键删除实验。

### Flash 预算与离线报告

[Flash 专用入口](flash.mjs)固定请求 DeepSeek 官方服务的 `deepseek-v4-flash`，强制启用思考。
该名称是兼容别名，服务端可能升级底层模型。按[官方价格表](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)
的高峰无缓存费率，每百万输入、输出 token 分别计 2 元、8 元。以 110 万输入和
[SDK 上限](../packages/mac50g-agent/src/providers/sdk.ts) 16,384 输出计算，每次预留 2.331072 元。
收到完整用量后按总输入与总输出调整费用上界，截断响应同样结算，推理和正文不重复计费。
超时、断流或用量缺失时保留预留。账本记录的是费用上界，实际扣款以服务商为准。

同一实验名跨批次共用账本。剩余金额不足一次预留时停止，尚未开始的题不再建场，后续配置不再运行。
通用入口没有这项金额限制。复核过去实验的参数、样本与成本可查[历史实验记录](BASELINES.md#费用与复现)。

[报告工具](report.mjs)可以离线展示已跑题次。可以读取待评审表、已判题的副本或禁用设备的
`planning.json`。仅完整且已独立评审的 ROM 套件可以显示总体成功率。报告只输出分类和计数等
白名单内容，原始对话、栈和 LCD 仍留在本地证据包内。

```sh
node tools/evals/report.mjs tools/evals/runs/run-示例/judged.json tools/evals/runs/run-示例/report.html
```

### 调用和耗时统计

[统一统计](metrics.mjs)将入口、答题模型和设备分别标记。完整入口为 `runAssistant`，
底层回放为 `runAgent`。模型来源为真实或脚本，设备分为隔离 ROM、模拟和禁用。
逐题证据在 `turns[].metrics` 中保存每轮统计。脚本回放在每题的 `metrics` 数组中按轮次或独立试次保存。
只有声明检查的样本不调用模型。旧记录缺少的统计保留未知。

| 指标 | 计数规则 |
| --- | --- |
| `requests`、`responses` | 所有阶段的请求与实际响应分别计数。收到终帧后发生截断或解析错误也计入响应，终帧前断流只计请求。评审表 `calls` 沿用请求数 |
| `truncated`、`recoveries`、`transportRetries` | 输出超长、工具异常或核验失败后发起的补救、同一请求内部的传输重试分别计数。一次请求最多标记一次补救 |
| `tools`、`mcpCalls` | 模型侧工具执行次数和助手实际发出的 MCP `callTool` 次数。后者包括锁和失败调用，不含建场、工具清单和评审者采样 |
| `acceptedKeys`、`keys` | 分别来自 MCP 接收回执和设备矩阵按下事件。丢回执不猜测，模拟回放没有实际矩阵事件 |
| `inputTokens`、`outputTokens` | 输入与输出总量。`cachedInputTokens` 是输入中命中缓存的部分 |
| `reasoningTokens`、`textTokens` | 推理和正文分别计数。SDK 仅在已知总输出和推理用量且数值一致时计算非推理输出，含工具调用。缺项保留未知，未输出正文与缺报分开显示 |
| `phases`、`elapsedMs` | 各阶段的响应、请求、截断、用量、耗时，以及本轮端到端时长。模型、工具、检索和 MCP 计时有嵌套，不能相加当总耗时 |

可运行以下两项核对脚本回放和隔离 ROM 的完整入口。

```sh
pnpm --dir tools eval:probes --strict
pnpm --dir tools eval:prepare
node --test --test-concurrency=1 tools/evals/agent.smoke.mjs
```

### 选用真实模型

只有下方的 `--live` 命令会发送题目和工具结果给模型服务，可能产生费用。使用 `openai`、`claude`、`deepseek` 时分别在本地环境配置 `OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、`DEEPSEEK_API_KEY`。不要把密钥写入命令、条件清单或评审表。示例从仓库根目录运行，先设置 `MODEL` 为要实测的模型名，替换条件代号。

```sh
pnpm --dir tools eval:agent --live mixed 1 "$(git rev-parse --short HEAD)" env01 openai "$MODEL" basic-02
```

只测模型理解和规划时，在 `--live` 后加 `--no-device`。这仍会调用付费模型，但跳过测试宿主准备、
客户端连接、建场和设备操作。代码中用 `agentOptions.deviceAccess = 'disabled'` 选择同一路径。
结果写入 `planning.json`，`deviceBlocked` 表示到达了设备边界。追问也可能在到达边界前结束。
此模式没有设备读回，不能用来评定 ROM 任务通过率。纯离线脚本验证见[禁用设备测试](no-device.test.mjs)。

参数依次为套件、每题次数、版本、固定条件、供应商、模型名、可选题号列表。省略题号会执行所选主集套件全部题次。明确给出题号时，保留未测项。
只接受[已确认支持思考和工具调用的模型](../packages/mac50g-agent/src/providers/models.ts)，全程启用思考。
真实评测关闭 LCD 图片，沿用应用的[原文库检索](../ai-assistant/README.md#助手的原文检索)。
有原文库时，命中原文和独立插图也会发送给所选模型，附图必须使用支持视觉的型号。
模拟评测不加载本机原文库。检索事件保留库格式、模型、来源编号、用量和降级原因，排除正文和图片数据。
记录模型快照、服务端点、手册库版本、起始条件和评审规则，确保配对实验可比。历史仅限同题可见内容，参考路径、判据和独立读回不送给模型。

- 评测在 `tools/evals/runs/run-*/` 中新建 `run.json`、`review.json` 和逐题证据。每题建场前验证 ROM 摘要，建场后核对实测按键、LCD、栈及空纸带。建场失败不发题。每题结束即保存。超时或轮数耗尽后继续下一题，宿主、模型调用或独立取证异常会中止批次，余项保持未测。
- 调试构建在 worker 实际写入矩阵后记录按下和松开。按下计数剔除建场，另存模型工具请求、MCP 接收情况、各轮前后稳定读回及答复。LCD 位图为 131×80、高位在先、逐行打包的 Base64。栈对象按第 1 层到栈底存十六进制半字节串。独立采样在计时外进行。
- 复制 `review.json` 后按[规程](GUIDE.md)独立复核，逐行把 `judge: pending` 改为判定代码，补填 `violations`，核实 `corrected`、`verified` 和过程证据。自动纠错标记仅捕获产品的答复重置，其余重试要人工补核。缺少必要证据按 `evidence` 判失败。用[计分命令](SCORING.md)汇总或比较。模型用量和费用未知时保留空值。
