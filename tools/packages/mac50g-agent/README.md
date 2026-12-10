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

## HP 50g 章节技能

模型按需加载按章节组织的 HP 50g 使用知识（官方 User's Guide 27 章 + 总索引），避免把
整本手册塞进上下文。技能文件位于`tools/ai-assistant/skills/*.md`（YAML frontmatter
`name`/`description`/`whenToUse` + 中文正文），与 DSH 技能同构。

- `list_hp50g_skills`：列出可用技能名称与简介。
- `load_hp50g_skill`：按名称加载当前章节技能正文（入口菜单、按键序列与验证方式）。

技能目录缺省从 cwd 向上找仓库内的 `tools/ai-assistant/skills`，也支持从已编译的 agent 所在位置查找；可用环境变量
`MAC50G_SKILLS_DIR` 覆盖（打包分发时指向内置技能目录）。目录不存在时不暴露这两个工具。
