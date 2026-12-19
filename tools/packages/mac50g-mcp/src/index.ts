#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ControlSocketClient, DEFAULT_SOCKET_PATH } from "@mac50g/shared";
import { registerTools } from "./tools.js";

// mac50g-mcp：把 Mac50g 宿主的 JSON-RPC 白名单工具暴露为 MCP 工具，
// 经 stdio 供任意 MCP 客户端（Claude Desktop / Cursor / mac50g-agent）调用。

async function main(): Promise<void> {
  const socketPath = process.env.MAC50G_CONTROL_SOCKET ?? DEFAULT_SOCKET_PATH;
  const client = new ControlSocketClient({ socketPath });
  const server = new McpServer({ name: "mac50g", version: "0.1.0" });
  registerTools(server, client);

  const transport = new StdioServerTransport();
  // StdioServerTransport 不处理父进程的 EOF。主动关闭以触发本连接的锁回收。
  process.stdin.once("end", () => void server.close());
  await server.connect(transport);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`mac50g-mcp 启动失败：${message}`);
  process.exit(1);
});
