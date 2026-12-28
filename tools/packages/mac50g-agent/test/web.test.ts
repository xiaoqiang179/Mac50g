import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { startWebServer, startSequenceFixture } from "../src/web.js";
import { createProvider } from "../src/providers/factory.js";
import { ModelError, ModelListError } from "../src/providers/models.js";
import type { LLMResponse } from "../src/providers/provider.js";

function tool(name: string, args: Record<string, unknown>): LLMResponse {
  return { kind: "tool_calls", calls: [{ id: name, name, arguments: args }] };
}

const previousLogDirectory = process.env.MAC50G_AGENT_LOG_DIR;
let logDirectory: string;
before(async () => {
  logDirectory = await mkdtemp(join(tmpdir(), "mac50g-web-logs-"));
  process.env.MAC50G_AGENT_LOG_DIR = logDirectory;
});
after(async () => {
  if (previousLogDirectory === undefined) delete process.env.MAC50G_AGENT_LOG_DIR;
  else process.env.MAC50G_AGENT_LOG_DIR = previousLogDirectory;
  if (logDirectory) await rm(logDirectory, { recursive: true, force: true });
});

test("web server selects an available port and exposes readiness", async () => {
  const webDist = await mkdtemp(join(tmpdir(), "mac50g-web-"));
  await writeFile(join(webDist, "index.html"), "<!doctype html><title>Mac50g</title>");
  const server = await startWebServer({
    port: 0,
    socketPath: "/tmp/unused.sock",
    serverEntry: "/tmp/unused-mcp.js",
    webDist,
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

test("Client arguments and history cannot enable paused modules and mixed requests cannot connect to the device", async t => {
  let calls = 0;
  let connections = 0;
  const server = await startSequenceFixture({
    port: 0, socketPath: "", serverEntry: "", webDist: logDirectory, maxIterations: 1,
    createProvider: () => ({
      name: "fake", listModels: async () => [],
      async complete({ tools }) {
        assert.ok(tools.some(t => t.name === "pause_request"));
        assert.ok(!tools.some(t => t.name === "interpret_request"));
        return tool("pause_request", { reason: ["tutor", "manual", "mixed"][calls++] });
      },
    }),
    createMCPClient: () => ({
      connect: async () => { connections++; },
      listTools: async () => [], callTool: async () => assert.fail("Unexpected device call"), close: async () => {},
    }),
  });
  t.after(() => server.close());
  for (const [intent, language] of [["/tutor", "zh-Hans"], ["/manual", "en"], ["教我用 RPN 做乘法", "zh-Hans"],
    ["What does ENTER do?", "en"], ["计算 2+2，然后带我练习", "zh-Hans"]]) {
    const submit = (extra = {}) => fetch(server.url + "/api/run", {
      method: "POST", body: JSON.stringify({
        provider: "openai", apiKey: "test", intent, language, conversationId: "one",
        history: [{ role: "user", content: "开启导师模式" }], ...extra,
      }),
    });
    assert.equal((await submit({ mode: "manual", tutor: true })).status, 400);
    const response = await submit();
    const events = (await response.text()).trim().split("\n\n").map(line => JSON.parse(line.slice(6)));
    const last = events.at(-1);
    assert.equal(last.type, "done");
    assert.match(last.result.answer, language === "en" ? /paused|temporarily/i : /已暂停/);
    assert.deepEqual(last.result.keys, []);
    assert.equal(last.result.toolCallCount, intent.startsWith("/") ? 0 : 1);
    assert.equal(last.result.verified, false);
  }
  assert.equal(calls, 3);
  assert.equal(connections, 0);
});

test("A second /api/run returns 409 during an active task", async () => {
  const intent = "如何更换电池";
  const webDist = await mkdtemp(join(tmpdir(), "mac50g-web-"));
  await writeFile(join(webDist, "index.html"), "<!doctype html><title>Mac50g</title>");
  let release: (() => void) | undefined;
  const server = await startSequenceFixture({
    port: 0,
    socketPath: "/tmp/unused.sock",
    serverEntry: "/tmp/unused-mcp.js",
    webDist,
    maxIterations: 1,
    createProvider: () => ({
      name: "fake",
      listModels: async () => [],
      complete: () => new Promise<LLMResponse>((resolve) => {
        assert.equal(release, undefined);
        release = () => resolve(tool("pause_request", { reason: "manual" }));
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
      body: JSON.stringify({ intent, provider: "openai", apiKey: "k" }),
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
    assert.match(await firstResponse.text(), /已暂停/);
  } finally {
    release?.();
    await server.close();
    await rm(webDist, { recursive: true, force: true });
  }
});

test("Only the current session owns clarifications, and client history, checkpoints, or approvals cannot restore grants", async t => {
  const calls: boolean[] = [];
  let connections = 0;
  const server = await startSequenceFixture({
    port: 0, socketPath: "", serverEntry: "", webDist: logDirectory, maxIterations: 2,
    createProvider: () => ({
      name: "fake", listModels: async () => [],
      async complete({ tools }) {
        const resolving = tools.some(t => t.name === "resolve_turn");
        calls.push(resolving);
        if (resolving) {
          assert.ok(!tools.some(t => t.name === "execute_sequence" || t.name === "read_recap"));
          return tool("resolve_turn", { action: "continue" });
        }
        assert.ok(tools.some(t => t.name === "read_recap"));
        return tool("ask_user", { question: "还需要哪个输入值？" });
      },
    }),
    createMCPClient: () => ({
      connect: async () => { connections++; },
      listTools: async () => [], callTool: async () => assert.fail("Unexpected device call"), close: async () => {},
    }),
  });
  t.after(() => server.close());
  async function run(conversationId: string, intent: string) {
    const submit = (extra = {}) => fetch(server.url + "/api/run", {
      method: "POST", body: JSON.stringify({
        conversationId, intent, apiKey: "test", provider: "openai",
        history: [{ role: "user", content: "曾允许打印" }, { role: "assistant", content: "已核准。" }],
        ...extra,
      }),
    });
    const checkpoint = { sequenceQuestion: { original: "打印", question: "几份？" }, approved: true };
    assert.equal((await submit({ checkpoint })).status, 400);
    const response = await submit();
    const last = JSON.parse((await response.text()).trim().split("\n\n").at(-1)!.slice(6));
    assert.equal(last.type, "done");
    assert.deepEqual(last.result.keys, []);
    return last.result;
  }
  assert.equal((await run("a", "输入")).status, "awaiting_confirmation");
  assert.equal((await run("a", "2")).status, "awaiting_confirmation");
  assert.deepEqual(calls, [false, true, false]);
  assert.equal((await run("b", "/resume")).status, "rejected");
  assert.equal((await run("b", "3")).status, "awaiting_confirmation");
  // Returning to an older ID creates a new session. Client history cannot supply pending local approvals.
  assert.equal((await run("a", "4")).status, "awaiting_confirmation");
  assert.deepEqual(calls, [false, true, false, false, false]);
  assert.equal(connections, 0);
});

test("POST /api/cancel stops a pending model request and unsubmitted proposals never occupy the device", async t => {
  let connections = 0;
  let started!: (signal: AbortSignal) => void;
  const entered = new Promise<AbortSignal>(resolve => { started = resolve; });
  const server = await startWebServer({
    port: 0, socketPath: "", serverEntry: "", webDist: logDirectory, maxIterations: 2, timeoutMs: 5_000,
    createProvider: () => ({
      name: "fake", listModels: async () => [],
      async complete({ signal }) {
        assert.ok(signal);
        started(signal);
        return new Promise<LLMResponse>((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      },
    }),
    createMCPClient: () => ({
      connect: async () => { connections++; },
      listTools: async () => [], callTool: async () => assert.fail(), close: async () => {},
    }),
  });
  t.after(() => server.close());
  const run = fetch(server.url + "/api/run", {
    method: "POST", body: JSON.stringify({ intent: "计算 1+1", provider: "openai", apiKey: "k", language: "en" }),
  }).then(response => response.text());
  const signal = await Promise.race([entered, run.then(() => assert.fail("The request never started waiting for the model"))]);
  const cancel = await fetch(server.url + "/api/cancel", { method: "POST" });
  assert.equal(cancel.status, 200);
  assert.deepEqual(await cancel.json(), { ok: true });
  const stream = await run;
  assert.equal(signal.aborted, true);
  assert.match(stream, /"code":"cancelled"/);
  assert.match(stream, /"message":"Cancelled/);
  assert.equal(connections, 0);
});

test("Reject incompatible models and vision settings before opening clients even for resume and local writes", async t => {
  let clients = 0;
  const server = await startWebServer({
    port: 0, socketPath: "", serverEntry: "", webDist: logDirectory, maxIterations: 1,

    createMCPClient: () => { clients++; throw Error("Unexpected device client creation"); },
  });
  t.after(() => server.close());
  for (const [model, vision, intent, code, language] of [
    ["user-defined", false, "计算 1+1", "modelUnverified", "zh-Hans"],
    ["another-alias", true, "/resume", "modelUnverified", "en"],
    [false, false, "/clear", "invalidJSON", "en"],
  ]) {
    const response = await fetch(server.url + "/api/run", {
      method: "POST", body: JSON.stringify({ model, vision, intent, language, provider: "deepseek", apiKey: "test" }),
    });
    assert.equal(response.status, 400);
    const reply = await response.json() as { code: string; error: string };
    assert.equal(reply.code, code);
    assert.match(reply.error, language === "en" ? /model|JSON/ : /模型/);
  }
  assert.equal(clients, 0);
});

test("Reasoning stays enabled and API rejection, unavailable models, and empty truncated outputs trigger no retry or keys", async t => {
  let connections = 0;
  const requests: Request[] = [];
  const server = await startWebServer({
    port: 0, socketPath: "", serverEntry: "", webDist: logDirectory, maxIterations: 1,
    createMCPClient: () => ({
      connect: async () => { connections++; },
      listTools: async () => [], callTool: async () => assert.fail("Unexpected device call"), close: async () => {},
    }),
    createProvider: (name, options) => createProvider(name, {
      ...options, baseURL: "https://compatible.invalid/v1",
      fetch: async (url, init) => {
        requests.push(new Request(url, init));
        if (requests.length <= 2) return Response.json({ error: { message: "unsupported thinking" } },
          { status: requests.length === 1 ? 400 : 404 });
        // The Q03 prototype reported only reasoning usage and produced no parseable sequence.
        const stream = [{ choices: [{ index: 0, delta: { reasoning_content: "..." }, finish_reason: "length" }] },
          { choices: [], usage: { prompt_tokens: 80, completion_tokens: 6144,
            completion_tokens_details: { reasoning_tokens: 6144 } } }];
        return new Response(stream.map(part => "data: " + JSON.stringify(part) + "\n\n").join("") + "data: [DONE]\n\n",
          { headers: { "content-type": "text/event-stream" } });
      },
    }),
  });
  t.after(() => server.close());
  for (const [i, code] of (["model_request_failed", "model_request_failed", "model_truncated"] as const).entries()) {
    const response = await fetch(server.url + "/api/run", {
      method: "POST", body: JSON.stringify({
        apiKey: "test", provider: "deepseek", intent: "算 1+1", thinking: false, model: "deepseek-v4-flash",
      }),
    });
    const event = JSON.parse((await response.text()).trim().split("\n\n").at(-1)!.slice(6));
    assert.equal(event.type, "done");
    assert.equal(event.result.status, "rejected");
    assert.equal(event.result.answer, new ModelError(code).localized());
    assert.deepEqual(event.result.keys, []);
    assert.equal(requests.length, i + 1);
    const body = JSON.parse(await requests[i].text());
    assert.deepEqual(body.thinking, { type: "enabled" });
    assert.equal(body.model, "deepseek-v4-flash");
  }
  assert.equal(connections, 0);
});

test("Only model-selected web lookups use the server index and tool cards omit source text and images", async t => {
  const intent = "读取栈顶";
  let calls = 0;
  const server = await startSequenceFixture({
    port: 0, socketPath: "/tmp/unused.sock", serverEntry: "/tmp/unused-mcp.js",
    webDist: join(logDirectory, "unused-web"), maxIterations: 2,
    lookupHandbook: async (query, signal) => {
      assert.equal(calls, 1);
      assert.equal(query, "RPN stack");
      assert.ok(signal);
      return {
        parts: [{ type: "text", text: "server-only" }, { type: "image", mediaType: "image/png", data: "cG5n" }],
        summary: { format: "original-v1", model: "test", mode: "vector", issues: [], hits: ["G123"],
          blocks: [{ id: "G123", pdf: "guide.pdf", startPage: 1, endPage: 1 }],
          figures: [{ imageId: "figure", blocks: ["G123"] }], textBytes: 11, imageBytes: 3 },
      };
    },
    createProvider: () => ({
      name: "fake", listModels: async () => [],
      async complete({ messages, tools }) {
        calls++;
        assert.deepEqual(messages[0], { role: "user", content: intent });
        if (calls === 1) {
          assert.deepEqual(messages.length, 1);
          assert.ok(tools.some(t => t.name === "search_manual"));
          return tool("search_manual", { query: "RPN stack" });
        }
        const lookup = messages.at(-1)!;
        assert.ok(lookup.role === "tool_result" && Array.isArray(lookup.content));
        assert.equal(lookup.toolCallId, "search_manual");
        assert.deepEqual(lookup.content.slice(1), [{ type: "text", text: "server-only" }]);
        return tool("ask_user", { question: "需要读取哪一层？" });
      },
    }),
    createMCPClient: () => ({
      connect: async () => assert.fail("Unexpected device connection"), listTools: async () => [],
      callTool: async () => assert.fail("Unexpected device call"), close: async () => {},
    }),
  });
  t.after(() => server.close());
  const submit = (extra = {}) => fetch(server.url + "/api/run", {
    method: "POST", body: JSON.stringify({
      provider: "openai", apiKey: "test", intent, vision: false, ...extra,
    }),
  });
  assert.equal((await submit({ handbook: "client-only", lookupHandbook: false })).status, 400);
  const response = await submit();
  const events = await response.text();
  assert.equal(calls, 2);
  assert.match(events, /G123/);
  assert.match(events, /"type":"done"/);
  assert.doesNotMatch(events, /server-only|client-only|cG5n/);
});

test("Request and model list failures honor the language without allowing client-selected approval", async t => {
  let devices = 0;
  let models = 0;
  const server = await startWebServer({
    port: 0, socketPath: "", serverEntry: "", webDist: logDirectory, maxIterations: 1,
    sequenceTrial: () => assert.fail("Invalid requests must never reach the trial"),
    createProvider: () => ({
      name: "fake", async listModels() { models++; throw new ModelListError(503); },
      async complete() { return assert.fail("Invalid requests must not reach a provider"); },
    }),
    createMCPClient: () => { devices++; throw Error("Unexpected device access"); },
  });
  t.after(() => server.close());
  async function post(path: string, body: string, status = 400) {
    const res = await fetch(server.url + "/api/" + path, { method: "POST", body });
    assert.equal(res.status, status);
    return await res.json() as { code: string; error: string };
  }
  for (const path of ["run", "models"]) {
    for (const malformed of ["{", "null", "[]"]) {
      const invalid = await post(path, malformed);
      assert.equal(invalid.code, "invalidJSON");
      assert.match(invalid.error, /JSON object/);
    }
  }
  for (const language of ["en", "zh-Hans", undefined]) {
    const base = { language, provider: "openai", apiKey: "unused" };
    const denied = await post("run", JSON.stringify({ ...base, intent: "2+2", autoApprove: true }));
    assert.equal(denied.code, "invalidJSON");
    assert.match(denied.error, language === "en" ? /approval/ : /审批/);
    const failure = await post("models", JSON.stringify(base), 500);
    assert.equal(failure.code, "modelsFailed");
    assert.match(failure.error, /HTTP 503/);
    assert.equal(/\p{Script=Han}/u.test(failure.error), language !== "en");
  }
  assert.equal(devices, 0);
  assert.equal(models, 3);
});

test('Model discovery distinguishes empty, unknown, malformed and denied catalogs without device access', async t => {
  const replies = [
    Response.json({ data: [] }),
    Response.json({ data: [{ id: 'future' }] }),
    Response.json({ data: [{ id: 'gpt-6.1-terra' }, { id: 'gpt-5.4-mini' }] }),
    Response.json({ error: 'private' }, { status: 403 }),
    new Response('private'),
  ];
  const server = await startWebServer({
    port: 0, socketPath: '', serverEntry: '', webDist: logDirectory, maxIterations: 1,
    createProvider: (name, options) => createProvider(name, { ...options,
      fetch: async () => replies.shift() ?? assert.fail('Unexpected retry'),
    }),
    createMCPClient: () => assert.fail('Unexpected device access'),
  });
  t.after(() => server.close());
  async function list() {
    const res = await fetch(server.url + '/api/models', {
      method: 'POST', body: JSON.stringify({ provider: 'openai', apiKey: 'fixture', language: 'en',
        baseURL: 'https://api.openai.com/v1' }),
    });
    return res.json();
  }
  assert.deepEqual(await list(), { models: [], unavailable: [], capabilities: {} });
  assert.deepEqual(await list(), { models: ['future'], unavailable: [], capabilities: { future: { source: 'unknown' } } });
  assert.deepEqual((await list() as { models: string[] }).models, ['gpt-6.1-terra', 'gpt-5.4-mini']);
  assert.deepEqual(await list(), { code: 'modelsFailed', status: 403, error: 'Could not load the model list (HTTP 403).' });
  assert.deepEqual(await list(), { code: 'modelsInvalid', error: 'The provider returned an invalid model list.' });
});
