import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startWebServer } from "../src/web.js";
import type { MCPToolHandle } from "../src/mcp-client.js";
import type { LLMProvider, LLMResponse } from "../src/providers/provider.js";

test("web server selects an available port and exposes readiness", async () => {
  const webDist = await mkdtemp(join(tmpdir(), "mac50g-web-"));
  await writeFile(join(webDist, "index.html"), "<!doctype html><title>Mac50g</title>");
  const server = await startWebServer({
    port: 0,
    socketPath: "/tmp/unused.sock",
    serverEntry: "/tmp/unused-mcp.js",
    webDist,
    settleMs: 0,
    maxIterations: 1,
  });
  try {
    assert.ok(server.port > 0);
    const health = await fetch(`${server.url}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true });
    const missing = await fetch(`${server.url}/api/models`, {
      method: "POST", body: JSON.stringify({ language: "en" }),
    });
    assert.deepEqual(await missing.json(), { code: "missingFields", error: "Missing provider or API key." });
    const page = await fetch(server.url);
    assert.match(await page.text(), /Mac50g/);
  } finally {
    await server.close();
    await rm(webDist, { recursive: true, force: true });
  }
});

test("第二个 /api/run 在任务进行中返回 409", async () => {
  const webDist = await mkdtemp(join(tmpdir(), "mac50g-web-"));
  await writeFile(join(webDist, "index.html"), "<!doctype html><title>Mac50g</title>");
  let release: (() => void) | undefined;
  let routed = false;
  const server = await startWebServer({
    port: 0,
    socketPath: "/tmp/unused.sock",
    serverEntry: "/tmp/unused-mcp.js",
    webDist,
    settleMs: 0,
    maxIterations: 1,
    createProvider: () => ({
      name: "fake",
      listModels: async () => [],
      complete: () => new Promise<LLMResponse>((resolve) => {
        if (!routed) {
          routed = true;
          release = () => resolve({ kind: "final", text: "manual" });
          return;
        }
        resolve({ kind: "final", text: "说明" });
      }),
    }),
    createMCPClient: () => ({
      connect: async () => {},
      listTools: async () => [],
      callTool: async () => ({}),
      close: async () => {},
    }),
  });
  try {
    const first = fetch(`${server.url}/api/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ intent: "如何更换电池", provider: "openai", apiKey: "k" }),
    });
    const started = Date.now();
    while (!release && Date.now() - started < 2000) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const second = await fetch(`${server.url}/api/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ intent: "再问一次", provider: "openai", apiKey: "k" }),
    });
    assert.equal(second.status, 409);
    release?.();
    const firstResponse = await first;
    assert.equal(firstResponse.status, 200);
    await firstResponse.text();
  } finally {
    release?.();
    await server.close();
    await rm(webDist, { recursive: true, force: true });
  }
});

test("POST /api/cancel 会在模型等待期间调用宿主 cancel 并按 token 解锁", async () => {
  const webDist = await mkdtemp(join(tmpdir(), "mac50g-web-"));
  await writeFile(join(webDist, "index.html"), "<!doctype html><title>Mac50g</title>");
  let modelEntered = false;
  const callsAfterStop: string[] = [];
  let stopArmed = false;
  const mcp: MCPToolHandle & { connect: () => Promise<void> } = {
    connect: async () => {},
    listTools: async () => [{ name: "press_keys" }, { name: "lock_input" }],
    callTool: async (name, args) => {
      if (stopArmed) callsAfterStop.push(name);
      if (name === "lock_input") return { token: "tok", locked: true };
      if (name === "unlock_input") {
        assert.equal(args.token, "tok");
        return { locked: false };
      }
      if (name === "get_capabilities") return { keys: ["one"] };
      if (name === "read_display_text") return { available: true, text: "1: 2" };
      if (name === "get_status") return { stackDepth: 1 };
      if (name === "read_stack") return { available: true, text: "2" };
      return { ok: true };
    },
    close: async () => {},
  };
  let completes = 0;
  const provider: LLMProvider = {
    name: "fake",
    listModels: async () => [],
    complete: (params) => new Promise<LLMResponse>((resolve, reject) => {
      completes += 1;
      if (completes === 1) {
        resolve({ kind: "final", text: "calculator" });
        return;
      }
      modelEntered = true;
      const fail = () => reject(Object.assign(new Error("已取消"), { name: "AbortError" }));
      if (params.signal?.aborted) {
        fail();
        return;
      }
      params.signal?.addEventListener("abort", fail, { once: true });
    }),
  };
  const server = await startWebServer({
    port: 0,
    socketPath: "/tmp/unused.sock",
    serverEntry: "/tmp/unused-mcp.js",
    webDist,
    settleMs: 0,
    maxIterations: 4,
    timeoutMs: Number.POSITIVE_INFINITY,
    createProvider: () => provider,
    createMCPClient: () => mcp,
  });
  try {
    const response = await fetch(`${server.url}/api/run`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ intent: "计算 1+1", provider: "openai", apiKey: "k", language: "en" }),
    });
    const started = Date.now();
    while (!modelEntered && Date.now() - started < 2000) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(modelEntered, true);
    stopArmed = true;
    const cancel = await fetch(`${server.url}/api/cancel`, { method: "POST" });
    assert.equal(cancel.status, 200);
    const finished = Date.now();
    while (!callsAfterStop.includes("unlock_input") && Date.now() - finished < 2000) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.deepEqual(callsAfterStop, [
      "cancel", "unlock_input", "read_display_text", "read_stack",
    ]);
    const stream = await response.text();
    assert.match(stream, /"code":"cancelled"/);
    assert.match(stream, /"message":"Cancelled/);
  } finally {
    await server.close();
    await rm(webDist, { recursive: true, force: true });
  }
});
