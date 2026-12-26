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
  // Keep the server's write side open after the client finishes its request so a silent host can time out.
  const sockets = new Set<Socket>();
  const server: Server = createServer({ allowHalfOpen: true }, (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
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
      if (response === undefined) return;
      socket.end(typeof response === "string" ? response : `${JSON.stringify(response)}\n`);
    });
  });
  await new Promise<void>((resolve) => server.listen(socketPath, resolve));
  return {
    socketPath,
    close: () => {
      for (const socket of sockets) socket.destroy();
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

test("request preserves the host's JSON-RPC error code and original message", async () => {
  const mock = await startMockServer((request) => ({
    jsonrpc: "2.0",
    id: request.id,
    error: { code: -32601, message: request.method === "nope" ? "unknown method" : "未知方法" },
  }));
  try {
    const client = new ControlSocketClient({ socketPath: mock.socketPath });
    for (const [method, message] of [["nope", "unknown method"], ["other", "未知方法"]]) {
      await assert.rejects(client.request(method), { name: "ControlClientError", code: -32601, message });
    }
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
    (error: unknown) => error instanceof ControlClientError &&
      error.message.startsWith("Could not connect to /nonexistent/mac50g-control.sock ("),
  );
});

test("request distinguishes an empty reply, invalid JSON and a timeout", async () => {
  for (const [reply, message] of [
    ["  \n", "Received an empty response"],
    ["{\n", "Response is not valid JSON"],
    [undefined, "Timed out after 100 ms waiting for a response"],
  ] as const) {
    const mock = await startMockServer(() => reply);
    try {
      const client = new ControlSocketClient({ socketPath: mock.socketPath });
      await assert.rejects(client.request("get_status", {}, reply === undefined ? 100 : 1000), {
        name: "ControlClientError", message,
      });
    } finally {
      mock.close();
    }
  }
});
