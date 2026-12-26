import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startWebServer } from '../src/web.js';
import { claimFor, countedFixture, operations } from './sequence-host.js';

async function readTraces(dir: string, approvals: string[]) {
  return Promise.all((await readdir(dir)).filter(file => file.endsWith('.jsonl')).map(async file => {
    const text = await readFile(join(dir, file), 'utf8');
    for (const id of approvals) assert.equal(text.includes(id), false);
    return text.trim().split('\n').map(line => JSON.parse(line));
  }));
}

test('Require sequence review, revoke on cancellation, and reject fallback, client routing, and forged approvals', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'm50-release-'));
  const old = process.env.MAC50G_AGENT_LOG_DIR;
  process.env.MAC50G_AGENT_LOG_DIR = dir;
  t.after(async () => {
    if (old === undefined) delete process.env.MAC50G_AGENT_LOG_DIR;
    else process.env.MAC50G_AGENT_LOG_DIR = old;
    await rm(dir, { recursive: true, force: true });
  });
  const f = await countedFixture();
  const steps = [{ cmd: 'RAND' }, { cmd: 'RAND' }, { cmd: 'PR1' }];
  let requests = 0;
  const server = await startWebServer({
    webDist: dir, serverEntry: '', socketPath: '', port: 0, maxIterations: 2,
    createProvider: () => ({
      name: 'fake', async listModels() { return []; },
      async complete({ tools }) {
        requests++;
        assert.deepEqual(tools.map(t => t.name).sort(), ['ask_user', 'execute_sequence', 'pause_request', 'read_calculator', 'read_recap']);
        return { kind: 'tool_calls', calls: [{ id: 'submit', name: 'execute_sequence', arguments: { steps } }] };
      },
    }),
    createMCPClient: () => ({ ...f.context.mcp, async close() {} }),
  });
  t.after(() => server.close());
  const post = (endpoint: string, data: object) => fetch(server.url + '/api/' + endpoint,
    { method: 'POST', body: JSON.stringify(data) });
  const start = (conversationId: string, extra = {}) => post('run', {
    intent: '来两个随机数，打印第二个', conversationId, provider: 'deepseek', apiKey: 'test', ...extra,
  });
  for (const option of ['sequenceTrial', 'sequenceReview', 'sequenceRollout', 'executor']) {
    assert.equal((await start('one', { [option]: true })).status, 400);
  }
  assert.equal((await start('one', { approvalMode: 'automatic' })).status, 400);
  assert.equal((await start('one', { autoApprove: true })).status, 400);
  assert.equal(requests, 0);
  const linked: string[] = [];
  const approvals: string[] = [];
  for (const [conversation, cancel] of [['one', false], ['one', true], ['two', false]] as const) {
    // A forged empty list or stack depth cannot override the host's projection or skip approval.
    const res = await start(conversation, { debugLink: true, preservedDepth: 0, generations: [], prints: [] });
    assert.equal(res.status, 200);
    let seen = 0, buffer = '';
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const frames = (buffer + value).split('\n\n');
      buffer = frames.pop()!;
      for (const frame of frames) {
        const event = JSON.parse(frame.slice(6));
        if (event.type === 'run_started') {
          assert.deepEqual(Object.keys(event).sort(), ['runId', 'type']);
          linked.push(event.runId);
        }
        if (event.type === 'done') assert.equal(event.result.verified, false);
        if (event.type !== 'confirmation') continue;
        approvals.push(event.id);
        seen++;
        assert.deepEqual(Object.keys(event).sort(),
          ['generations', 'goals', 'id', 'intent', 'kind', 'operations', 'preservedDepth', 'prints', 'type']);
        assert.deepEqual(event.operations, ['RAND', 'RAND', 'PR1']);
        assert.deepEqual(event.generations, ['RAND()#1', 'RAND()#2']);
        assert.deepEqual(event.goals, ['RAND()#2', 'RAND()#1']);
        assert.deepEqual(event.prints, ['RAND()#2']);
        assert.equal(event.preservedDepth, 1);
        assert.equal(event.kind, 'sequence');
        assert.equal(f.log.at(-1)?.name, 'unlock_input');
        assert.equal((await start('two')).status, 409);
        // Invalid replies cannot consume this ID or prevent a subsequent refusal or cancellation.
        for (const invalid of [
          { source: 'user' }, { source: 'unknown' }, { source: null }, { source: 'automatic', approved: false },
          { source: 'automatic', extra: true }, { extra: true },
        ]) {
          assert.equal((await post('confirm', { id: event.id, approved: true, ...invalid })).status, 409);
        }
        const response = cancel ? await post('cancel', {}) : await post('confirm', { id: event.id, approved: false });
        assert.equal(response.status, 200);
        assert.equal((await post('confirm', { id: event.id, approved: true })).status, 409);
        assert.equal((await post('confirm', { id: event.id, approved: true, source: 'automatic' })).status, 409);
      }
    }
    assert.equal(seen, 1);
  }
  assert.equal(requests, 3);
  assert.equal(f.count(), 0);
  assert.equal(new Set(linked).size, 3);
  assert.equal(new Set(approvals).size, 3);
  const traces = await readTraces(dir, approvals);
  const runs = linked.map(id => traces.find(rows => rows[0].runId === id)!);
  assert.equal(traces.length, 3);
  assert.ok(runs.every(rows => rows[0].executor === 'sequence'));
  assert.deepEqual(runs.map(rows => rows[0].turnId), [1, 2, 1]);
  assert.equal(runs[0][0].conversationId, runs[1][0].conversationId);
  assert.notEqual(runs[0][0].conversationId, 'one');
  assert.notEqual(runs[2][0].conversationId, runs[1][0].conversationId);
  assert.match(runs[2][0].agentBuild, /^[a-f0-9]{12}$/);
  assert.deepEqual(runs.map(rows => rows.find(e => e.type === 'confirmation_result')?.status),
    ['declined', 'cancelled', 'declined']);
});

