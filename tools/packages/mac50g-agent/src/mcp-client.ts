import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ControlSocketClient } from "@mac50g/shared";
import { abortable, throwIfAborted } from "./abort.js";
import type { MCPToolInfo } from "./providers/provider.js";

// The agent lists and invokes tools through mac50g-mcp over stdio.
export interface MCPToolHandle {
  // Private preflight stays outside the advertised MCP and model tools.
  preview?(sessionID: string, revision: number, segments: object[][], signal: AbortSignal): Promise<unknown>;
  listTools(signal?: AbortSignal): Promise<MCPToolInfo[]>;
  callTool(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown>;
  close(): Promise<void>;
}

export interface Mac50gMCPClientOptions {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export class Mac50gMCPClient implements MCPToolHandle {
  private client?: Client;
  private transport?: StdioClientTransport;

  constructor(private readonly options: Mac50gMCPClientOptions) {}

  async preview(sessionID: string, revision: number, segments: object[][], signal: AbortSignal) {
    throwIfAborted(signal);
    const socketPath = this.options.env?.MAC50G_CONTROL_SOCKET;
    if (!this.client || !socketPath) return;
    const controlTaskID = this.options.env?.MAC50G_CONTROL_TASK_ID;
    const request = new ControlSocketClient({ socketPath }).request("preview_input",
      { sessionID, revision, segments, controlTaskID });
    return abortable(request, signal);
  }

  async connect(signal?: AbortSignal): Promise<void> {
    this.transport = new StdioClientTransport({
      command: this.options.command,
      args: this.options.args,
      env: this.options.env,
    });
    this.client = new Client({ name: "mac50g-agent", version: "0.1.0" });
    await this.client.connect(this.transport, signal ? { signal } : undefined);
  }

  async listTools(signal?: AbortSignal): Promise<MCPToolInfo[]> {
    if (!this.client) {
      throw new Error("The MCP client is not connected");
    }
    throwIfAborted(signal);
    const result = await this.client.listTools(undefined, signal ? { signal } : undefined);
    return result.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema as Record<string, unknown> | undefined,
    }));
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    if (!this.client) {
      throw new Error("The MCP client is not connected");
    }
    throwIfAborted(signal);
    const result = await this.client.callTool(
      { name, arguments: args },
      undefined,
      signal ? { signal } : undefined,
    );
    const text = extractText(result);
    if (result.isError) {
      throw new Error(text || `MCP tool ${name} failed`);
    }
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  async close(): Promise<void> {
    await this.client?.close();
    this.client = undefined;
    this.transport = undefined;
  }
}

function extractText(result: unknown): string {
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .filter(
      (block): block is { text?: string } =>
        typeof block === "object" &&
        block !== null &&
        (block as { type?: unknown }).type === "text",
    )
    .map((block) => block.text ?? "")
    .join("");
}
