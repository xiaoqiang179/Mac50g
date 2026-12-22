# Mac50g AI/MCP 控制计划（MCP 桥接 + AI Agent）

> **历史方案。** 首版工具清单、单次命令行和模型调用流程已被替代。参阅[现行架构](../AI_AGENT_ARCHITECTURE.md)和[MCP 接入说明](../../tools/packages/mac50g-mcp/README.md)。

首版设计日期：2026-09-05

本文保留阶段 5 附带 POC 的首版设计。文中的工具数量、实现状态和实施顺序均以当时为准。
TypeScript MCP 桥接（`mac50g-mcp`）与 AI agent（`mac50g-agent`）均已有实现。
2026-12-22 已移除首版的单次 CLI 问答。当前[启动方式](../../tools/packages/mac50g-agent/README.md)
为 `mac50g-agent --web`，模型适配、工具校验与运行流程见[架构导读](AI_AGENT_ARCHITECTURE_LEGACY.md)。
后续工作见[Agent 升级与简历提升计划](AI_AGENT_ROADMAP.md)，
不纳入阶段 0–8 兼容验收门槛。

## 1. 目标与范围

把 AI/MCP POC 从「宿主侧已完成」推进到「端到端可演示」：新增两个 TypeScript 外部
进程，让任意 MCP 客户端或本仓库自带 agent 都能驱动真实 HP 50g ROM 计算，并读回可
验证结果。

硬约束：

- 复用宿主侧已就绪的 9 个 JSON-RPC 白名单工具，**不改协议、不开放新权限**。
- 「由真实 HP 50g ROM 执行计算、结果可验证、不由模型代算后假装操作计算器」。
- 代码进入本仓库 `tools/` 子项目；相对宿主 app 仍是独立外部进程，不参与 SwiftPM
  构建，不进入应用签名/公证范围。
- API 密钥不打包进应用、不入库：由 agent 进程从环境变量读取。

## 2. 现状基线（已具备，无需重做）

| 层 | 现状 |
| --- | --- |
| 宿主控制接口 | `Sources/Mac50g/CalculatorControlService.swift`：0600 Unix domain socket、换行分隔 JSON-RPC 2.0 |
| 白名单工具 | `get_capabilities` / `get_status` / `press_keys` / `hold_key` / `read_display` / `read_display_text` / `read_stack` / `read_printer` / `cancel` |
| 读屏 | `read_display_text` 已走确定性字形匹配（Type 27 MiniFont + 主显示 FONT8），`method=glyph`，`averageConfidence=1` |
| 键名 | `HP50gKey.rawValue` 51 键（见 `Sources/Mac50gHost/HP50gKey.swift`） |
| 本地客户端 | `script/mac50g-control`（Python 3，仅标准库） |

`get_capabilities` 返回的 `keys` 数组即 51 个权威键名：`soft1`…`soft6`、`apps`、
`mode`、`toolbox`、`variables`、`store`、`next`、`history`、`evaluate`、`quote`、
`symbolic`、`backspace`、`power`、`squareRoot`、`sine`、`cosine`、`tangent`、
`exponent`、`negate`、`variable`、`reciprocal`、`alpha`、`leftShift`、`rightShift`、
`zero`…`nine`、`decimal`、`enter`、`add`、`subtract`、`multiply`、`divide`、
`space`、`right`、`down`、`left`、`up`、`on`。

## 3. 总体架构

```text
用户自然语言意图
        ↓
mac50g-agent（TypeScript 独立进程：LLM 工具循环 + 验证回环）
        ↓ 作为 MCP 客户端（stdio 子进程）调用
mac50g-mcp（TypeScript MCP server，stdio transport）
        ↓ 本机 JSON-RPC 2.0（0600 Unix domain socket）
CalculatorControlService（Mac50g 宿主，9 个白名单工具）
        ↓
EmulatorSession → worker → HP 50g ROM
```

`mac50g-agent` **不直接连 Unix socket**，而是以 MCP 客户端身份拉起 `mac50g-mcp`，
消费与 Claude Desktop / Cursor 完全相同的 MCP 工具面。一次端到端同时验证「MCP 桥接」
和「agent 回路」两层。

## 4. 目录结构（`tools/`，pnpm workspace）

```text
tools/
  package.json               # workspace root：build/test/lint 脚本
  pnpm-workspace.yaml
  tsconfig.base.json
  packages/
    shared/                  # @mac50g/shared：Unix socket JSON-RPC 客户端 + 类型 + 51 键名常量
      src/socket-client.ts
      src/types.ts
    mac50g-mcp/              # MCP server（stdio）
      src/index.ts           # McpServer + StdioServerTransport
      src/tools.ts           # 8 工具 name/description/inputSchema + handler
      src/jsonrpc.ts         # 用 @mac50g/shared 连 Unix socket
      test/tools.test.ts
    mac50g-agent/            # agent 进程
      src/index.ts           # CLI：prompt + provider 选择 + 运行回环
      src/agent.ts           # LLM 工具循环（MCP 客户端）
      src/providers/{claude,openai}.ts
      src/verify.ts          # 读回 + 稳定等待 + 差异重试
      test/agent.test.ts
```

