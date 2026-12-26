import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { ControlClientError, ControlSocketClient } from "../src/index.js";

interface MockContext {
  socketPath: string;
  close: () => void;
}

async function startMockServer(
  handler: (request: Record<string, unknown>) => unknown,
): Promise<MockContext> {
  const dir = mkdtempSync(join(tmpdir(), "mac50g-shared-"));
  const socketPath = join(dir, "control.sock");
  const server: Server = createServer((socket: Socket) => {
    let buffer = "";
    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf-8");
      const newline = buffer.indexOf("\n");
      if (newline < 0) return;
      const line = buffer.slice(0, newline);
      let response: unknown;
      try {
        response = handler(JSON.parse(line) as Record<string, unknown>);
      } catch (error) {
        response = {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32603, message: String(error) },
        };
      }
      socket.end(`${JSON.stringify(response)}\n`);
    });
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  return {
    socketPath,
    close: () => {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("request parses the result", async () => {
  const mock = await startMockServer((request) => {
    assert.equal(request.method, "get_status");
    return { jsonrpc: "2.0", id: request.id, result: { romLoaded: true } };
  });
  try {
    const client = new ControlSocketClient({ socketPath: mock.socketPath });
    const result = await client.request("get_status");
    assert.deepEqual(result, { romLoaded: true });
  } finally {
    mock.close();
  }
});

test("request rejects JSON-RPC errors", async () => {
  const mock = await startMockServer((request) => ({
    jsonrpc: "2.0",
    id: request.id,
    error: { code: -32601, message: "unknown method" },
  }));
  try {
    const client = new ControlSocketClient({ socketPath: mock.socketPath });
    await assert.rejects(
      client.request("nope"),
      (error: unknown) =>
        error instanceof ControlClientError && error.code === -32601,
    );
  } finally {
    mock.close();
  }
});

test("request rejects a missing socket", async () => {
  const client = new ControlSocketClient({
    socketPath: "/nonexistent/mac50g-control.sock",
    timeoutMs: 1_000,
  });
  await assert.rejects(
    client.request("get_status"),
    (error: unknown) => error instanceof ControlClientError,
  );
});
