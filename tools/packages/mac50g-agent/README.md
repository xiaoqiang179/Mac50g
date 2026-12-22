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

## 启动助手

Mac50g 内置助手会自动启动本地网页服务。单独使用浏览器调试时，在仓库根目录运行以下命令。

```bash
cd tools
pnpm build
node packages/mac50g-agent/dist/src/index.js --web
```

在浏览器中打开终端输出的 `MAC50G_AGENT_URL` 地址，默认是 `http://127.0.0.1:8080`。
当前仅开放 Calculator，同一对话可以补充参数、续算和复盘。实际操作需要 Mac50g 宿主提供控制服务。
独立手册问答（Manual）和导师跟练（Tutor）已暂停。识别为这两类请求时，助手会提示暂停并保留计算待办。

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

启动程序仅接受网页服务参数，使用 `--help` 查看选项。请在对话框中配置模型和提交请求。
LLM 工具循环默认最多 64 轮、墙钟 180 秒。需要放宽时用 `--max-iterations N` 和 `--timeout-ms N`（`0` 或
`unlimited` 表示不限）。

## 对话记录

网页服务为每轮助手请求创建一个 JSONL 文件，默认目录为
`~/Library/Application Support/com.sunyongqiang.Mac50g/ai-assistant/conversations/`，
可用环境变量 `MAC50G_AGENT_LOG_DIR` 覆盖。文件名按 UTC 时间排序，每条记录带 `at` 与
`type`，包括 `run_start`、意图理解和计算任务的 `model_request` / `model_response`
（含系统提示、工具定义、消息快照、思考与流式正文）、`model_error`、`tool_start` /
`tool_result`、`agent_setup`、`evidence` 和 `run_end`（最终结果或错误）。API Key
不会写入对话记录。查看最近一次记录：

```bash
ls -t ~/Library/Application\ Support/com.sunyongqiang.Mac50g/ai-assistant/conversations/ | head -1
```

## HP 50g 手册检索

计算任务仍可从 SQLite 检索菜单、按键和读回步骤，并用 `search_hp50g_manual`
针对当前菜单或命令补查。完整 PDF 库由
`MAC50G_PDF_KNOWLEDGE_DB` 指定，开发环境默认读取项目内的本地库。随应用提供的章节摘要
SQLite 补充针对模拟器的操作示例，本机 Ollama 可用时同时采用向量和关键词检索。
