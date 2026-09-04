# mac50g-agent

以 MCP 客户端身份拉起 `mac50g-mcp`，驱动真实 HP 50g ROM 计算，并把 LLM 工具循环的
按键序列、屏幕证据与读回值作为可验证结果输出。支持 Claude 与 OpenAI 两个 provider。

## 构建与测试

```bash
cd tools
pnpm install
pnpm build
pnpm test
```

## 运行

```bash
export ANTHROPIC_API_KEY=...        # 或 OPENAI_API_KEY
node tools/packages/mac50g-agent/dist/src/index.js "计算 12 × 34" --provider claude
```

需先运行 Mac50g app（宿主监听 socket）。输出 JSON 含 `answer`（模型答复）、`keys`
（实际按键序列）、`displayText`（字形读回）、`stack`（栈层解码）与 `verified` 标志。

参数与密钥配置见 `--help`。API 密钥只从环境变量读取，不入库。
