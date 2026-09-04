#!/usr/bin/env node
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { DEFAULT_SOCKET_PATH } from "@mac50g/shared";
import { runAgent } from "./agent.js";
import { Mac50gMCPClient } from "./mcp-client.js";
import { ClaudeProvider } from "./providers/claude.js";
import { OpenAIProvider } from "./providers/openai.js";
import type { LLMProvider } from "./providers/provider.js";

// mac50g-agent：以 MCP 客户端身份拉起 mac50g-mcp，驱动真实 HP 50g ROM 计算，
// 并把 LLM 工具循环的按键序列、屏幕证据与读回值作为可验证结果输出。

interface CLIOptions {
  provider: "claude" | "openai";
  prompt: string;
  socketPath: string;
  serverEntry: string;
  settleMs: number;
  maxIterations: number;
}

function defaultServerEntry(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, "../../../mac50g-mcp/dist/src/index.js");
}

function parseArgs(argv: string[]): CLIOptions {
  let provider: "claude" | "openai" = "claude";
  let socketPath = process.env.MAC50G_CONTROL_SOCKET ?? DEFAULT_SOCKET_PATH;
  let serverEntry = process.env.MAC50G_MCP_ENTRY ?? defaultServerEntry();
  let settleMs = 400;
  let maxIterations = 12;
  const positional: string[] = [];

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const next = () => argv[++index];
    switch (arg) {
      case "--provider":
        provider = next() as "claude" | "openai";
        break;
      case "--socket":
        socketPath = next();
        break;
      case "--server":
        serverEntry = next();
        break;
      case "--settle-ms":
        settleMs = Number(next());
        break;
      case "--max-iterations":
        maxIterations = Number(next());
        break;
      case "--help":
        printHelp();
        process.exit(0);
        break;
      default:
        if (arg.startsWith("--")) {
          throw new Error(`未知参数 ${arg}`);
        }
        positional.push(arg);
    }
  }

  const prompt = positional.join(" ");
  if (!prompt) {
    throw new Error("缺少计算意图（prompt），用 --help 查看用法");
  }
  return { provider, prompt, socketPath, serverEntry, settleMs, maxIterations };
}

function printHelp(): void {
  process.stdout.write(
    [
      "用法：mac50g-agent [选项] <计算意图>",
      "",
      "选项：",
      "  --provider claude|openai   模型供应商（默认 claude）",
      "  --socket PATH              宿主控制 socket（默认 Application Support 下）",
      "  --server PATH              mac50g-mcp 入口脚本路径",
      "  --settle-ms N              press_keys 后的稳定等待毫秒（默认 400）",
      "  --max-iterations N         最大 LLM 迭代轮数（默认 12）",
      "",
      "环境变量：",
      "  ANTHROPIC_API_KEY / OPENAI_API_KEY   云模型密钥（必填其一）",
      "  CLAUDE_MODEL / OPENAI_MODEL          模型名（可选）",
      "",
    ].join("\n"),
  );
}

function createProvider(
  name: "claude" | "openai",
  env: NodeJS.ProcessEnv,
): LLMProvider {
  if (name === "claude") {
    const apiKey = env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new Error("缺少环境变量 ANTHROPIC_API_KEY");
    }
    return new ClaudeProvider(
      new Anthropic({ apiKey }),
      env.CLAUDE_MODEL ?? "claude-3-5-sonnet-latest",
    );
  }
  const apiKey = env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error("缺少环境变量 OPENAI_API_KEY");
  }
  return new OpenAIProvider(
    new OpenAI({ apiKey }),
    env.OPENAI_MODEL ?? "gpt-4o",
  );
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const provider = createProvider(opts.provider, process.env);
  const mcp = new Mac50gMCPClient({
    command: process.execPath,
    args: [opts.serverEntry],
    env: { MAC50G_CONTROL_SOCKET: opts.socketPath },
  });
  await mcp.connect();
  try {
    const result = await runAgent({
      provider,
      mcp,
      intent: opts.prompt,
      options: { settleMs: opts.settleMs, maxIterations: opts.maxIterations },
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } finally {
    await mcp.close();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`mac50g-agent 运行失败：${message}`);
  process.exit(1);
});
