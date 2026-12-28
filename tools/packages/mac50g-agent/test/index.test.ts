import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../src/index.js", import.meta.url));

function launch(...args: string[]) {
  // Isolate developer credentials. Empty input simulates AppKit closing the
  // parent pipe so the server exits after startup.
  const result = spawnSync(process.execPath, [entry, ...args], {
    env: { MAC50G_PARENT_PIPE: "1" },
    encoding: "utf8",
    input: "",
    timeout: 10_000,
    killSignal: "SIGKILL",
  });
  assert.ifError(result.error);
  return result;
}

test("Packaging checks can inspect web server help directly", () => {
  const { status, stdout, stderr } = launch("--help");
  assert.equal(status, 0, stderr);
  assert.match(stdout, /mac50g-agent --web/);
  assert.doesNotMatch(stdout, /--provider|--model|--base-url|--vision|--thinking|--settle-ms|API_KEY|MAC50G_AGENT_URL=/);
});

test("The launcher rejects one-shot requests and removed flags without starting a server or echoing the request", () => {
  const prompt = "测试请求正文";
  for (const args of [
    [], [prompt], ["--web", "--port", "0", prompt],
    ["--web", "--port", "0", "--provider", "deepseek"], ["--web", "--settle-ms", "1"],
  ]) {
    const { status, stdout, stderr } = launch(...args);
    assert.equal(status, 1, args.join(" "));
    assert.equal(stdout, "");
    assert.match(stderr, /--web|Unknown option/);
    assert.ok(!stderr.includes(prompt));
  }
});

test("AppKit arguments return a loopback URL and closing the parent pipe exits cleanly", () => {
  const { status, stdout, stderr } = launch(
    "--web", "--port", "0", "--socket", "/tmp/unused.sock", "--server", "/tmp/unused-mcp.js",
  );
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^MAC50G_AGENT_URL=http:\/\/127\.0\.0\.1:[1-9]\d*\n$/);
});

test("AppKit startup accepts only the sequence executor and never falls back on model failure", async t => {
  const dir = await mkdtemp(join(tmpdir(), "mac50g-launch-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // Observe only first-turn tools at the local stub. Reject the request
  // to detect retries with another protocol.
  const requests: string[][] = [];
  const mock = createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/models") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        data: [{ id: "test-model", capabilities: { reasoning: true, tools: true, stream: true } }],
      }));
      return;
    }
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    requests.push(body.tools.map((tool: { function: { name: string } }) => tool.function.name));
    res.writeHead(400, { "content-type": "application/json" }).end('{"error":{"message":"stop"}}');
  });
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  t.after(() => { mock.close(); });
  const address = mock.address();
  assert.ok(address && typeof address === "object");
  const baseURL = "http://127.0.0.1:" + address.port;
  for (const executor of [undefined, "sequence", "legacy", "invalid"]) {
    const child = spawn(process.execPath, [entry, "--web", "--port", "0", "--socket", join(dir, "unused.sock")], {
      env: {
        MAC50G_PARENT_PIPE: "1", MAC50G_AGENT_LOG_DIR: dir, MAC50G_ORIGINAL_DB: join(dir, "missing.sqlite"),
        MAC50G_AGENT_EXECUTOR: executor,
      },
      timeout: 10_000, killSignal: "SIGKILL",
    });
    const closed = once(child, "close");
    try {
      const lines = createInterface({ input: child.stdout });
      const { value } = await lines[Symbol.asyncIterator]().next();
      if (executor === "invalid" || executor === "legacy") {
        assert.equal(value, undefined);
        assert.equal((await closed)[0], 1);
        assert.equal(requests.length, 0);
        continue;
      }
      assert.match(value, /^MAC50G_AGENT_URL=http:\/\/127\.0\.0\.1:[1-9]\d*$/);
      const endpoint = value.split("=")[1];
      const config = { provider: "deepseek", model: "test-model", apiKey: "test", baseURL };
      const catalog = await fetch(endpoint + "/api/models", {
        method: "POST", body: JSON.stringify(config),
      });
      assert.equal(catalog.status, 200);
      await catalog.json();
      const response = await fetch(endpoint + "/api/run", {
        method: "POST", body: JSON.stringify({
          ...config, intent: "输入 2 再加自身",
        }),
      });
      const end = JSON.parse((await response.text()).trim().split("\n\n").at(-1)!.slice(6));
      assert.equal(end.type, "done");
      assert.equal(end.result.status, "rejected");
      assert.deepEqual(end.result.keys, []);
      assert.match(end.result.answer, /模型请求失败/);
      assert.equal(requests.length, 1);
      assert.deepEqual(requests.shift()!.sort(), ["ask_user", "operate_calculator", "read_calculator",
        "read_task_history", "search_manual", "update_progress"]);
    } finally {
      child.stdin.end();
      await closed;
    }
  }
});
