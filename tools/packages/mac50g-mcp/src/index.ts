#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ControlSocketClient, DEFAULT_SOCKET_PATH } from "@mac50g/shared";
import { registerTools } from "./tools.js";

// Expose the Mac50g host's allowlisted JSON-RPC methods as MCP tools over stdio
// for clients such as Claude Desktop, Cursor, and mac50g-agent.

async function main(): Promise<void> {
  const socketPath = process.env.MAC50G_CONTROL_SOCKET ?? DEFAULT_SOCKET_PATH;
  const client = new ControlSocketClient({ socketPath });
  const server = new McpServer({ name: "mac50g", version: "0.1.0" });
  registerTools(server, client);

  const transport = new StdioServerTransport();
  // StdioServerTransport ignores parent EOF. Close explicitly to release this connection's locks.
  process.stdin.once("end", () => void server.close());
  await server.connect(transport);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`mac50g-mcp failed to start. ${message}`);
  process.exit(1);
});
