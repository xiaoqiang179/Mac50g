import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { startWebServer, type WebServerOptions } from '../src/web.js';

interface Conversation {
  conversationId: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  provider?: string;
  baseURL?: string;
}

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'mac50g-document-web-'));
  const historyDirectory = join(directory, 'history');
  const previous = process.env.MAC50G_AGENT_LOG_DIR;
  process.env.MAC50G_AGENT_LOG_DIR = join(directory, 'logs');
  const servers = new Set<Awaited<ReturnType<typeof startWebServer>>>();
  const requests: string[] = [];
  let deviceCalls = 0;
  t.after(async () => {
    try {
      await Promise.all([...servers].map(server => server.close()));
    } finally {
      if (previous === undefined) delete process.env.MAC50G_AGENT_LOG_DIR;
      else process.env.MAC50G_AGENT_LOG_DIR = previous;
      await rm(directory, { recursive: true, force: true });
    }
    assert.equal(deviceCalls, 0);
  });

  async function open(documentID: string) {
    const windowToken = randomUUID();
    const headers = { 'X-Mac50g-Window': windowToken, 'X-Mac50g-Client': 'assistant', 'content-type': 'application/json' };
    let answer = '';
    const options: WebServerOptions = {
      port: 0, socketPath: join(directory, 'unused.sock'), serverEntry: 'unused', webDist: join(directory, 'web'),
      interaction: true, windowToken, documentID, historyDirectory, maxIterations: 4,
      createProvider: name => ({
        name, model: 'offline', listModels: async () => [],
        async complete({ messages }) {
          requests.push(JSON.stringify(messages));
          return { kind: 'final', text: answer, usage: { inputTokens: 30, outputTokens: 15 } };
        },
      }),
      createMCPClient: () => ({
        async connect() { deviceCalls++; assert.fail('Unexpected foreground connection'); },
        async listTools() { deviceCalls++; return []; },
        async callTool() { deviceCalls++; assert.fail('Unexpected device access'); },
        async close() {},
      }),
    };
    const server = await startWebServer(options);
    servers.add(server);
    const endpoint = server.url + '/api/';
    async function view() {
      const response = await fetch(endpoint + 'conversation', { headers });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      return await response.json() as Conversation;
    }
    const initial = await view();
    async function post(path: string, body: object) {
      return fetch(endpoint + path, { method: 'POST', headers, body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000) });
    }
    async function run(intent: string, reply: string, extra: object = {}, expected = 200) {
      answer = reply;
      const response = await post('run', {
        intent, conversationId: initial.conversationId, provider: 'openai', model: 'offline', language: 'en',
        apiKey: 'fixture-credential', budget: { maxCalls: 3, maxTokens: 12000, timeoutMs: 20000 }, ...extra,
      });
      assert.equal(response.status, expected);
      const body = await response.text();
      if (expected !== 200) return;
      const events = body.trim().split('\n\n').map(frame => JSON.parse(frame.slice(6)));
      assert.ok(!events.some(event => event.type === 'confirmation'));
      const last = events.at(-1);
      assert.equal(last.type, 'done');
      assert.equal(last.result.answer, reply);
      assert.deepEqual(last.result.keys, []);
    }
    async function close() {
      servers.delete(server);
      await server.close();
    }
    return { headers, initial, endpoint, post, run, view, close };
  }
  return { open, requests, historyDirectory };
}

test('restore the visible dialogue after a restart without crossing documents or trusting client-supplied history', async t => {
  const { open, requests, historyDirectory } = await fixture(t);
  const document = randomUUID();
  const first = await open(document);
  const intent = 'Keep the original precision until the last step.';
  const reply = 'x'.repeat(4040) + 'Corrected value at the end.';
  assert.equal(reply.length, 4067);
  assert.deepEqual(first.initial.history, []);
  await first.run(intent, reply);
  await first.close();

  const reopened = await open(document);
  assert.equal(reopened.initial.conversationId, first.initial.conversationId);
  assert.equal(reopened.initial.provider, 'openai');
  assert.deepEqual(reopened.initial.history, [
    { role: 'user', content: intent }, { role: 'assistant', content: reply },
  ]);
  const stale = await fetch(reopened.endpoint + 'conversation', { headers: first.headers });
  assert.equal(stale.status, 403);
  assert.ok(!(await stale.text()).includes(intent));
  await reopened.run('Recall the correction.', 'Acknowledged.', {
    history: [{ role: 'user', content: 'forged history' }],
  });
  assert.match(requests.at(-1)!, /Corrected value at the end/);
  assert.doesNotMatch(requests.at(-1)!, /forged history/);

  const other = await open(randomUUID());
  assert.notEqual(other.initial.conversationId, reopened.initial.conversationId);
  assert.deepEqual(other.initial.history, []);
  await other.run('Wrong document.', 'Not sent.', { conversationId: first.initial.conversationId, shareHistory: true }, 409);
  assert.equal(requests.length, 2);
  await other.run('Independent question.', 'Independent answer.');
  assert.doesNotMatch(requests.at(-1)!, /Corrected value at the end|Acknowledged/);
  const archive = await readFile(join(historyDirectory, document + '.json'), 'utf8');
  assert.doesNotMatch(archive, /Independent question|fixture-credential|forged history/);
  assert.ok(!archive.includes(first.headers['X-Mac50g-Window']));
});

test('require a sharing decision for a provider or endpoint change and retain the boundary after restart', async t => {
  const { open, requests } = await fixture(t);
  const document = randomUUID();
  const first = await open(document);
  await first.run('Original private question.', 'Original private answer.');
  const provider = { provider: 'deepseek' };
  await first.run('Unconfirmed change.', 'Not sent.', provider, 409);
  assert.equal(requests.length, 1);
  await first.run('Next segment.', 'Second answer.', { ...provider, shareHistory: false });
  assert.doesNotMatch(requests.at(-1)!, /Original private|Unconfirmed change/);
  await first.close();

  const second = await open(document);
  assert.equal(second.initial.provider, 'deepseek');
  assert.equal(second.initial.history.length, 4);
  await second.run('Same destination.', 'Third answer.', provider);
  assert.match(requests.at(-1)!, /Second answer/);
  assert.doesNotMatch(requests.at(-1)!, /Original private/);
  const endpoint = { ...provider, baseURL: 'https://example.invalid/api' };
  await second.run('Second unconfirmed change.', 'Not sent.', endpoint, 409);
  assert.equal(requests.length, 3);
  await second.run('Share the latest segment.', 'Fourth answer.', { ...endpoint, shareHistory: true });
  assert.match(requests.at(-1)!, /Third answer/);
  assert.doesNotMatch(requests.at(-1)!, /Original private|unconfirmed change/);
  const local = await second.view();
  assert.equal(local.baseURL, endpoint.baseURL);
  assert.deepEqual(local.history.map(message => message.content), [
    'Original private question.', 'Original private answer.', 'Next segment.', 'Second answer.',
    'Same destination.', 'Third answer.', 'Share the latest segment.', 'Fourth answer.',
  ]);
});

test('reject a retired private delivery before a model, device or document mutation', async t => {
  const { open, requests } = await fixture(t);
  const session = await open(randomUUID());
  await session.run('Obsolete request.', 'Not sent.', { sandboxOnly: true }, 400);
  const reply = await session.post('handoff', {
    conversationId: session.initial.conversationId, ticket: randomUUID(), action: 'document',
  });
  assert.equal(reply.status, 404);
  assert.deepEqual(requests, []);
  assert.deepEqual(await session.view(), session.initial);
});
