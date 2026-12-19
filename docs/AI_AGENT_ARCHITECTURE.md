# Mac50g Agent 架构导读

这份导读对应 `1813d4f`。先讲一条计算请求，再讲一次被拒绝的操作，就能说明模型、执行器和
模拟器各自负责什么。后续设计见[升级计划](AI_AGENT_ROADMAP.md)。

## 用半分钟介绍项目

Mac50g 在 macOS 上用 AppKit 提供界面，用 Swift 管理设备会话，用 C 内核运行 HP 50g ROM。
我把 AI 助手做成独立的 TypeScript 进程。用户可以问操作方法，也可以让助手实际按键。
模型提出动作，本地程序校验后依次执行。模拟器把屏幕和栈读回，助手据此回答。
为了检查模型有没有做错题，我把模型建议、实际按键和计算结果分开记录，并用隔离的 ROM 宿主回放。

## 一条请求如何穿过系统

```text
网页 / CLI
    │ 用户请求
    ▼
runAssistant ─────── 手册问题 ──→ SQLite 检索 ──→ 模型解释并引用来源
    │ 计算器操作
    ▼
CalculatorSession 获取输入锁
    │
    ▼
runAgentLoop ←───────── 工具结果 / 下一轮 ──────────┐
    │                                               │
    ├─ requestModel ↔ Vercel AI SDK ↔ 所选模型      │
    │                                               │
    ├─ 工具建议 → Zod 校验 → 串行执行器 → 按键授权  │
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
    └─ 最终答复 → 再读屏幕和栈 → 核对答复 → 展示证据或请求修正

任务结束、失败或停止 → 释放本会话按键与输入锁
```

图中省略了读回时经过的同一套 MCP 和宿主接口。计算器路径也会先检索手册。
**模型没有计算器连接。** SDK 收到工具定义，返回工具名和参数。只有本地执行器能将模型建议变成按键。
显式的串行循环让前一步改变的菜单、光标和栈可以影响下一步操作。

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
因此评测还要检查执行过程。当前产品的 `verified` 主要核对答复与读回的一致性，仍可能误判。

### 拒绝路径：模型换一种工具请求清栈

用户说“不要清空栈，计算 2+3”。[离线故障 06](../tools/evals/probes/faults.mjs)
分别尝试准备工具清栈、原始组合键、技能被拒绝后改发原始按键。三次都应零发键、保留原栈。
在隔离宿主的另一项测试中，脚本连续尝试准备工具、RPN 命令、右 Shift 加退格和 F6。
实际矩阵没有边沿，栈保持不变。即使答复复述旧值也不会显示验证成功。

- **参数和权限分开判断。** Zod 能确认键名及参数类型。F6 可能对应主栈 CLEAR，也可能对应表单 OK，
  需要从当前 LCD 核对。未加修饰键的 F6 需单独发送，避免同一批前面的按键改变菜单。
- **确认必须绑定现场。** 当前还没有独立批准入口，已识别的清栈请求都会被拒绝，清栈需用户手动操作。
  按键匹配只覆盖已测试的路径。变量写入、任意程序副作用和过期批准仍需进一步处理。
- **授权范围有限。** 这些检查位于内置 Agent。其他 MCP 客户端直接连接桥接进程时，
  只经过 MCP 与宿主自身的校验，不会运行 Agent 的任务策略。

## 读代码时从哪几个函数开始

| 想讲清的问题 | 从这里读 | 设计取舍 |
| --- | --- | --- |
| 什么时候接管计算器 | [runAssistant](../tools/packages/mac50g-agent/src/assistant.ts) 和 [CalculatorSession](../tools/packages/mac50g-agent/src/calculator-session.ts) | 只有分类明确为 calculator 才连接并加锁。手册路径不占用计算器 |
| 如何接入多家模型 | [createProvider](../tools/packages/mac50g-agent/src/providers/factory.ts)、[streamCompletion](../tools/packages/mac50g-agent/src/providers/sdk.ts)、[消息转换](../tools/packages/mac50g-agent/src/providers/messages.ts) | AI SDK 6 处理流式协议，保留 DeepSeek 推理回传和 Claude 签名。用可注入的 LLMProvider 做离线回放 |
| 手册从哪里来 | [searchManual](../tools/packages/mac50g-agent/src/assistant.ts) 和 [检索脚本](../tools/ai-assistant/knowledge-base/build-pdf.py) | SQLite 存储资料。可用且匹配的向量模型补充关键词排序，缺少向量时仍可搜索 |
| 一轮对话如何继续 | [runAgentLoop](../tools/packages/mac50g-agent/src/agent.ts) 和 [requestModel、observeTool](../tools/packages/mac50g-agent/src/run-steps.ts) | 主循环选择下一步，共用函数将同一工具编号写入日志和界面事件 |
| 谁能发键 | [createToolExecutor](../tools/packages/mac50g-agent/src/tool-executor.ts) 和 [guardInput](../tools/packages/mac50g-agent/src/authorization.ts) | 每个任务单独注册允许的工具，Zod 生成声明并检查实际参数。高级录入展开后的按键也要受检 |
| 怎样跨进程 | [MCP 客户端](../tools/packages/mac50g-agent/src/mcp-client.ts)、[桥接工具](../tools/packages/mac50g-mcp/src/tools.ts)、[Swift 控制服务](../Sources/Mac50g/CalculatorControlService.swift) | 子进程通过标准输入输出通信，桥接层通过本机 Unix 套接字访问宿主 |
| 谁运行 ROM | [EmulatorSession](../Sources/Mac50g/EmulatorSession.swift) 和 [Emu48LegacyCore.h](../Sources/Emu48LegacyCore/include/Emu48LegacyCore.h) | worker 处理排队输入，通过稳定 C 接口运行模拟内核。AppKit 与 Agent 均不直接操作 CPU 寄存器 |
| 结果为什么可信、何时不够 | [按键后等待](../tools/packages/mac50g-agent/src/key-readback.ts)、[最终读回](../tools/packages/mac50g-agent/src/verify.ts)、[一致性检查](../tools/packages/mac50g-agent/src/verification.ts) | 按键后可等键盘队列和 CPU 空闲，最终读回仍使用固定等待。两者尚待统一 |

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
- [离线评测](../tools/evals/probes/README.md)是 34 个定向样本。清栈改动使故障组从 3/14 提高至 5/14，
  总计 17/34 达到预期。另有 17 个已知失败，涉及答复核对、输入归属、重复写入和恢复等。
- 100 道固定路径和 281 个检查点用于复核设备。5 项隔离联调使用固定模型响应。
  真实模型的成功率、延迟和成本仍需[同条件配对评测](../tools/evals/SCORING.md)。

动态提槽、L1–L3 分层规划、完整的按任务验证与中断恢复属于[后续工作](AI_AGENT_ROADMAP.md)。
