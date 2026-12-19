#!/usr/bin/env node
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_SOCKET_PATH } from "@mac50g/shared";
import { createInterface } from "node:readline/promises";
import { runAssistant } from "./assistant.js";
import {
  DEFAULT_MAX_ITERATIONS,
  DEFAULT_TIMEOUT_MS,
  parseMaxIterations,
  parseTimeoutMs,
} from "./limits.js";
import {
  flushConversationLog,
  openConversationLogOrWarn,
  type ConversationLog,
} from "./conversation-log.js";
import { Mac50gMCPClient } from "./mcp-client.js";
import { createProvider, type ProviderName } from "./providers/factory.js";
import type { LLMProvider } from "./providers/provider.js";
import { startWebServer } from "./web.js";

// mac50g-agent：以 MCP 客户端身份拉起 mac50g-mcp，驱动真实 HP 50g ROM 计算。
// 支持命令行单次运行（默认）与 --web 本地网页对话框两种模式。

interface CLIOptions {
  provider: ProviderName;
  prompt: string;
  socketPath: string;
  serverEntry: string;
  settleMs: number;
  maxIterations: number;
  timeoutMs: number;
  thinking: boolean;
  vision: boolean;
  model?: string;
  baseURL?: string;
  web: boolean;
  port: number;
}

const PROVIDER_ENV: Record<ProviderName, { apiKey: string; model: string; baseURL: string }> = {
  claude: { apiKey: "ANTHROPIC_API_KEY", model: "CLAUDE_MODEL", baseURL: "ANTHROPIC_BASE_URL" },
  openai: { apiKey: "OPENAI_API_KEY", model: "OPENAI_MODEL", baseURL: "OPENAI_BASE_URL" },
  deepseek: { apiKey: "DEEPSEEK_API_KEY", model: "DEEPSEEK_MODEL", baseURL: "DEEPSEEK_BASE_URL" },
};

function defaultServerEntry(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, "../../../mac50g-mcp/dist/src/index.js");
}

function defaultWebDist(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, "../../../../ai-assistant/web/dist");
}

