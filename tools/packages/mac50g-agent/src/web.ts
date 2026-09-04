import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { runAgent } from "./agent.js";
import { Mac50gMCPClient } from "./mcp-client.js";
import { createProvider, type ProviderName } from "./providers/factory.js";

// 本地网页对话框：浏览器打开后输入意图与供应商，后端复用 runAgent 驱动真实
// HP 50g ROM，并把结果以 JSON 返回。仅监听 127.0.0.1。

export interface WebServerOptions {
  port: number;
  socketPath: string;
  serverEntry: string;
  settleMs: number;
  maxIterations: number;
}

const HTML = `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mac50g AI 计算</title>
<style>
  body { font-family: -apple-system, "PingFang SC", sans-serif; max-width: 620px; margin: 40px auto; padding: 0 16px; color: #222; }
  h1 { font-size: 18px; }
  label { display: block; margin-top: 12px; font-size: 13px; color: #555; }
  input, select, textarea { width: 100%; box-sizing: border-box; padding: 8px; margin-top: 4px; font-size: 14px; border: 1px solid #ccc; border-radius: 6px; }
  textarea { height: 64px; resize: vertical; }
  .row { display: flex; gap: 12px; }
  .row > div { flex: 1; }
  button { margin-top: 16px; padding: 8px 22px; font-size: 14px; border: 1px solid #bbb; border-radius: 6px; background: #fff; cursor: pointer; }
  button:disabled { opacity: .4; cursor: default; }
  #run { background: #1a73e8; color: #fff; border-color: #1a73e8; }
  #status { margin-top: 10px; font-size: 13px; color: #888; min-height: 18px; }
  #result { margin-top: 8px; white-space: pre-wrap; background: #f6f6f6; border: 1px solid #e0e0e0; border-radius: 6px; padding: 12px; font-family: ui-monospace, Menlo, monospace; font-size: 13px; min-height: 60px; }
</style>
</head>
<body>
<h1>Mac50g AI 计算</h1>
<label>计算意图</label>
<textarea id="intent" placeholder="例如：计算 12 × 34"></textarea>
<div class="row">
  <div>
    <label>供应商</label>
    <select id="provider">
      <option value="deepseek" selected>DeepSeek</option>
      <option value="openai">OpenAI</option>
      <option value="claude">Claude</option>
    </select>
  </div>
  <div>
    <label>模型（可选）</label>
    <input id="model" placeholder="deepseek-chat">
  </div>
</div>
<label>API Key</label>
<input id="apiKey" type="password" placeholder="sk-...">
<label>Base URL（可选）</label>
<input id="baseURL" placeholder="https://api.deepseek.com">
<div>
  <button id="run">运行</button>
  <button id="cancel" disabled>取消</button>
</div>
<div id="status"></div>
<div id="result"></div>
<script>
(function () {
  var run = document.getElementById('run');
  var cancel = document.getElementById('cancel');
  var statusEl = document.getElementById('status');
  var resultEl = document.getElementById('result');
  var controller = null;

  function val(id) { return document.getElementById(id).value.trim(); }

  run.addEventListener('click', function () {
    var intent = val('intent');
    var apiKey = val('apiKey');
    if (!intent) { statusEl.textContent = '请输入计算意图'; return; }
    if (!apiKey) { statusEl.textContent = '请输入 API Key'; return; }

    var payload = {
      intent: intent,
      provider: val('provider'),
      model: val('model') || undefined,
      apiKey: apiKey,
      baseURL: val('baseURL') || undefined
    };

    controller = new AbortController();
    run.disabled = true;
    cancel.disabled = false;
    statusEl.textContent = '计算中…';
    resultEl.textContent = '';

    fetch('/api/run', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    })
      .then(function (resp) { return resp.json().then(function (data) { return { ok: resp.ok, data: data }; }); })
      .then(function (r) {
        if (!r.ok) { resultEl.textContent = '错误：' + (r.data.error || '未知错误'); }
        else { resultEl.textContent = JSON.stringify(r.data, null, 2); }
      })
      .catch(function (err) {
        if (err.name !== 'AbortError') { resultEl.textContent = '请求失败：' + err.message; }
        else { resultEl.textContent = '已取消'; }
      })
      .then(function () {
        statusEl.textContent = '';
        run.disabled = false;
        cancel.disabled = true;
        controller = null;
      });
  });

  cancel.addEventListener('click', function () {
    if (controller) { controller.abort(); }
  });
})();
</script>
</body>
</html>`;

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf-8");
}

function writeJSON(res: ServerResponse, status: number, value: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

export async function startWebServer(options: WebServerOptions): Promise<void> {
  const server = createServer(async (req, res) => {
    if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(HTML);
      return;
    }

    if (req.method === "POST" && req.url === "/api/run") {
      let body: {
        intent?: string;
        provider?: string;
        apiKey?: string;
        model?: string;
        baseURL?: string;
      };
      try {
        body = JSON.parse(await readBody(req)) as typeof body;
      } catch {
        writeJSON(res, 400, { error: "请求体不是合法 JSON" });
        return;
      }

      if (!body.intent || !body.apiKey || !body.provider) {
        writeJSON(res, 400, { error: "缺少 intent / apiKey / provider" });
        return;
      }
      if (body.provider !== "deepseek" && body.provider !== "openai" && body.provider !== "claude") {
        writeJSON(res, 400, { error: "未知 provider：" + body.provider });
        return;
      }

      const mcp = new Mac50gMCPClient({
        command: process.execPath,
        args: [options.serverEntry],
        env: { MAC50G_CONTROL_SOCKET: options.socketPath },
      });
      try {
        const provider = createProvider(body.provider as ProviderName, {
          apiKey: body.apiKey,
          model: body.model || undefined,
          baseURL: body.baseURL || undefined,
        });
        await mcp.connect();
        const result = await runAgent({
          provider,
          mcp,
          intent: body.intent,
          options: { settleMs: options.settleMs, maxIterations: options.maxIterations },
        });
        writeJSON(res, 200, result);
      } catch (error) {
        writeJSON(res, 500, {
          error: error instanceof Error ? error.message : String(error),
        });
      } finally {
        await mcp.close();
      }
      return;
    }

    writeJSON(res, 404, { error: "not found" });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", resolve);
  });
  // eslint-disable-next-line no-console
  console.log(`mac50g-agent 网页对话框：http://127.0.0.1:${options.port}`);
}
