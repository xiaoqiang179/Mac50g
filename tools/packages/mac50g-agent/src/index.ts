#!/usr/bin/env node
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_SOCKET_PATH } from "@mac50g/shared";
import {
  DEFAULT_MAX_ITERATIONS,
  DEFAULT_TIMEOUT_MS,
  parseMaxIterations,
  parseTimeoutMs,
} from "./limits.js";
import { loadHandbook } from "./handbook.js";
import { startWebServer, type WebServerOptions } from "./web.js";

function parseArgs(argv: string[]): WebServerOptions {
  const here = dirname(fileURLToPath(import.meta.url));
  const options: WebServerOptions = {
    port: 8080,
    lookupHandbook: loadHandbook,
    socketPath: process.env.MAC50G_CONTROL_SOCKET ?? DEFAULT_SOCKET_PATH,
    serverEntry: process.env.MAC50G_MCP_ENTRY ?? join(here, "../../../mac50g-mcp/dist/src/index.js"),
    webDist: process.env.MAC50G_WEB_DIST ?? join(here, "../../../../ai-assistant/web/dist"),
    settleMs: 400,
    maxIterations: DEFAULT_MAX_ITERATIONS,
    timeoutMs: DEFAULT_TIMEOUT_MS,
  };

  // 只接受显式的服务启动请求，避免旧脚本传入的问题被忽略后意外启动常驻服务。
  let web = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const next = () => {
      const value = argv[++index];
      if (!value || value.startsWith("--")) throw new Error(`${arg} 需要参数`);
      return value;
    };
    switch (arg) {
      case "--web":
        web = true;
        break;
      case "--port":
        options.port = Number(next());
        break;
      case "--socket":
        options.socketPath = next();
        break;
      case "--server":
        options.serverEntry = next();
        break;
      case "--settle-ms":
        options.settleMs = Number(next());
        break;
      case "--max-iterations":
        options.maxIterations = parseMaxIterations(next());
        break;
      case "--timeout-ms":
        options.timeoutMs = parseTimeoutMs(next());
        break;
      case "--help":
        printHelp();
        process.exit(0);
      default:
        if (arg.startsWith("--")) throw new Error(`未知参数 ${arg}，用 --help 查看用法`);
        throw new Error("请用 --web 启动服务，在助手对话框中输入请求");
    }
  }

  if (!web) throw new Error("请用 --web 启动助手网页服务，或用 --help 查看用法");
  // 回退只由启动进程指定，不能从网页请求或旧会话中恢复。
  const executor = process.env.MAC50G_AGENT_EXECUTOR ?? "sequence";
  if (executor === "legacy") options.sequenceRollout = () => false;
  else if (executor !== "sequence") throw new Error("MAC50G_AGENT_EXECUTOR 仅支持 sequence 或 legacy");
  return options;
}

function printHelp(): void {
  process.stdout.write(
    [
      "mac50g-agent --web [选项]",
      "",
      "  --port N             本地网页端口（默认 8080，0 表示自动选择）",
      "  --socket PATH        宿主控制套接字路径",
      "  --server PATH        mac50g-mcp 入口脚本路径",
      "  --settle-ms N        按键后稳定等待的毫秒数（默认 400）",
      `  --max-iterations N   最大模型迭代轮数（默认 ${DEFAULT_MAX_ITERATIONS}）`,
      `  --timeout-ms N       整次任务超时毫秒数（默认 ${DEFAULT_TIMEOUT_MS}）`,
      "  --help               显示帮助并退出",
      "",
      "轮数与超时设为 0 或 unlimited 时不设上限。",
      "在助手对话框中配置模型并输入请求。",
      "默认使用序列审阅。启动前设置 MAC50G_AGENT_EXECUTOR=legacy 可回退到旧执行器。",
      "可用 MAC50G_WEB_DIST 指定网页目录，MAC50G_AGENT_LOG_DIR 指定对话记录目录。",
      "",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const server = await startWebServer(parseArgs(process.argv.slice(2)));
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
  // 只有 AppKit 会提供专用管道，终端的标准输入关闭不应停止独立启动的网页服务。
  if (process.env.MAC50G_PARENT_PIPE === "1") {
    process.stdin.resume();
    process.stdin.once("end", () => void shutdown());
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`mac50g-agent 运行失败：${message}`);
  process.exit(1);
});
