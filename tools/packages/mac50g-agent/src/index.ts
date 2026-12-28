#!/usr/bin/env node
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Socket } from "node:net";
import { z } from "zod";
import { privateSandbox } from "./sandbox/client.js";
import { DEFAULT_SOCKET_PATH } from "@mac50g/shared";
import {
  DEFAULT_MAX_ITERATIONS,
  DEFAULT_TIMEOUT_MS,
  parseMaxIterations,
  parseTimeoutMs,
} from "./limits.js";
import { createHandbookLookup } from "./handbook.js";
import { startWebServer, type WebServerOptions } from "./web.js";

function parseArgs(argv: string[]): WebServerOptions {
  const here = dirname(fileURLToPath(import.meta.url));
  const options: WebServerOptions = {
    port: 8080,
    sandboxLookup: signal => createHandbookLookup({ signal }),
    socketPath: process.env.MAC50G_CONTROL_SOCKET ?? DEFAULT_SOCKET_PATH,
    serverEntry: process.env.MAC50G_MCP_ENTRY ?? join(here, "../../../mac50g-mcp/dist/src/index.js"),
    webDist: process.env.MAC50G_WEB_DIST ?? join(here, "../../../../ai-assistant/web/dist"),
    maxIterations: DEFAULT_MAX_ITERATIONS,
  };

  // Require explicit startup so a legacy script passing a question cannot
  // accidentally launch a persistent service.
  let web = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const next = () => {
      const value = argv[++index];
      if (!value || value.startsWith("--")) throw new Error(`${arg} requires an argument.`);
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
        if (arg.startsWith("--")) throw new Error(`Unknown option ${arg}. Run with --help for usage.`);
        throw new Error("Start the server with --web, then enter your request in the assistant.");
    }
  }

  if (!web) throw new Error("Use --web to start the assistant server or --help for usage.");
  // Reject obsolete launcher settings explicitly. Never silently switch an explicitly chosen executor.
  if ((process.env.MAC50G_AGENT_EXECUTOR ?? "sequence") !== "sequence") {
    throw new Error("MAC50G_AGENT_EXECUTOR supports only sequence. Remove the old executor setting.");
  }
  return options;
}

function printHelp(): void {
  process.stdout.write(
    [
      "mac50g-agent --web [options]",
      "",
      "  --port N             Local HTTP port (default 8080, 0 selects a free port)",
      "  --socket PATH        Path to the host control socket",
      "  --server PATH        Path to the mac50g-mcp entry script",
      `  --max-iterations N   Maximum model iterations (default ${DEFAULT_MAX_ITERATIONS})`,
      `  --timeout-ms N       Task timeout in milliseconds (default ${DEFAULT_TIMEOUT_MS})`,
      "  --help               Show this help and exit",
      "",
      "Use 0 or unlimited to request the host safety ceiling. Task budgets can be renewed.",
      "Configure the model and enter your request in the assistant.",
      "The host approves task scope and reviews additional effects separately.",
      "Set MAC50G_WEB_DIST for web assets and MAC50G_AGENT_LOG_DIR for conversation logs.",
      "",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const parent = process.env.MAC50G_PARENT_PIPE === "1";
  // Only the native launcher supplies a document owner. Do not inherit either
  // value in MCP or handbook children, or report their contents on errors.
  const { MAC50G_WINDOW_TOKEN: windowToken, MAC50G_DOCUMENT_ID: documentID } = process.env;
  delete process.env.MAC50G_WINDOW_TOKEN;
  delete process.env.MAC50G_DOCUMENT_ID;
  if (windowToken !== undefined || documentID !== undefined) {
    if (!parent || !windowToken || !z.uuidv4().safeParse(windowToken).success ||
        (documentID !== undefined && !z.uuid().safeParse(documentID).success)) {
      throw Error("Invalid native assistant launch configuration.");
    }
    options.windowToken = windowToken;
    options.documentID = documentID?.toLowerCase();
  }
  // AppKit owns both ends at launch. Never open a second reader on the duplex descriptor.
  const channel = parent && process.env.MAC50G_SANDBOX_MCP === "1"
    ? new Socket({ fd: 0, readable: true, writable: true }) : undefined;
  if (channel) options.sandbox = privateSandbox(channel);
  if (process.env.MAC50G_TASK_CONTROL === '1') {
    if (!options.sandbox) throw Error('Native task control requires the inherited channel.');
    options.controlChannel = options.sandbox;
  }
  const server = await startWebServer(options);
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
  // Only AppKit supplies a dedicated pipe. Terminal EOF must leave a standalone web server running.
  if (channel) {
    channel.once("error", () => void shutdown());
    channel.once("close", () => void shutdown());
    channel.resume();
  } else if (parent) {
    process.stdin.resume();
    process.stdin.once("end", () => void shutdown());
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`mac50g-agent failed. ${message}`);
  process.exit(1);
});
