# mac50g-mcp

An MCP client connects to the bridge over stdio. The bridge calls a fixed set of JSON-RPC 2.0
methods on the Mac50g host through a local Unix socket with permissions `0600`. Open an HP 50g
session in Mac50g first. The HP 48GX does not expose this control service.

Call `get_capabilities` first to discover the model, case-sensitive key names, and available tools.
See the [tool definitions](src/tools.ts) for parameters.

| Purpose | Tools |
| --- | --- |
| Discover the session | `get_capabilities`, `get_status` |
| Read the calculator | `read_display`, `read_display_text`, `read_stack`, `read_stack_snapshot`, `read_printer` |
| Control input | `press_keys`, `hold_key`, `cancel` |
| Manage the input lock | `lock_input`, `unlock_input` |

Use `read_stack` for one level or `read_stack_snapshot` for the stack, LCD, and paper roll
sampled together. Check availability for each part of the snapshot.

The built-in assistant keeps the lock token in the session. The model cannot acquire or
release the lock itself. External clients that connect directly to the bridge must handle
authorization themselves. Only the bridge and host checks apply. After acquiring a lock,
release it with `unlock_input` and the same token when the task ends.

## Build and test

Start in the repository root.

```bash
cd tools
pnpm install
pnpm build          # Build @mac50g/shared before this package
pnpm test
```

## Run

From the repository root, start the bridge with Node.js.

```bash
node tools/packages/mac50g-mcp/dist/src/index.js
```

The default socket path is `~/Library/Application Support/com.sunyongqiang.Mac50g/control.sock`.
Set `MAC50G_CONTROL_SOCKET` to connect to a different socket.

## Register with Claude Desktop

Add the `mac50g` entry under `mcpServers` in `claude_desktop_config.json`. Replace the
absolute paths with your own. Omit `env` to use the default socket.

```json
{
  "mcpServers": {
    "mac50g": {
      "command": "node",
      "args": ["/absolute/path/to/Mac50g/tools/packages/mac50g-mcp/dist/src/index.js"],
      "env": { "MAC50G_CONTROL_SOCKET": "/absolute/path/to/control.sock" }
    }
  }
}
```

Tool calls return a connection error if Mac50g is not listening on that socket.
