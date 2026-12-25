import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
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
  readStackSnapshotSchema,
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
    readStackSnapshotSchema,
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

async function connect(host: FakeClient) {
  const client = new Client({ name: "client", version: "0" });
  const server = new McpServer({ name: "server", version: "0" });
  registerTools(server, host);
  const [toServer, toClient] = InMemoryTransport.createLinkedPair();
  await server.connect(toClient);
  await client.connect(toServer);
  return client;
}

test("MCP 完整读回只走一次无参 RPC，原样保留深栈、LCD 和纸带", async () => {
  const host = new FakeClient();
  const client = await connect(host);
  const name = "read_stack_snapshot";
  const levels = Array.from({ length: 12 }, (_, index) => ({
    level: index + 1, nibbleCount: 5, nibblesBase64: Buffer.alloc(5, index).toString("base64"),
  }));
  const sample = {
    available: true, depth: levels.length, levels,
    display: { available: true, pixelsBase64: Buffer.alloc(131 * 80).toString("base64") },
    printer: { available: true, bytes: 2, paperID: "paper-1", rawBase64: "QQQ=" },
  };
  host.responses[name] = sample;
  try {
    const { tools } = await client.listTools();
    assert.ok(tools.some(tool => tool.name === name));
    const invalid = await client.callTool({ name, arguments: { level: 1 } });
    assert.ok(invalid.isError);
    assert.equal(host.calls.length, 0);
    for (const snapshot of [sample, {
      ...sample, available: false, levels: [], reason: "invalid_level",
    }]) {
      host.responses[name] = snapshot;
      const response = await client.callTool({ name, arguments: {} });
      assert.ok(!response.isError);
      assert.deepEqual(response.content, [{ type: "text", text: JSON.stringify(snapshot, null, 2) }]);
    }
    assert.deepEqual(host.calls, [
      { method: name, params: undefined },
      { method: name, params: undefined },
    ]);
  } finally {
    await client.close();
  }
});

test("MCP 校验快照令牌并绑定按键会话，换机时只返回已接收的前缀", async () => {
  const host = new FakeClient();
  const client = await connect(host);
  const sessionID = "036cc108-5b43-43e4-8a55-62613b35ea69";
  const token = "do-not-echo";
  const name = "read_stack_snapshot";
  const keys = ["one", "two"];
  const sample = { sessionID, model: "HP50g", rom: "2.15", modifiers: 0, ownerVerified: true };
  const partial = { accepted: ["one"], cancelled: true, rejected: [] };
  host.responses = { [name]: sample, press_keys: partial };
  const call = (name: string, args: Record<string, unknown>) =>
    client.callTool({ name, arguments: args });
  try {
    for (const args of [{ token: "" }, { token: 1 }, { token, level: 1 }]) {
      assert.equal((await call(name, args)).isError, true);
    }
    const writeID = "246cc108-5b43-43e4-8a55-62613b35ea69";
    for (const args of [{ keys, sessionID }, { keys, token, sessionID: "invalid" },
      { keys, token, writeID }, { keys, token, sessionID, writeID: "invalid" }]) {
      assert.equal((await call("press_keys", args)).isError, true);
    }
    assert.equal(host.calls.length, 0);
    const snapshot = await call(name, { token });
    assert.deepEqual(snapshot.content, [{ type: "text", text: JSON.stringify(sample, null, 2) }]);
    assert.ok(!JSON.stringify(snapshot).includes(token));
    const press = await call("press_keys", { keys, token, sessionID, writeID });
    assert.deepEqual(press.content, [{ type: "text", text: JSON.stringify(partial, null, 2) }]);
    assert.deepEqual(host.calls, [
      { method: name, params: { token } },
      { method: "press_keys", params: { keys, token, sessionID, writeID, intervalMs: 80, holdMs: 60 } },
    ]);
  } finally {
    await client.close();
  }
});

test("MCP 只允许带令牌的终止请求，并保留普通 cancel 的调用形式", async () => {
  const host = new FakeClient();
  const client = await connect(host);
  const call = (args: Record<string, unknown>) => client.callTool({ name: "cancel", arguments: args });
  const stop = { token: "owner", stopInput: true };
  const response = { ok: true, inputStopped: true };
  host.responses.cancel = response;
  try {
    for (const args of [{ stopInput: true }, { token: "", stopInput: true }, { ...stop, stopInput: 1 }]) {
      assert.equal((await call(args)).isError, true);
    }
    assert.equal(host.calls.length, 0);
    assert.deepEqual((await call(stop)).content, [{ type: "text", text: JSON.stringify(response, null, 2) }]);
    await call({ ...stop, stopInput: false });
    await call({});
    assert.deepEqual(host.calls, [
      { method: "cancel", params: stop },
      { method: "cancel", params: { token: "owner" } },
      { method: "cancel", params: undefined },
    ]);
  } finally {
    await client.close();
  }
});

test("MCP 透传归属与部分接收，断连只归还本连接仍持有的锁", async () => {
  const host = new FakeClient();
  const owner = { token: "owner" };
  const partial = { accepted: ["one"], cancelled: true };
  host.responses = {
    lock_input: owner, press_keys: partial, hold_key: { changed: true }, cancel: { ok: true },
  };
  const client = await connect(host);
  const call = (name: string, args = {}) => client.callTool({ name, arguments: args });
  await call("lock_input");
  const press = await call("press_keys", { ...owner, keys: ["one", "two"] });
  assert.deepEqual(press.content, [{ type: "text", text: JSON.stringify(partial, null, 2) }]);
  await call("hold_key", { ...owner, key: "leftShift", down: true });
  await call("cancel", owner);
  assert.equal((await call("press_keys", { token: "", keys: ["one"] })).isError, true);
  await client.close();
  assert.deepEqual(host.calls, [
    { method: "lock_input", params: {} },
    { method: "press_keys", params: { ...owner, keys: ["one", "two"], intervalMs: 80, holdMs: 60 } },
    { method: "hold_key", params: { ...owner, key: "leftShift", down: true } },
    { method: "cancel", params: owner },
    { method: "unlock_input", params: owner },
  ]);
});

test("断连时不重复归还已解锁令牌，迟到的授权立即归还", async () => {
  const host = new FakeClient();
  host.responses = { lock_input: { token: "first" }, unlock_input: { ok: true } };
  const client = await connect(host);
  await client.callTool({ name: "lock_input", arguments: {} });
  await client.callTool({ name: "unlock_input", arguments: { token: "first" } });
  let grant!: (owner: { token: string }) => void;
  host.responses.lock_input = new Promise(resolve => { grant = resolve; });
  const pending = assert.rejects(client.callTool({ name: "lock_input", arguments: {} }));
  await setImmediate();
  await client.close();
  grant({ token: "late" });
  await pending;
  await setImmediate();
  assert.deepEqual(host.calls.filter(c => c.method === "unlock_input").map(c => c.params), [
    { token: "first" }, { token: "late" },
  ]);
});
