# mac50g-mcp

把 Mac50g 宿主暴露在 0600 Unix domain socket 上的 9 个 JSON-RPC 2.0 白名单工具，
以 MCP server 形式经 stdio 暴露给任意 MCP 客户端。

工具：`get_capabilities` / `get_status` / `press_keys` / `hold_key` / `read_display` /
`read_display_text` / `read_stack` / `read_printer` / `cancel`。

## 构建与测试

```bash
cd tools
pnpm install
pnpm build          # 先构建 @mac50g/shared，再构建本包
pnpm test
```

## 运行

```bash
node tools/packages/mac50g-mcp/dist/src/index.js
```

socket 路径默认取自 `~/Library/Application Support/com.sunyongqiang.Mac50g/control.sock`，
可用环境变量 `MAC50G_CONTROL_SOCKET` 覆盖。

## 在 Claude Desktop 注册

在 `claude_desktop_config.json` 的 `mcpServers` 中加入：

```json
{
  "mcpServers": {
    "mac50g": {
      "command": "node",
      "args": ["/绝对路径/tools/packages/mac50g-mcp/dist/src/index.js"],
      "env": { "MAC50G_CONTROL_SOCKET": "/绝对路径/control.sock" }
    }
  }
}
```

需先运行 Mac50g app（宿主监听 socket），否则工具调用会返回连接错误。
