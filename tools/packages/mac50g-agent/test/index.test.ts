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
  // 不继承开发机密钥。空输入模拟 AppKit 关闭父管道，启动成功后服务也必须自行结束。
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

test("打包检查可直接查看网页服务帮助", () => {
  const { status, stdout, stderr } = launch("--help");
  assert.equal(status, 0, stderr);
  assert.match(stdout, /mac50g-agent --web/);
  assert.doesNotMatch(stdout, /--provider|--model|--base-url|--vision|--thinking|API_KEY|MAC50G_AGENT_URL=/);
});

test("入口拒绝单次请求和旧模型参数，不启动服务或回显请求", () => {
  const prompt = "测试请求正文";
  for (const args of [[], [prompt], ["--web", "--port", "0", prompt], ["--web", "--port", "0", "--provider", "deepseek"]]) {
    const { status, stdout, stderr } = launch(...args);
    assert.equal(status, 1, args.join(" "));
    assert.equal(stdout, "");
    assert.match(stderr, /--web|未知参数/);
    assert.ok(!stderr.includes(prompt));
  }
});

test("AppKit 启动参数返回回环地址，父管道关闭后正常退出", () => {
  const { status, stdout, stderr } = launch(
    "--web", "--port", "0", "--socket", "/tmp/unused.sock", "--server", "/tmp/unused-mcp.js",
  );
  assert.equal(status, 0, stderr);
  assert.match(stdout, /^MAC50G_AGENT_URL=http:\/\/127\.0\.0\.1:[1-9]\d*\n$/);
});

test("按 AppKit 参数启动服务，默认交给序列执行器，只有进程显式选用旧入口，模型失败不降级", async t => {
  const dir = await mkdtemp(join(tmpdir(), "mac50g-launch-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // 只观察本地替身收到的首轮工具。拒绝模型请求以验证不会重试另一套协议。
  const requests: string[][] = [];
  const mock = createServer(async (req, res) => {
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
      if (executor === "invalid") {
        assert.equal(value, undefined);
        assert.equal((await closed)[0], 1);
        continue;
      }
      assert.match(value, /^MAC50G_AGENT_URL=http:\/\/127\.0\.0\.1:[1-9]\d*$/);
      const response = await fetch(value.split("=")[1] + "/api/run", {
        method: "POST", body: JSON.stringify({
          provider: "deepseek", model: "deepseek-flash", apiKey: "test", baseURL, intent: "输入 2 再加自身",
          executor: executor === "legacy" ? "sequence" : "legacy",
        }),
      });
      const end = JSON.parse((await response.text()).trim().split("\n\n").at(-1)!.slice(6));
      if (executor === "legacy") assert.equal(end.code, "model_request_failed");
      else {
        assert.equal(end.type, "done");
        assert.equal(end.result.status, "rejected");
        assert.deepEqual(end.result.keys, []);
        assert.match(end.result.answer, /模型请求失败/);
      }
      assert.equal(requests.length, 1);
      const tools = requests.shift()!;
      if (executor === "legacy") assert.deepEqual(tools, ["interpret_request"]);
      else {
        assert.ok(tools.includes("execute_sequence"));
        assert.ok(!tools.includes("interpret_request") && !tools.includes("execute_plan"));
      }
    } finally {
      child.stdin.end();
      await closed;
    }
  }
});