function parseArgs(argv: string[]): CLIOptions {
  let provider: ProviderName = "claude";
  let socketPath = process.env.MAC50G_CONTROL_SOCKET ?? DEFAULT_SOCKET_PATH;
  let serverEntry = process.env.MAC50G_MCP_ENTRY ?? defaultServerEntry();
  let settleMs = 400;
  let maxIterations = DEFAULT_MAX_ITERATIONS;
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  let thinking = false;
  let vision = false;
  let model: string | undefined;
  let baseURL: string | undefined;
  let web = false;
  let port = 8080;
  const positional: string[] = [];

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const next = () => argv[++index];
    switch (arg) {
      case "--provider":
        provider = next() as ProviderName;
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
        maxIterations = parseMaxIterations(next());
        break;
      case "--timeout-ms":
        timeoutMs = parseTimeoutMs(next());
        break;
      case "--thinking":
        thinking = true;
        break;
      case "--vision":
        vision = true;
        break;
      case "--model":
        model = next();
        break;
      case "--base-url":
        baseURL = next();
        break;
      case "--web":
        web = true;
        break;
      case "--port":
        port = Number(next());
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
  if (!web && !prompt) {
    throw new Error("缺少计算意图（prompt），用 --help 查看用法");
  }
  return {
    provider,
    prompt,
    socketPath,
    serverEntry,
    settleMs,
    maxIterations,
    timeoutMs,
    thinking,
    vision,
    model,
    baseURL,
    web,
    port,
  };
}

function printHelp(): void {
  process.stdout.write(
    [
      "用法：mac50g-agent [选项] <使用问题或计算意图>",
      "      mac50g-agent --web [--port 8080]   # 打开本地网页对话框",
      "",
      "选项：",
      "  --provider claude|openai|deepseek  供应商（默认 claude）",
      "  --model NAME                        模型名（覆盖环境变量）",
      "  --base-url URL                      API 端点（覆盖环境变量）",
      "  --socket PATH                       宿主控制 socket（默认 Application Support 下）",
      "  --server PATH                       mac50g-mcp 入口脚本路径",
      "  --settle-ms N                       press_keys 后的稳定等待毫秒（默认 400）",
      "  --max-iterations N                  最大 LLM 迭代轮数（默认 64；0 或 unlimited 表示不限）",
      "  --timeout-ms N                      整次任务墙钟超时毫秒（默认 180000；0 或 unlimited 表示不限）",
      "  --thinking                          开启思考/推理模式",
      "  --vision                            把屏幕截图喂给模型（多模态/视觉模型）",
      "  --web                               启动网页对话框",
      "  --port N                            网页服务端口（默认 8080）",
      "",
      "环境变量：",
      "  DEEPSEEK_API_KEY / OPENAI_API_KEY / ANTHROPIC_API_KEY   云模型密钥",
      "  DEEPSEEK_MODEL / OPENAI_MODEL / CLAUDE_MODEL            模型名（可选）",
      "  DEEPSEEK_BASE_URL / OPENAI_BASE_URL / ANTHROPIC_BASE_URL 端点（可选）",
      "  MAC50G_AGENT_LOG_DIR                 对话记录目录（默认 Application Support 下）",
      "",
    ].join("\n"),
  );
}

function buildCLIProvider(opts: CLIOptions, env: NodeJS.ProcessEnv): LLMProvider {
  const config = PROVIDER_ENV[opts.provider];
  const apiKey = env[config.apiKey];
  if (!apiKey) {
    throw new Error(`缺少环境变量 ${config.apiKey}`);
  }
  return createProvider(opts.provider, {
    apiKey,
    model: opts.model ?? env[config.model],
    baseURL: opts.baseURL ?? env[config.baseURL],
  });
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.web) {
    const server = await startWebServer({
      port: opts.port,
      socketPath: opts.socketPath,
      serverEntry: opts.serverEntry,
      webDist: process.env.MAC50G_WEB_DIST ?? defaultWebDist(),
      settleMs: opts.settleMs,
      maxIterations: opts.maxIterations,
      timeoutMs: opts.timeoutMs,
    });
    process.stdout.write(`MAC50G_AGENT_URL=${server.url}\n`);
    let shuttingDown = false;
    const shutdown = async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      try { await server.close(); }
      finally { process.exit(0); }
    };
    process.once("SIGTERM", () => void shutdown());
    process.once("SIGINT", () => void shutdown());
    // AppKit 宿主把专用管道接到 stdin；父进程异常退出时 EOF 也会回收 sidecar。
    if (process.env.MAC50G_PARENT_PIPE === "1") {
      process.stdin.resume();
      process.stdin.once("end", () => void shutdown());
    }
    return;
  }

  const provider = buildCLIProvider(opts, process.env);
  const abort = new AbortController();
  const onStop = () => abort.abort();
  process.once("SIGINT", onStop);
  process.once("SIGTERM", onStop);
  const mcp = new Mac50gMCPClient({
    command: process.execPath,
    args: [opts.serverEntry],
    env: { MAC50G_CONTROL_SOCKET: opts.socketPath },
  });
  let log: ConversationLog | undefined;
  try {
    const configuredBaseURL = opts.baseURL ?? process.env[PROVIDER_ENV[opts.provider].baseURL];
    log = await openConversationLogOrWarn({
      provider: provider.name,
      ...(provider.model ? { model: provider.model } : {}),
      ...(configuredBaseURL ? { baseURL: configuredBaseURL } : {}),
      intent: opts.prompt,
      options: {
        settleMs: opts.settleMs,
        maxIterations: Number.isFinite(opts.maxIterations) ? opts.maxIterations : "unlimited",
        timeoutMs: Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : "unlimited",
        thinking: opts.thinking,
        vision: opts.vision,
      },
    });
    const result = await runAssistant({
      confirmClear: async ({ depth, preview }, signal) => {
        if (!process.stdin.isTTY) return false;
        const terminal = createInterface({ input: process.stdin, output: process.stderr });
        try {
          const prompt = `将清空 ${depth} 层，栈顶起为 ${JSON.stringify(preview)}。输入 CLEAR 确认，其他输入取消。
`;
          return await terminal.question(prompt, { signal }) === "CLEAR";
        } finally {
          terminal.close();
        }
      },
      provider,
      openCalculator: async (signal) => {
        await mcp.connect(signal);
        return mcp;
      },
      intent: opts.prompt,
      log,
      signal: abort.signal,
      options: {
        settleMs: opts.settleMs,
        maxIterations: opts.maxIterations,
        timeoutMs: opts.timeoutMs,
        thinking: opts.thinking,
        vision: opts.vision,
      },
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } finally {
    process.off("SIGINT", onStop);
    process.off("SIGTERM", onStop);
    await flushConversationLog(log);
    await mcp.close();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`mac50g-agent 运行失败：${message}`);
  process.exit(1);
});