- `.gitignore` 追加 `tools/**/node_modules`、`tools/**/dist`。
- 依赖：`@modelcontextprotocol/sdk`（server + client）、`@anthropic-ai/sdk`、
  `openai`。Unix socket 使用 Node 内置 `net.createConnection({ path })`，不引入额外
  传输依赖。

## 5. MCP 桥接（`mac50g-mcp`）

**传输**：stdio（本地 MCP server 标准方式）。Claude Desktop 注册示例：

```json
{
  "mcpServers": {
    "mac50g": {
      "command": "node",
      "args": ["/…/tools/packages/mac50g-mcp/dist/index.js"],
      "env": { "MAC50G_CONTROL_SOCKET": "…/control.sock" }
    }
  }
}
```

**工具映射（1:1，不改语义）**：

| MCP 工具 | JSON-RPC | 参数 schema 要点 | 返回要点 |
| --- | --- | --- | --- |
| `get_capabilities` | 同名 | `{}` | model/lcdWidth/lcdHeight/**keys 51 项**/tools |
| `get_status` | 同名 | `{}` | romLoaded/shutdown/programCounter/cycles/stackDepth |
| `press_keys` | 同名 | `keys: string[]`(必填)，`intervalMs`(0–5000,默认80)，`holdMs`(0–2000,默认60) | accepted/rejected |
| `hold_key` | 同名 | `key: string`(必填)，`down: bool`(必填) | accepted/key/down/held/heldKeys |
| `read_display` | 同名 | `{}` | available/width/height/pixelsBase64/textBitmap/pngBase64 |
| `read_display_text` | 同名 | `{}` | available/text/method/averageConfidence |
| `read_stack` | 同名 | `level: int(≥1)`(必填) | available/depth/level/nibbleCount/nibblesBase64，解码后另含 `objectType`/`text`（见 §7） |
| `read_printer` | 同名 | `{}` | available/bytes/lineCount/graphicsLineCount/text（HP 82240B 当前纸带的文本行） |
| `cancel` | 同名 | `{}` | ok |

> `press_keys` 的 `holdMs` 为**计算器时间**毫秒（倍速无关，1× 下等于墙钟毫秒）；
> 宿主按当前运行倍速折算墙钟按住时长，避免高倍速把短按放大成长按触发过量重复键
> （菜单/方向键滚动过快）。`intervalMs` 保持墙钟毫秒，只决定注入节奏，不随倍速折算；
> 相邻按键（包括连续相同键）均按该值等待，避免 ROM 在零间隔连续 tap 中漏键。
>
> `hold_key` 为**按住/释放**语义（不自动释放）：`down=true` 按下并保持（幂等），
> `down=false` 释放；每键独立来源，可同时按住多个键组成和弦（如按住 `leftShift` 再按
> `soft1`）。所有按住的键由 `cancel` 一键释放，宿主退出/失焦沿用既有路径兜底释放。

关键设计：

- `press_keys` 的 description 明确写「先调 `get_capabilities` 取 `keys` 权威键名；
  键名区分大小写（如 `multiply`、`squareRoot`、`rightShift`）」。
- `hold_key` 的 description 给出组合键三段式示例（`hold_key{leftShift,true}` →
  `press_keys{[soft1]}` → `hold_key{leftShift,false}`），并强调完成后释放、出错用
  `cancel`。
- 桥接只做协议翻译与 schema 校验，不缓存、不重试宿主调用。

## 6. AI Agent（`mac50g-agent`）

首版用 TypeScript CLI 接收单次请求和供应商选项。此入口已移除。

**Provider 抽象**：`LLMProvider` 接口统一「消息 + 工具定义 → 工具调用 / 最终答复」两态；
`ClaudeProvider`（messages + tool_use）与 `OpenAIProvider`（chat + function calling）各自
实现。密钥走环境变量 `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`，不入库。

**LLM 工具循环**（经 MCP 客户端连 `mac50g-mcp`）：

1. 启动即调 `get_capabilities`，把 51 键名注入系统提示（不靠模型背键名）。
2. 系统提示强调：HP 50g 是 RPN；每次 `press_keys` 后必须 `read_display_text` 读屏；
   **只报告计算器读回值，不得自己心算后假装**；给 few-shot RPN 示例（如 `12 × 34` →
   `one two enter three four multiply`）。
3. 循环：发送意图 + 工具结果 → 模型产出工具调用 → 执行 → 回填 → 直到模型给最终答案；
   带最大轮数与单次超时。

