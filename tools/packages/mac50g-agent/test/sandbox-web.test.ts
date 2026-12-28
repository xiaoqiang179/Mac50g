import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { emptyHandbook } from '../src/handbook-content.js';
import { startSequenceFixture, type WebServerOptions } from '../src/web.js';
import { PrivateROM } from './sandbox-fixture.js';

const previous = process.env.MAC50G_AGENT_LOG_DIR;
let logs: string;
before(async () => {
  logs = await mkdtemp(join(tmpdir(), 'mac50g-private-web-'));
  process.env.MAC50G_AGENT_LOG_DIR = logs;
});
after(async () => {
  if (previous === undefined) delete process.env.MAC50G_AGENT_LOG_DIR;
  else process.env.MAC50G_AGENT_LOG_DIR = previous;
  if (logs) await rm(logs, { recursive: true, force: true });
});

const options: WebServerOptions = {
  port: 0, socketPath: '', serverEntry: '', webDist: '', maxIterations: 5,
  createMCPClient: () => assert.fail('Unexpected foreground calculator'),
  createProvider: () => assert.fail('Unexpected provider access'),
};
const run = (url: string, fields: object) => fetch(url + '/api/run', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ provider: 'openai', apiKey: 'test', intent: 'Probe', language: 'en', sandboxOnly: true, ...fields }),
});

test('private mode cannot grant itself a host, target, connection, provider capability or isolated trial', async t => {
  const standalone = await startSequenceFixture(options);
  t.after(() => standalone.close());
  assert.deepEqual(await (await fetch(standalone.url + '/api/health')).json(), { ok: true });
  assert.equal((await run(standalone.url, {})).status, 400);
  const sandbox = new PrivateROM();
  await assert.rejects(startSequenceFixture({ ...options, sandbox, sequenceTrial: () => ({ revision: 'r', ready: true }) }));
  const { url, close } = await startSequenceFixture({ ...options, sandbox });
  t.after(close);
  assert.deepEqual(await (await fetch(url + '/api/health')).json(), { ok: true, sandbox: true });
  for (const fields of [{ sandboxOnly: 1 }, { sandbox: {} }, { sandboxSession: 'fake' }, { target: 'foreground' },
    { connection: 'crossed' }, { copy: true }, { deviceAccess: 'enabled' }, { conversationId: [] },
    { provider: 'deepseek', model: {} }]) {
    assert.equal((await run(url, fields)).status, 400);
  }
  assert.equal(sandbox.calls.length, 0);
});

test('the host owns the sandbox, keeps it through one chat, streams readbacks and retires it on switch and close', async () => {
  const sandbox = new PrivateROM();
  const { url, close } = await startSequenceFixture({
    ...options, sandbox, sandboxLookup: () => async () => ({ ...emptyHandbook(), references: [] }),
    createProvider: () => ({
      name: 'fake', listModels: async () => [],
      async complete({ messages, tools }) {
        assert(!tools.some(t => t.name === 'execute_sequence' || t.name === 'read_calculator'));
        const last = messages.at(-1)!;
        if (last.role === 'user') return { kind: 'tool_calls', calls: [{ id: 's', name: 'start_sandbox', arguments: {} }] };
        assert(last.role === 'tool_result' && Array.isArray(last.content) && last.content[0].type === 'text');
        const lastView = JSON.parse(last.content[0].text);
        return { kind: 'final', text: 'Observed ' + lastView.stack.levels[0].value + '.' };
      },
    }),
  });
  try {
    for (const conversationId of ['one', 'one', 'two']) {
      const reply = await run(url, { conversationId, debugLink: true });
      const sse = await reply.text();
      assert.equal(reply.status, 200);
      assert.doesNotMatch(sse, /paperID|instance|nibblesBase64|"confirmation"|socketPath/);
      const events = sse.trim().split('\n\n').map(line => JSON.parse(line.slice(6)));
      assert.equal(events[0].type, 'run_started');
      assert.equal(events.at(-1).type, 'done');
      const result = events.at(-1).result;
      assert.equal(result.status, 'readback');
      assert.equal(result.answerDelivered, true);
      assert.equal(result.answer, 'Observed 5.');
      assert(!result.verified && !result.handoff);
      assert.equal(result.sandbox.image.mediaType, 'image/png');
      assert.deepEqual(result.keys, []);
      assert.deepEqual(events.find(e => e.type === 'evidence').sandbox, result.sandbox);
    }
  } finally { await close(); }
  assert.deepEqual(sandbox.calls.map(c => c.action), ['start', 'start', 'close', 'start', 'close']);
  assert.deepEqual(sandbox.calls.map(c => c.task), [1, 2, 2, 1, 1]);
  const owners = sandbox.calls.map(c => c.conversation);
  assert.equal(owners[0], owners[1]);
  assert.equal(owners[1], owners[2]);
  assert.notEqual(owners[0], 'one');
  assert.notEqual(owners[0], owners[3]);
  assert.equal(owners[3], owners[4]);
});
