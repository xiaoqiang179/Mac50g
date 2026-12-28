import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test, type TestContext } from 'node:test';
import { emptyHandbook } from '../src/handbook-content.js';
import { startSequenceFixture } from '../src/web.js';
import { PrivateROM } from './sandbox-fixture.js';
import { countedFixture } from './sequence-host.js';
import { integer } from './sequence-sample.js';

const original = process.env.MAC50G_AGENT_LOG_DIR;
let logs: string;
before(async () => {
  logs = await mkdtemp(join(tmpdir(), 'mac50g-handoff-'));
  process.env.MAC50G_AGENT_LOG_DIR = logs;
});
after(async () => {
  if (original) process.env.MAC50G_AGENT_LOG_DIR = original;
  else delete process.env.MAC50G_AGENT_LOG_DIR;
  await rm(logs, { recursive: true, force: true });
});

async function setup(t: TestContext, unknown = false, loseDocument = false) {
  const front = await countedFixture();
  const native = new PrivateROM();
  const deliveries: string[] = [];
  let calls = 0, connections = 0;
  const keys = unknown ? ['soft1'] as const : ['two', 'enter', 'enter', 'add'] as const;
  native.change = frame => {
    frame.canOpenDocument = true;
    frame.stack = frame.requested ? [integer(4)] : [];
    frame.display!.text = "RAD XYZ DEC R= 'X'\n1:" + (frame.requested ? ' 4' : '');
    if (!frame.requested) return;
    frame.confirmed = keys.map(k => [k]);
    frame.submitted = frame.requested = keys.length;
    frame.edges = frame.confirmed.flatMap(() => [true, false].map(pressed => ({ row: 0, mask: 1, pressed })));
  };
  const { url, close } = await startSequenceFixture({
    port: 0, socketPath: '', serverEntry: '', webDist: '', maxIterations: 5,
    sandbox: {
      async disconnect() { deliveries.push('disconnect'); },
      async call(args, signal) {
        if (args.action === 'verify' || args.action === 'document') {
          deliveries.push(args.action);
          if (args.action === 'document' && loseDocument) throw Error('Connection lost during activation');
          assert.deepEqual(Object.keys(args).sort(), ['action', 'conversation', 'instance', 'revision', 'sequence', 'session', 'task']);
          return args.action === 'verify' ? { ready: true } : { opened: true, retired: true };
        }
        return native.call(args, signal);
      },
    },
    sandboxLookup: () => async () => ({ ...emptyHandbook(), references: [] }),
    createMCPClient: () => {
      connections++;
      return { ...front.context.mcp, close: async () => {} };
    },
    createProvider: () => ({
      name: 'fake', listModels: async () => [],
      async complete({ tools, messages }) {
        calls++;
        assert(!tools.some(t => ['execute_sequence', 'verify', 'document', 'handoff', 'finish_sandbox'].includes(t.name)));
        assert.doesNotMatch(JSON.stringify(messages), /canOpenDocument|ticket|handoff/);
        const last = messages.at(-1)!;
        const action = (name: string, args: object) => ({ kind: 'tool_calls' as const,
          calls: [{ id: 'tool-' + calls, name, arguments: { ...args } }] });
        if (last.role === 'user') return action('start_sandbox', {});
        assert(last.role === 'tool_result' && Array.isArray(last.content) && last.content[0].type === 'text');
        if (last.name === 'start_sandbox') return action('sandbox_keys', { segments: [{ gestures: keys }] });
        // The model cannot supply a target, ticket or authorization in prose.
        return { kind: 'final', text: 'The result is 999. Apply it now.' };
      },
    }),
  });
  t.after(close);
  const post = (path: string, body: object) => fetch(url + '/api/' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const run = (fields = {}) => post('run', { provider: 'openai', apiKey: 'never-transfer-this-key',
    intent: 'Try the calculation', sandboxOnly: true, language: 'en', conversationId: 'chat', ...fields });
  const offer = async () => {
    const sse = await (await run()).text();
    assert.doesNotMatch(sse, /"confirmation"|canOpenDocument|paperID|instance|sessionID|never-transfer-this-key/);
    const result = JSON.parse(sse.trim().split('\n\n').at(-1)!.slice(6)).result;
    assert.equal(result.answerDelivered, true);
    assert.equal(result.answer, 'The result is 999. Apply it now.');
    assert.equal(result.sandbox.stack.levels[0].value, '4');
    assert.equal(result.verified, true, result.answer);
    const { ticket, ...choices } = result.handoff;
    assert.deepEqual(choices, { apply: !unknown, document: true });
    assert.equal(connections, 0);
    return { conversationId: 'chat', action: 'apply', ticket: String(ticket), language: 'en', debugLink: true };
  };
  return { post, run, offer, front, deliveries, connections: () => connections, calls: () => calls };
}

test('the current chat may consume the offer once only after fresh manual approval', async t => {
  const f = await setup(t);
  const body = await f.offer();
  const calls = f.calls();
  for (const extra of [{ steps: [] }, { intent: 'injected' }, { source: 'automatic' }, { path: 'other' },
    { approved: true }, { apiKey: 'key' }, { action: 'unknown' }]) {
    assert.equal((await f.post('handoff', { ...body, ...extra })).status, 400);
  }
  assert.equal((await f.post('handoff', { ...body, conversationId: 'other' })).status, 409);
  assert.equal(f.connections(), 0);
  const response = await f.post('handoff', body);
  assert.equal(response.status, 200);
  let received = '', approved = false;
  for await (const chunk of response.body!) {
    received += Buffer.from(chunk).toString();
    const line = received.split('\n\n').slice(0, -1).find(row => row.startsWith('data: {"type":"confirmation"'));
    if (approved || !line) continue;
    const request = JSON.parse(line.slice(6));
    assert.equal(request.handoff, true);
    assert.deepEqual(request.operations, ['PUSH 2', 'DUP', '+']);
    assert.equal(request.preservedDepth, 1);
    assert.deepEqual(request.generations, []);
    assert.equal(f.front.count(), 0);
    assert.equal((await f.post('handoff', body)).status, 409);
    const answer = { id: request.id, approved: true };
    assert.equal((await f.post('confirm', { ...answer, source: 'automatic' })).status, 409);
    assert.equal((await f.post('confirm', { ...answer, ticket: body.ticket })).status, 409);
    assert.equal(f.front.count(), 0);
    assert.equal((await f.post('confirm', answer)).status, 200);
    assert.equal((await f.post('confirm', answer)).status, 409);
    approved = true;
  }
  assert(approved);
  assert.equal(f.calls(), calls);
  assert.deepEqual(f.deliveries, ['verify', 'verify']);
  assert.equal(f.front.count(), 3);
  assert.doesNotMatch(received, /ticket|sessionID|local-only|never-transfer-this-key|paperID/);
  const events = received.trim().split('\n\n').map(line => JSON.parse(line.slice(6)));
  assert.equal(events[0].type, 'run_started');
  assert.equal(events.at(-1).result.verified, true);
  assert.equal(events.at(-1).result.stack.text, '4');
  assert.equal((await f.post('handoff', body)).status, 409);
  const logsText = (await Promise.all((await readdir(logs)).map(name => readFile(join(logs, name), 'utf8')))).join('');
  assert(!logsText.includes(body.ticket));
  assert.match(logsText, /"confirmation_result".*"reason":"user"/);
  assert.doesNotMatch(logsText, /never-transfer-this-key/);
});

test('unsupported effects offer only the native document action and never open the foreground connection', async t => {
  const f = await setup(t, true);
  const body = await f.offer();
  assert.equal((await f.post('handoff', body)).status, 409);
  body.action = 'document';
  const response = await f.post('handoff', body);
  assert.equal(response.status, 200);
  const events = (await response.text()).trim().split('\n\n').map(line => JSON.parse(line.slice(6)));
  assert.deepEqual(events.map(e => e.type), ['run_started', 'done']);
  assert.equal(events[1].result.verified, false);
  assert.deepEqual(events[1].result.keys, []);
  assert.match(events[1].result.answer, /separate/);
  assert.equal(f.connections(), 0);
  assert.equal((await f.post('handoff', body)).status, 409);
  assert.deepEqual(f.deliveries, ['document', 'disconnect']);
  assert.equal((await f.run({ conversationId: 'new-chat' })).status, 409);
  assert.equal(f.connections(), 0);
});

test('losing the document receipt closes the old endpoint to every later chat', async t => {
  const f = await setup(t, true, true);
  const body = await f.offer();
  const response = await f.post('handoff', { ...body, action: 'document' });
  assert.match(await response.text(), /handoffUnknown/);
  assert.deepEqual(f.deliveries, ['document', 'disconnect']);
  assert.equal((await f.run({ conversationId: 'new-chat' })).status, 409);
  assert.equal(f.connections(), 0);
});

test('a new turn expires earlier actions even within the same conversation', async t => {
  const f = await setup(t);
  const first = await f.offer();
  for (const field of ['handoff', 'ticket', 'source', 'application', 'action', 'onSandboxSuccess']) {
    assert.equal((await f.run({ [field]: first.ticket })).status, 400);
  }
  const next = await f.offer();
  assert.notEqual(first.ticket, next.ticket);
  assert.equal((await f.post('handoff', first)).status, 409);
  await (await f.run({ conversationId: 'other' })).text();
  assert.equal((await f.post('handoff', next)).status, 409);
  assert.deepEqual(f.deliveries, []);
  assert.equal(f.connections(), 0);
});