**验证回环（核心）**：

- `press_keys` 后**稳定等待**（宿主暂无「LCD 已更新」信号，agent 侧固定 sleep ≈300–500ms
  后读屏，必要时两次 `get_status` 观察 `cycles` 不再推进）。
- 从 `read_display_text` 的栈区提取 level 1 数值，并（在宿主提供解码后）用 `read_stack`
  的 `text` 字段做确定性核对；与模型最终答复比对，不一致则在有界次数内把差异回喂重试。
- 最终报告固定含：意图、实际按键序列、屏幕文字证据、读回结果、`verified_by_calculator`
  标志；未被计算器确认的结果不标 verified。
- 可选增强：一个仅覆盖四则/常见函数的确定性 RPN 求值器作为**校验基准**（只做交叉核对，
  最终答案仍以计算器读回为准，不违反「不由模型代算」）。

**安全**：复用宿主侧白名单 / 输入锁定 / `cancel`；agent 侧加最大轮数、超时、退出时
`cancel` 释放按键；不上传 ROM / 快照 / SD 内容；破坏性动作（当前 8 工具不含）留待后续
增强工具再议。

## 7. 宿主侧补充（v1 必做）

### 7.1 `read_stack` 数值/文本解码（v1 必做）

- 现状 `read_stack` 只返回原始对象 nibbles（`nibblesBase64`），无法直接核对数值。
- 新增只读解码：解析栈层对象的 prolog 与数据，覆盖 Integer、Real、Complex、String，
  输出 `objectType` 与人类可读 `text`；List/Program 等未覆盖类型返回明确的「未识别」
  标记而非失败。复用阶段 5B 已迁移的 `RPL_ObjectSize`/`RPL_Pick` 边界，只读、不修改
  机器状态。
- 结果以新增字段回填 `read_stack` 响应（`objectType` + `text`，可空），当前工具数 9
  且向后兼容；`script/mac50g-control` 同步展示解码结果。
- 配单元测试与真实 ROM 栈解码验收。

### 7.2 LCD 更新/idle 信号（可选，后续）

- 为 agent 提供「帧自某时间戳后已更新」查询，替换固定 sleep，让验证更确定。不属于 v1
  验收门槛。

## 8. 实施切片与提交计划（规约式提交，每片独立提交）

| # | 提交主题（示例） | 内容 |
| --- | --- | --- |
| 1 | `docs(plan): 新增 AI/MCP 控制计划并修订项目计划` | 本文档 + 修订 PROJECT_PLAN「不在本仓库」表述 + 开发日志 |
| 2 | `build(tools): 新增 pnpm workspace 与 shared Unix socket 客户端` | tools/ 脚手架 + `.gitignore` |
| 3 | `feat(mcp): 新增 mac50g-mcp stdio 服务器与 8 工具映射` | MCP server + schema + 单测（mock socket） |
| 4 | `feat(control): read_stack 数值/文本解码` | 宿主侧 C ABI + 工具字段 + 单测 + 客户端展示 |
| 5 | `feat(agent): 新增 mac50g-agent CLI 与 provider 抽象` | Claude/OpenAI 两 provider |
| 6 | `feat(agent): LLM 工具循环与 MCP 客户端` | agent 拉起 mac50g-mcp |
| 7 | `feat(agent): 读回验证回环与安全护栏` | settle + 差异重试 + 超时/cancel |
| 8 | `test(mcp): MCP 工具对运行中宿主做真实 socket 冒烟` | 需 app 运行 |

## 9. 验收标准（POC 级）

1. `mac50g-mcp` 能在 stdio 下被 Claude Desktop / Cursor 识别到 9 个工具；schema 合法。
2. 外部进程经 socket 驱动一次**代表性四则/函数计算**，读到真实 LCD dump 与读回结果。
3. `mac50g-agent` 对同一意图给出「按键序列 + 屏幕证据 + verified 读回值」，且读回值与
   真实 ROM 输出一致；`read_stack` 解码值可确定性核对。
4. 失败、取消、超时、非法键名不破坏运行中机器（沿用宿主侧测试结论）。

## 10. 文档与规约同步

- 本计划落地为 `docs/AI_MCP_AGENT_PLAN.md`；`docs/PROJECT_PLAN.md` 阶段 5 POC 段落把
  「TypeScript MCP 桥接与云模型转发…不在本仓库实现」改为「进入 `tools/` 子项目实现，
  仍属外部进程」，并把 `read_stack` 数值/文本解码移入 POC 范围。
- 每次源码、测试、资源或文档修改同步 `docs/DEVELOPMENT_LOG.md`；源码修改后运行
  `codegraph sync .`。
- `tools/` 属 TS 外部进程，不参与 SwiftPM 构建，但纳入 Git 管理；提交前检查
  `git status --short`、`git diff --check` 与 `git diff --cached --name-status`。
