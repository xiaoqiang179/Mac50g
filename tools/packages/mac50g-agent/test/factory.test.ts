import assert from "node:assert/strict";
import { test } from "node:test";

import { createProvider } from "../src/providers/factory.js";

test("createProvider supports deepseek, openai, and claude", () => {
  assert.equal(createProvider("deepseek", { apiKey: "x" }).name, "deepseek");
  assert.equal(createProvider("openai", { apiKey: "x" }).name, "openai");
  assert.equal(createProvider("claude", { apiKey: "x" }).name, "claude");
});

test("A failed model list preserves the HTTP status without copying provider text into a host diagnostic", async () => {
  const provider = createProvider("openai", {
    apiKey: "mock", fetch: async () => new Response("private body", { status: 403 }),
  });
  await assert.rejects(provider.listModels(), { status: 403, message: "Could not load the model list (HTTP 403)." });
});

test('Discovery keeps the provider complete order and explicit protocols work at any endpoint', async () => {
  const baseURL = 'https://api.openai.com/v1';
  const requests: Request[] = [];
  const provider = createProvider('openai', { apiKey: 'fixture', baseURL,
    async fetch(input, init) {
      requests.push(new Request(input, init));
      if (requests.length === 1) throw new TypeError('fetch failed');
      if (requests.length === 2) return Response.json({
        data: [{ id: 'gpt-6.1-terra' }, { id: 'gpt-5' }, { id: 'custom-model' }], last_id: 'custom-model', has_more: true,
      });
      return Response.json({ data: [{ id: 'gpt-5.4-mini' }, { id: 'gpt-6.1-terra' }] });
    },
  });
  assert.equal(provider.protocol, 'responses');
  assert.equal(provider.model, 'gpt-5.4-mini');
  assert.deepEqual(await provider.discoverModels!(), {
    models: ['gpt-6.1-terra', 'gpt-5', 'custom-model', 'gpt-5.4-mini'], unavailable: [],
    capabilities: Object.fromEntries(['gpt-6.1-terra', 'gpt-5', 'custom-model', 'gpt-5.4-mini']
      .map(id => [id, { source: 'unknown' }])),
  });
  assert.deepEqual(requests.map(r => r.url), [baseURL + '/models', baseURL + '/models', baseURL + '/models?after=custom-model']);
  assert.ok(requests.every(r => r.method === 'GET' && r.redirect === 'error' && r.headers.get('authorization') === 'Bearer fixture'));
  assert.equal(createProvider('openai', { apiKey: 'test', baseURL, model: 'new-model' }).model, 'new-model');
  const proxy = { apiKey: 'test', baseURL: 'https://proxy.invalid/v1' };
  assert.equal(createProvider('openai', { ...proxy, model: 'gpt-5-mini' }).protocol, 'chat');
  for (const protocol of ['responses', 'chat', 'messages'] as const) {
    assert.equal(createProvider('openai', { ...proxy, protocol, model: 'future-v1' }).protocol, protocol);
  }
  assert.equal(createProvider('deepseek', proxy).protocol, 'chat');
  assert.equal(createProvider('claude', proxy).protocol, 'messages');
});

test('Discovery bounds retries, rejects invalid responses and never replays an HTTP error', async () => {
  for (const [failure, expected, attempts] of [
    [() => Response.json({ error: 'private' }, { status: 401 }), { status: 401 }, 1],
    [() => Response.json({ data: 'private' }), { code: 'modelsInvalid' }, 1],
    [() => new Response('private'), { code: 'modelsInvalid' }, 1],
    [() => { throw new TypeError('private'); }, { code: 'modelsNetwork' }, 2],
    [() => Response.json({ data: [], last_id: 'repeat', has_more: true }), { code: 'modelsInvalid' }, 2],
  ] as const) {
    let sent = 0;
    const provider = createProvider('openai', { apiKey: 'fixture',
      async fetch(_url, init) {
        assert.ok(init?.signal);
        sent++;
        return failure();
      },
    });
    await assert.rejects(provider.listModels(), expected);
    assert.equal(sent, attempts);
  }
});

test('Abandoning the model picker cancels the old request without resending its key', async () => {
  const controller = new AbortController();
  let attempts = 0;
  const provider = createProvider('deepseek', { apiKey: 'fixture',
    async fetch() {
      attempts++;
      return new Promise<Response>(() => {});
    },
  });
  const request = provider.discoverModels!(controller.signal);
  controller.abort();
  await assert.rejects(request, { name: 'AbortError' });
  assert.equal(attempts, 1);
});

test('One deadline bounds every discovery page even when the transport ignores cancellation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const provider = createProvider('openai', { apiKey: 'fixture',
    async fetch() { return new Promise<Response>(() => {}); },
  });
  const request = provider.discoverModels!();
  t.mock.timers.tick(15_000);
  await assert.rejects(request, { code: 'modelsTimeout' });
});
