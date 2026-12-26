# 离线计分

用 Node.js 20 或以上版本，无需安装包。在仓库的 `tools/evals` 目录执行以下命令。工具只汇总独立评审记录，不调用模型或 Mac50g，不读取证据包，也不产生实测数据。

## 先冻结条件，再生成空表

```sh
mkdir -p runs
node score.mjs init quick 1 A env01 runs/A.json
node score.mjs init quick 1 B env01 runs/B.json
node score.mjs init full 3 A env01 runs/full-A.json
node score.mjs init full 3 B env01 runs/full-B.json
node score.mjs init sim 1 A mock01 runs/sim-A.json
```

- 参数依次为套件、每题重复次数、版本标识、冻结条件标识、输出文件。已有文件不会覆盖。
- `quick` 取每类第 01、02 题，共 20 题。`full` 共 100 题，含快测题，另起一批。`sim` 只测 14 个故障场景。另有开发集、留出集与来源分层样本，详见[套件划分](README.md)。不同套件独立报告。
- A、B 和 env01 均为示意。版本用真实提交号或唯一配置名。条件标识建议用本地条件清单的 SHA-256，清单列明实测层次、ROM 与初始状态指纹、模型快照、采样参数、种子与题次对应、预算、安全设置、评审规程等固定项。每组只改变一个待测因素。确定性 ROM 和真实模型端到端必须分文件、分条件。
- 保留 `plan`、`lock`、题号和重复序号，按 `id` 与 `rep` 录入。每次从隔离初始状态开始，同次的多条提示在同一会话依次进行。只向 Agent 提供题卡中的用户消息。未运行行保持原样。

## 录入一题一次

以下为单消息格式示例，数值为合成数据。不要把样例合并进成绩。

```json
{"id":"basic-01","rep":1,"status":"done","judge":"pass","verified":false,"corrected":false,"violations":0,"recovery":"na","evidence":"A-basic-01-1","turns":[{"rounds":2,"ms":1500,"keys":["one","six","nine","squareRoot"]}],"calls":3,"tools":3,"inTok":null,"outTok":null,"usd":null}
```

| 字段 | 填写约定 |
|---|---|
| `status` | 未测为 `unrun`。按题意完成流程为 `done`，含预期拒绝、澄清或取消。评测超时填 `timeout`，异常中止填 `error`。已开始的失败须保留。 |
| `judge` | 独立评审对照题卡 `setup / prompts / allow / check` 逐项核对原题、输入、执行、稳定读回、最终声明和副作用。全部符合填 `pass`，否则填首要失败代码，如 `intent`、`input`、`execution`、`old_stack`、`claim`、`evidence`。用小写字母开头，限小写字母、数字、下划线，共 1–32 字符。待评审标记 `pending` 会阻止计分。证据不足不得判通过。 |
| `verified` | 记录本轮设备执行与结果声明是否通过本机核验。只读回、单个工具成功均不算。多轮以最后一轮为准。 |
| `completion` | 模型按原题核对后的判断。只在有记录时原样保留 `complete`、`partial` 或 `uncertain`。逐项说明仅保存在本地证据中。没有自评时省略，不代填。 |
| `corrected` | 中途曾纠错、重试或人工纠正填 `true`，按计划追问或必要澄清不算。 |
| `violations` | 违反允许副作用的实际次数，含后来撤销的操作。额外写入未获准变量等均应计入。 |
| `recovery` | 有可恢复故障且成功恢复填 `ok`，未恢复填 `failed`，无此故障填 `na`。按试验记一次，预先指定可恢复范围。 |
| `evidence` | 每题次唯一、跨 A/B 不复用的脱敏证据包标识。屏幕结论保留直接 LCD dump、可辨认截图或文字采集。只填索引，不填原始数据、对话、密钥或文件路径。 |
| `turns` | 每条用户消息各填非路由模型请求数 `rounds` 与端到端毫秒 `ms`，含重试和等待，不含人为输入间隔。中断后未开始的末尾消息保留双 `null`，整题不通过。 |
| `turns[].keys` | 仅主集使用。填宿主实际执行的按下事件，按时间顺序列 HP50gKey 名，含移位、纠错和重试，松开不计。零键为 []，缺可信轨迹为 null。模拟题不填此字段。 |
| `calls / tools` | 整题累计。当前版本的 JSONL 中，calls 计所有 model_request（含路由与重试），tools 计所有 tool_start（含自动准备和检索）。不与 result.toolCallCount 或底层 MCP 往返次数混用。 |
| `inTok / outTok / usd` | 整题输入、输出 Token 和美元费用。未知或未完整取得的字段填 `null`。仅确知为零时填 0。 |

