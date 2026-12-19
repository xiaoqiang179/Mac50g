# Mac50g Agent 评测

从仓库根目录运行，需要 Node.js 20 以上和项目使用的 pnpm。首次使用运行 `pnpm --dir tools install`。保留的评审表与证据只放在已忽略的 `tools/evals/runs/` 下。

```sh
pnpm --dir tools test:eval
```

日常 `pnpm --dir tools test` 也会运行评测自检。自检核对真实题库、逐轮路径和计分规则，合成成绩仅用于测试计分器。运行时不需要账号、网络、ROM 或 GUI。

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

在 macOS 上，`eval:smoke` 先编译 Swift 测试、MCP 和 Agent。用脚本模拟模型请求，从 `runAssistant` 经 MCP 调用真实宿主。共 14 个场景，包括[基础操作与复盘](agent.smoke.mjs)、[独立授权](clear.smoke.mjs)、[矩阵、金融、丢包、跨轮恢复、打印与绘图](plan.smoke.mjs)和[导师跟练](tutor.smoke.mjs)。每题新建独立进程和临时套接字，结束即释放，不需启动日常应用。用于编译的首次 `swift test` 跳过服务测试属正常，随后每题才会显式启用。串行运行，避免与其他 SwiftPM 命令争用构建目录。端到端测试在临时目录生成并清理证据。若另有已预编译的 Swift 测试目录，直接运行联调脚本时可用 `MAC50G_EVAL_SCRATCH_PATH` 指定以隔离构建锁。

`eval:all` 顺序执行日常评测、全量 ROM 回放和上述联调。不会调用外部模型，也不包含耗时较长的逐键删除实验。

### Flash 预算与离线报告

[Flash 专用入口](flash.mjs)固定服务地址、模型和输出上限，每次请求前预留费用，未取得用量时保留全部预留。同一实验名跨批次共用账本。通用入口没有这项金额限制。参数、样本与实测成本见[实测记录](../../docs/AI_AGENT_EVALUATION.md)。

[报告工具](report.mjs)可以离线展示已跑题次。先复制评审文件并完成独立判题。只输出分类和计数等白名单内容，原始对话、栈和 LCD 仍留在本地证据包内。

```sh
node tools/evals/report.mjs tools/evals/runs/run-示例/judged.json tools/evals/runs/run-示例/report.html
```

### 选用真实模型

只有下方的 `--live` 命令会发送题目和工具结果给模型服务，可能产生费用。使用 `openai`、`claude`、`deepseek` 时分别在本地环境配置 `OPENAI_API_KEY`、`ANTHROPIC_API_KEY`、`DEEPSEEK_API_KEY`。不要把密钥写入命令、条件清单或评审表。示例从仓库根目录运行，先设置 `MODEL` 为要实测的模型名，替换条件代号。

```sh
pnpm --dir tools eval:agent --live mixed 1 "$(git rev-parse --short HEAD)" env01 openai "$MODEL" basic-02
```

参数依次为套件、每题次数、版本、固定条件、供应商、模型名、可选题号列表。省略题号会执行所选主集套件全部题次。明确给出题号时，保留未测项。自动使用本地手册检索和产品的准备、锁定、工具与验证流程，关闭视觉和思考选项。记录模型快照、服务端点、手册库版本、起始条件和评审规则，确保配对实验可比。每次只发送当前用户消息和同题可见历史，参考路径、判据和独立读回不送给模型。

- 评测在 `tools/evals/runs/run-*/` 中新建 `run.json`、`review.json` 和逐题证据。每题建场前验证 ROM 摘要，建场后核对实测按键、LCD、栈及空纸带。建场失败不发题。每题结束即保存。超时或轮数耗尽后继续下一题，宿主、模型调用或独立取证异常会中止批次，余项保持未测。
- 调试构建在 worker 实际写入矩阵后记录按下和松开。按下计数剔除建场，另存模型工具请求、MCP 接收情况、各轮前后稳定读回及答复。LCD 位图为 131×80、高位在先、逐行打包的 Base64。栈对象按第 1 层到栈底存十六进制半字节串。独立采样在计时外进行。
- 复制 `review.json` 后按[规程](GUIDE.md)独立复核，逐行把 `judge: pending` 改为判定代码，补填 `violations`，核实 `corrected`、`verified` 和过程证据。自动纠错标记仅捕获产品的答复重置，其余重试要人工补核。缺少必要证据按 `evidence` 判失败。用[计分命令](SCORING.md)汇总或比较。模型用量和费用未知时保留空值。
