import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { compatibleDigest, DIMENSIONS, manualEmbedding } from '../src/manual-embedding.js';

const oldDigest = '8b752ab34efb5f17a84567801ec213e5d2c2da504b5501775cec3588258cc13d';
const digest = '189b49bd611bfe97dc070d280a20698f3937e220d41beacfaa56198a015a2716';
const other = 'f'.repeat(64);
const model = 'qwen3-embedding:0.6b';
const tags = { models: [{ name: model, digest }] };

function offline(t: TestContext, respond: typeof fetch) {
  const saved = process.env.OLLAMA_HOST;
  delete process.env.OLLAMA_HOST;
  t.after(() => {
    if (saved === undefined) delete process.env.OLLAMA_HOST;
    else process.env.OLLAMA_HOST = saved;
  });
  return t.mock.method(globalThis, 'fetch', respond);
}

test('同权重的两个摘要兼容，多个库只发送一次已规范化的查询，保留 Float32 精度', async t => {
  assert.ok(compatibleDigest(oldDigest, digest));
  assert.ok(compatibleDigest(digest, oldDigest));
  assert.ok(compatibleDigest(other, other));
  assert.ok(!compatibleDigest(other, digest));
  const values = Array.from({ length: 1024 }, (_, i) => (i - 1) / 3000);
  const replies = [tags, { embeddings: [values] }];
  const http = offline(t, async () => Response.json(replies.shift()));
  const result = await manualEmbedding('求 x^2\n积分', [other, oldDigest, oldDigest]);
  assert.equal(result?.digest, digest);
  assert.deepEqual(result?.vector, Float32Array.from(values));
  const calls = http.mock.calls.map(call => call.arguments);
  assert.deepEqual(calls.map(([url, init]) => [String(url), init?.method, init?.redirect]), [
    ['http://127.0.0.1:11434/api/tags', 'GET', 'error'],
    ['http://127.0.0.1:11434/api/embed', 'POST', 'error'],
  ]);
  assert.deepEqual(JSON.parse(String(calls[1][1]?.body)), {
    model, dimensions: 1024, truncate: false,
    input: ['Instruct: Retrieve HP 50g manual passages that explain the requested operation.\nQuery: 求 x^2\n积分'],
  });
});

test('拒绝非本机、带凭据或附加路径的地址，无索引或模型不兼容时不发送查询', async t => {
  const http = offline(t, async () => Response.json(tags));
  assert.equal(await manualEmbedding('query', []), undefined);
  for (const host of ['https://example.com', 'http://a@localhost', 'http://127.0.0.1/a',
    'localhost?query', 'localhost#fragment', 'ftp://localhost', 'localhost:99999']) {
    process.env.OLLAMA_HOST = host;
    assert.equal(await manualEmbedding('query', [digest]), undefined);
  }
  assert.equal(http.mock.callCount(), 0);
  for (const host of ['localhost:11434', 'https://[::1]:1234/']) {
    process.env.OLLAMA_HOST = host;
    assert.equal(await manualEmbedding('query', [other]), undefined);
  }
  assert.deepEqual(http.mock.calls.map(call => String(call.arguments[0])), [
    'http://localhost:11434/api/tags', 'https://[::1]:1234/api/tags',
  ]);
});

test('连接失败、HTTP 异常、损坏的响应或无效向量均退回关键词检索', async t => {
  const zero = Array(DIMENSIONS).fill(0);
  const invalid = [[], [[1]], [zero], [zero, zero], [[...zero.slice(1), '1']], [[...zero.slice(1), 1e100]]];
  const http = offline(t, async () => { throw new Error('离线'); });
  assert.equal(await manualEmbedding('query', [digest]), undefined);
  for (const reply of [new Response(null, { status: 503 }), new Response('{'), Response.json({ models: [] })]) {
    http.mock.mockImplementation(async () => reply);
    assert.equal(await manualEmbedding('query', [digest]), undefined);
  }
  for (const embeddings of invalid) {
    http.mock.mockImplementation(async url =>
      Response.json(String(url).endsWith('/tags') ? tags : { embeddings }));
    assert.equal(await manualEmbedding('query', [digest]), undefined);
  }
});

test('外部取消优先于检索降级，在启动前和向量请求中均生效', async t => {
  const controller = new AbortController();
  const http = offline(t, async (url, init) => {
    if (String(url).endsWith('/tags')) return Response.json(tags);
    controller.abort();
    init?.signal?.throwIfAborted();
    return Response.json({});
  });
  await assert.rejects(manualEmbedding('query', [digest], AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(http.mock.callCount(), 0);
  await assert.rejects(manualEmbedding('query', [digest], controller.signal), { name: 'AbortError' });
  assert.equal(http.mock.callCount(), 2);
  assert.ok(http.mock.calls[1].arguments[1]?.signal?.aborted);
});
