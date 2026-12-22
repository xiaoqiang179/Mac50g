import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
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