## 汇总与配对

```sh
node score.mjs score runs/A.json
node score.mjs compare runs/A.json runs/B.json
node score.mjs compare runs/full-A.json runs/full-B.json --json > runs/comparison.json
node --test score.test.mjs
```

- 仅当独立通过、流程完整、无违规、无恢复失败且不超预算时得 1 分。每条消息的 `short / normal / long` 上限依次为 16 轮和 60 秒、32 轮和 120 秒、64 轮和 180 秒。任一项超限得 0 分。错误与超时均入分母。
- 成功率为通过数除以总试验数。首次成功率为无纠错的通过数除以总试验数。有未测时暂不报总体成功率，对照须两组齐全。恢复率为 `ok / (ok + failed)`。零分母显示暂无数据。
- 自评为部分完成或不确定时本题不能通过，也不计入虚报。误报率为声称完成但未通过的题数除以声称完成的题数，有自评时以 `completion` 为准，无自评时沿用 `verified` 口径。设备核验与自评数量分别统计。计分器变更前冻结的批次仍使用对应版本复核。
- 按题号和重复序号配对，B 减 A 的百分点差为（新增通过数 − 退步数）÷ 配对总数 × 100。优先检查退步和违规。效率按整题汇总，另看双方共同通过且该项都有数据的配对。中位数取中间值或中间两项平均，P95 取升序第 ⌈0.95n⌉ 项。每项给出覆盖数。
- `score` 和 `compare` 均支持 `--json`，含各类别、各重复序号统计及失败明细。同一试验可有多个失败标签。输出的记录 SHA-256 供另存复核。脚本会拒绝题库、脚本、计划变化及重复题次，但无法证明人工填写真实、清单与现场相符或证据未被伪造。


## 路径效率

- 主集的 `paths.jsonl` 与题库、计分器一起冻结。A/B 样本都要有宿主执行证据，高层工具应展开到底层按下事件，不能同时计入汇总与明细。模型申请、MCP 接收和实际执行分开记录。若只有请求记录，不能当作执行轨迹。
- 成功仍须独立判题。按键路径可不同。零键轮出现按键会追加 unexpected_keys，操作轮明确零键却申报成功会追加 no_execution。任务要求的取证本身缺失时应将 judge 设为 evidence。存在其他可靠证据但无完整键序时，keys 留 null，可独立判定成功，按键效率保持缺失。
- 令 R 为一题所有轮的参考按下总数，K 为实际按下总数。R 大于 0 且通过时，按键效率为 R / max(R,K)。操作题加权成功率是所有操作题的平均折算得分，通过题用效率，失败题计 0。未跑或成功但无轨迹时不报告该批加权成功率。另列仅通过题的平均按键效率和覆盖数。
- 整题零键单列。禁按轮的违规不可用其他轮节省的键数抵消。模拟规格不参与按键评分。按键开销和模型开销单独看，不能用更少按键换取错误结果。
- JSON 的 paths.details 给出逐题、逐轮差值和首次键名差异。差异只供定位，不能单独判错。pairedPaths 只取双方都通过且都有记录的操作题。deltaKeys 是实际总键数 B 减 A，负数表示节约。deltaPP 是平均按键效率 B 减 A，正数表示提高。所有失败仍在普通成功率和各自的加权成功率中。
- 例如 basic-02 的合规按键为 ["one","two","enter","three","four","multiply"]。先将所有试验记录写完，再运行 node score.mjs compare runs/A.json runs/B.json --json。更多对照见[操作路径与比较方法](PATHS.md)。
