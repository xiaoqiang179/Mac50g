# mac50g-agent

以 MCP 客户端身份拉起 `mac50g-mcp`，驱动真实 HP 50g ROM 计算，并把 LLM 工具循环的
按键序列、屏幕证据与读回值作为可验证结果输出。支持 DeepSeek、OpenAI 与 Claude。

## 构建与测试

```bash
cd tools
pnpm install
pnpm build      # 同时构建 shared / mac50g-mcp / mac50g-agent / mac50g-web 前端
pnpm test
```

[AI Assistant](../../ai-assistant/README.md) 是基于 [ai-elements-vue](https://www.ai-elements-vue.com) 的 Vue 3 +
Vite + Tailwind 对话前端，`pnpm build` 会把它构建到
`ai-assistant/web/dist/`，供 agent 的网页服务静态托管。

## 运行（网页对话框，推荐）

```bash
cd tools
pnpm build
node packages/mac50g-agent/dist/src/index.js --web
```

然后浏览器打开 `http://127.0.0.1:8080`，进入对话界面：

- 输入计算意图（例如「计算 12 × 34」）即可对话；
- 在「设置」里选择供应商并填写 API Key（可覆盖 Base URL）；
- 聊天输入框内可直接下拉选择模型（从 provider 的 `/models` 接口拉取），并有「思考」
  开关；供应商/模型/密钥/端点/开关都会持久化，刷新后保持；
- 运行过程实时展示模型的「思考过程」（推理模型的 reasoning/thinking 流式流入），
  并以「工具卡片」逐步展示按键注入、屏幕读取与栈层读取；最终给出由计算器读回、
  带 `verified` 标记的答案。面向 LLM 的工具面已排除 `read_display` 截图工具
  （文本模型无法理解图片，只保留 `read_display_text` 确定性读屏）。

前端构建产物路径可用 `MAC50G_WEB_DIST` 覆盖（默认相对解析到
`ai-assistant/web/dist`）。

## 运行（命令行）

```bash
export DEEPSEEK_API_KEY=sk-...    # 或 OPENAI_API_KEY / ANTHROPIC_API_KEY
node tools/packages/mac50g-agent/dist/src/index.js "计算 12 × 34" --provider deepseek
```

需先运行 Mac50g app（宿主监听 socket）。输出 JSON 含 `answer`（模型答复）、`keys`
（实际按键序列）、`displayText`（字形读回）、`stack`（栈层解码）与 `verified` 标志。

参数与密钥配置见 `--help`。API 密钥只从环境变量或网页输入读取，不入库。
LLM 工具循环默认最多 64 轮、墙钟 180 秒；需要放宽时用 `--max-iterations N` 和 `--timeout-ms N`（`0` 或
`unlimited` 表示不限）。

## 对话记录

每次助手运行（网页和 CLI）都会把一条完整对话追加到单独的 JSONL 文件，默认目录为
`~/Library/Application Support/com.sunyongqiang.Mac50g/ai-assistant/conversations/`，
可用环境变量 `MAC50G_AGENT_LOG_DIR` 覆盖。文件名按 UTC 时间排序，每条记录带 `at` 与
`type`，包括 `run_start`、路由与手册/计算器分支的 `model_request` / `model_response`
（含系统提示、工具定义、消息快照、思考与流式正文）、`model_error`、`tool_start` /
`tool_result`、`agent_setup`、`evidence` 和 `run_end`（最终结果或错误）。API Key
不会写入对话记录。查看最近一次记录：

```bash
ls -t ~/Library/Application\ Support/com.sunyongqiang.Mac50g/ai-assistant/conversations/ | head -1
```

## HP 50g 手册检索

使用说明走独立的 SQLite 查阅路径，答复附来源。实际操作计算器前会先检索菜单、按键和读回
步骤，并可用 `search_hp50g_manual` 针对当前菜单或命令补查。完整 PDF 库由
`MAC50G_PDF_KNOWLEDGE_DB` 指定，开发环境默认读取项目内的本地库。随应用提供的章节摘要
SQLite 补充针对模拟器的操作示例，本机 Ollama 可用时同时采用向量和关键词检索。
