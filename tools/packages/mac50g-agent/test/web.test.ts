import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startWebServer } from "../src/web.js";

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
    const page = await fetch(server.url);
    assert.match(await page.text(), /Mac50g/);
  } finally {
    await server.close();
    await rm(webDist, { recursive: true, force: true });
  }
});