test('Switching from Auto-run to manual review keeps each initial and supplemental approval distinct and single-use', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'm50-supplement-'));
  const old = process.env.MAC50G_AGENT_LOG_DIR;
  process.env.MAC50G_AGENT_LOG_DIR = dir;
  t.after(async () => {
    if (old === undefined) delete process.env.MAC50G_AGENT_LOG_DIR;
    else process.env.MAC50G_AGENT_LOG_DIR = old;
    await rm(dir, { recursive: true, force: true });
  });
  const f = await countedFixture();
  // Continue from the previous final stack. Switching to manual review must
  // discard the first turn's automatic approval.
  f.frames.push(f.raw(2, 4, 7), f.raw(2, 2, 4, 7), f.raw(4, 4, 7));
  const gap = claimFor(['2']);
  gap.checks.push({ requirement: '自加', status: 'missing', evidence: [], finding: '尚未自加。' });
  const calls = [
    { name: 'execute_sequence', arguments: { steps: operations.slice(0, 1) } },
    { name: 'finish_task', arguments: { ...gap, requestSupplement: true } },
    { name: 'execute_sequence', arguments: { steps: operations.slice(1) } },
    { name: 'finish_task', arguments: claimFor(['4']) },
  ];
  const server = await startWebServer({
    webDist: dir, serverEntry: '', socketPath: '', port: 0, maxIterations: 4,
    createProvider: () => {
      let n = 0;
      return { name: 'fake', async listModels() { return []; },
        async complete() { return { kind: 'tool_calls', calls: [{ id: String(n), ...calls[n++] }] }; } };
    },
    createMCPClient: () => ({ ...f.context.mcp, async close() {} }),
  });
  t.after(() => server.close());
  const post = (name: string, body: object) => fetch(server.url + '/api/' + name, { method: 'POST', body: JSON.stringify(body) });
  const ids: string[] = [];
  for (const source of ['automatic', 'user']) {
    const confirm = (id: string) => post('confirm', { id, approved: true, ...(source === 'automatic' && { source }) });
    const before = f.count();
    const res = await post('run', { intent: '输入 2 再自加', conversationId: 'second', provider: 'deepseek', apiKey: 'test' });
    assert.equal(res.status, 200);
    let buffer = '', complete = false, seen = 0;
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      const frames = (buffer + value).split('\n\n');
      buffer = frames.pop()!;
      for (const frame of frames) {
        const event = JSON.parse(frame.slice(6));
        if (event.type === 'confirmation') {
          assert.equal(event.kind, 'sequence');
          assert.equal(f.count(), before + seen);
          assert.deepEqual(event.operations, seen ? ['DUP', '+'] : ['PUSH 2']);
          assert.equal(event.completedSteps, seen ? 1 : undefined);
          if (ids.length) assert.equal((await confirm(ids.at(-1)!)).status, 409);
          ids.push(event.id);
          seen++;
          assert.equal((await confirm(event.id)).status, 200);
        }
        if (event.type === 'done') {
          assert.equal(event.result.answer, '4');
          assert.equal(event.result.completion, 'complete');
          complete = true;
        }
      }
    }
    assert.equal(complete, true);
    assert.equal(seen, 2);
    assert.equal((await confirm(ids.at(-1)!)).status, 409);
    assert.equal(f.count(), before + 3);
  }
  assert.equal(new Set(ids).size, 4);
  const runs = (await readTraces(dir, ids)).sort((a, b) => a[0].turnId - b[0].turnId);
  assert.deepEqual(runs.map(rows => rows[0].turnId), [1, 2]);
  assert.equal(runs[0][0].conversationId, runs[1][0].conversationId);
  assert.deepEqual(runs.map(rows => rows.filter(e => e.type === 'confirmation_result').map(e => [e.status, e.reason])),
    [[['approved', 'automatic'], ['approved', 'automatic']], [['approved', 'user'], ['approved', 'user']]]);
});
