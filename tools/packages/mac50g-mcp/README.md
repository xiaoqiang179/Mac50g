# mac50g-mcp

MCP 客户端经 stdio 连接桥接进程，桥接进程通过权限为 0600 的本机 Unix 套接字访问宿主的
JSON-RPC 2.0 白名单。先用 `get_capabilities` 查询当前机型、键名和工具，参数见[工具定义](src/tools.ts)。

- 查询与读回包括 `get_capabilities`、`get_status`、`read_display`、`read_display_text`、`read_stack`、`read_printer`。
- 键盘操作包括 `press_keys`、`hold_key` 和 `cancel`。
- `lock_input` 与 `unlock_input` 用于管理输入锁。内置助手由会话持有令牌，模型不能自行加锁或解锁。
  外部客户端直连时只经过桥接层和宿主校验，需自行管理操作授权。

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
