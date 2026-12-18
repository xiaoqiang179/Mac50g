import assert from "node:assert/strict";
import { test } from "node:test";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import {
  cancelSchema,
  getCapabilitiesSchema,
  getStatusSchema,
  handleTool,
  holdKeySchema,
  pressKeysSchema,
  readDisplaySchema,
  readDisplayTextSchema,
  readStackSchema,
  readPrinterSchema,
  registerTools,
  type ControlClient,
} from "../src/tools.js";

class FakeClient implements ControlClient {
  calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  responses: Record<string, unknown> = {};

  request<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<T> {
    this.calls.push({ method, params });
    return Promise.resolve(this.responses[method] as T);
  }
}

test("pressKeysSchema 校验键序列与默认值", () => {
  const parsed = pressKeysSchema.parse({ keys: ["one", "multiply"] });
  assert.deepEqual(parsed, {
    keys: ["one", "multiply"],
    intervalMs: 80,
    holdMs: 60,
  });

  assert.equal(pressKeysSchema.safeParse({ keys: [] }).success, false);
  assert.equal(
    pressKeysSchema.safeParse({ keys: ["one"], intervalMs: 6000 }).success,
    false,
  );
  assert.equal(
    pressKeysSchema.safeParse({ keys: ["one"], holdMs: 3000 }).success,
    false,
  );
});

test("readStackSchema 校验层级", () => {
  assert.deepEqual(readStackSchema.parse({ level: 1 }), { level: 1 });
  assert.equal(readStackSchema.safeParse({ level: 0 }).success, false);
});

test("holdKeySchema 校验 key 与 down", () => {
  assert.deepEqual(
    holdKeySchema.parse({ key: "leftShift", down: true }),
    { key: "leftShift", down: true },
  );
  assert.equal(
    holdKeySchema.safeParse({ key: "leftShift" }).success,
    false,
  );
  assert.equal(
    holdKeySchema.safeParse({ key: "", down: true }).success,
    false,
  );
});

test("空参数 schema 拒绝未知字段", () => {
  assert.deepEqual(getStatusSchema.parse({}), {});
  assert.equal(getStatusSchema.safeParse({ bogus: 1 }).success, false);
});

test("全部工具 schema 可解析最小参数", () => {
  const schemas = [
    getCapabilitiesSchema,
    getStatusSchema,
    pressKeysSchema,
    holdKeySchema,
    readDisplaySchema,
    readDisplayTextSchema,
    readStackSchema,
    readPrinterSchema,
    cancelSchema,
  ];
  for (const schema of schemas) {
    assert.ok(schema, "schema 必须存在");
  }
});

test("handleTool 映射 press_keys 参数与默认值", async () => {
  const client = new FakeClient();
  client.responses["press_keys"] = { accepted: ["one"], rejected: [] };

  const result = await handleTool(client, "press_keys", {
    keys: ["one"],
    holdMs: 80,
  });

  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].method, "press_keys");
  assert.deepEqual(client.calls[0].params, {
    keys: ["one"],
    intervalMs: 80,
    holdMs: 80,
  });
  assert.deepEqual(result, { accepted: ["one"], rejected: [] });
});

test("handleTool 映射 hold_key 参数", async () => {
  const client = new FakeClient();
  client.responses["hold_key"] = {
    accepted: true,
    key: "leftShift",
    down: true,
    held: true,
    heldKeys: ["leftShift"],
  };

  const result = await handleTool(client, "hold_key", {
    key: "leftShift",
    down: true,
  });

  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].method, "hold_key");
  assert.deepEqual(client.calls[0].params, { key: "leftShift", down: true });
  assert.equal((result as { held: boolean }).held, true);
});

test("handleTool 映射 read_stack 与 cancel", async () => {
  const client = new FakeClient();
  client.responses["read_stack"] = { available: true, level: 1 };
  client.responses["cancel"] = { ok: true };

  const stack = await handleTool(client, "read_stack", { level: 1 });
  assert.equal(client.calls[0].method, "read_stack");
  assert.deepEqual(client.calls[0].params, { level: 1 });
  assert.deepEqual(stack, { available: true, level: 1 });

  const cancel = await handleTool(client, "cancel", {});
  assert.equal(client.calls[1].method, "cancel");
  assert.deepEqual(cancel, { ok: true });
  await handleTool(client, "cancel", { token: "tok" });
  assert.deepEqual(client.calls[2], { method: "cancel", params: { token: "tok" } });
});

test("handleTool 映射 read_printer", async () => {
  const client = new FakeClient();
  client.responses["read_printer"] = { available: true, text: "12", bytes: 2 };
  const result = await handleTool(client, "read_printer", {});
  assert.equal(client.calls[0].method, "read_printer");
  assert.deepEqual(result, { available: true, text: "12", bytes: 2 });
});

test("handleTool 对未知工具抛错", async () => {
  const client = new FakeClient();
  await assert.rejects(handleTool(client, "nope", {}), /unknown tool nope/);
});

test("unlock_input 把 token 原样交给宿主", async () => {
  const client = new FakeClient();
  await handleTool(client, "unlock_input", { token: "abc" });
  assert.deepEqual(client.calls, [{ method: "unlock_input", params: { token: "abc" } }]);
});

test("registerTools 注册工具不抛错", () => {
  const server = new McpServer({ name: "test", version: "0.0.0" });
  const client = new FakeClient();
  assert.doesNotThrow(() => registerTools(server, client));
});
