#!/usr/bin/env node
import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { defaultDb, search } from './query.mjs';

// Choose the database at launch. Browser requests cannot select other local files.
const { values } = parseArgs({ options: {
  port: { type: 'string', default: '5077' }, db: { type: 'string', default: defaultDb },
} });
if (!/^[1-9]\d{0,4}$/.test(values.port) || Number(values.port) > 65535) {
  throw new Error('--port must be an integer between 1 and 65535');
}
const port = Number(values.port);
const hosts = new Set(['127.0.0.1:' + port, 'localhost:' + port]);
if (port === 80) hosts.add('127.0.0.1').add('localhost');
const db = new DatabaseSync(values.db, { readOnly: true });
const image = db.prepare("SELECT data FROM images WHERE id=? AND mime='image/png'");

// Serve only fixed resources. Keep URL paths and query parameters out of filesystem paths.
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
]);
const manuals = new Map([
  ['/pdf/u', 'hp50g-users-guide-en.pdf'],
  ['/pdf/a', 'hp50g-advanced-users-reference-en.pdf'],
]);

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(data);
}

async function sendPdf(res, name, range) {
  const file = join(import.meta.dirname, '../../../reference', name);
  const { size } = await stat(file);
  // PDF navigation uses byte ranges. Avoid resending the entire manual for each page change.
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  let start = 0, end = size - 1;
  if (match) {
    start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    if (match[1] && match[2]) end = Math.min(end, Number(match[2]));
  }
  res.setHeader('Accept-Ranges', 'bytes');
  if (start > end) {
    res.setHeader('Content-Range', 'bytes */' + size);
    return json(res, 416, { error: '请求范围超出手册长度' });
  }
  if (match) res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  res.writeHead(match ? 206 : 200, { 'Content-Type': 'application/pdf', 'Content-Length': end - start + 1 });
  await pipeline(createReadStream(file, { start, end }), res);
}

async function runSearch(res, params) {
  const query = params.get('q')?.trim();
  const mode = params.get('mode') ?? 'hybrid';
  const top = params.get('top') ?? '10';
  if (!query || query.length > 512) return json(res, 400, { error: '请输入 1 到 512 个字符的查询' });
  if (!['hybrid', 'text', 'vector'].includes(mode)) return json(res, 400, { error: '检索模式无效' });
  if (!/^[1-9]\d?$/.test(top) || Number(top) > 50) return json(res, 400, { error: '结果数须为 1 到 50 的整数' });

  // Cancel outstanding local encoding when the user changes the query or closes the viewer.
  const controller = new AbortController();
  res.once('close', () => { if (!res.writableFinished) controller.abort(); });
  const result = await search(db, query, mode, Number(top), controller.signal);
  if (!res.destroyed) json(res, 200, result);
}

const server = createServer(async (req, res) => {
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const { host, origin } = req.headers;
  const path = req.url.split('?', 1)[0];
  // Allow links to the home page but restrict searches, manuals and images to the same origin.
  const entry = req.method === 'GET' && path === '/' && req.headers['sec-fetch-mode'] === 'navigate'
    && (!req.headers['sec-fetch-dest'] || req.headers['sec-fetch-dest'] === 'document');
  const foreign = (origin && origin !== 'http://' + host) ||
    ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site']);
  // Loopback alone cannot prevent DNS rebinding. Validate both the request host and origin.
  if (!hosts.has(host) || (foreign && !entry)) {
    return json(res, 403, { error: '仅允许本机同源访问' });
  }
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return json(res, 405, { error: '仅支持 GET' });
  }
  try {
    if (path === '/api/search') return await runSearch(res, new URL(req.url, 'http://' + host).searchParams);
    if (manuals.has(path)) return await sendPdf(res, manuals.get(path), req.headers.range);
    if (assets.has(path)) {
      const [name, type] = assets.get(path);
      const data = await readFile(join(import.meta.dirname, 'viewer', name));
      res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
      return res.end(data);
    }
    const id = /^\/image\/([a-f0-9]{64})$/i.exec(path)?.[1];
    const row = id && image.get(id.toLowerCase());
    if (!row) return json(res, 404, { error: '资源不存在' });
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' });
    res.end(row.data);
  } catch (error) {
    if (res.destroyed || res.headersSent) return;
    if (error.code === 'ENOENT') return json(res, 404, { error: '本地资源不存在' });
    json(res, 500, { error: '本地手册读取或检索失败' });
  }
});

server.listen(port, '127.0.0.1', () => console.log(`http://127.0.0.1:${port}/`));
