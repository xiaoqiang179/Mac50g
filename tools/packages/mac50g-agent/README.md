# mac50g-agent

以 MCP 客户端身份拉起 `mac50g-mcp`，驱动真实 HP 50g ROM 计算，并把 LLM 工具循环的
按键序列、屏幕证据与读回值作为可验证结果输出。支持 DeepSeek、OpenAI 与 Claude。

## 构建与测试

```bash
cd tools
pnpm install
pnpm build
pnpm test
```

## 运行（网页对话框，推荐）

```bash
export DEEPSEEK_API_KEY=sk-...    # 用 DeepSeek 时
node tools/packages/mac50g-agent/dist/src/index.js --web
```

然后浏览器打开 `http://127.0.0.1:8080`，输入意图、选择供应商、填 API Key 即可运行。
供应商/模型/端点都可在页面上覆盖。

## 运行（命令行）

```bash
export DEEPSEEK_API_KEY=sk-...    # 或 OPENAI_API_KEY / ANTHROPIC_API_KEY
node tools/packages/mac50g-agent/dist/src/index.js "计算 12 × 34" --provider deepseek
```

需先运行 Mac50g app（宿主监听 socket）。输出 JSON 含 `answer`（模型答复）、`keys`
（实际按键序列）、`displayText`（字形读回）、`stack`（栈层解码）与 `verified` 标志。

参数与密钥配置见 `--help`。API 密钥只从环境变量或网页输入读取，不入库。
