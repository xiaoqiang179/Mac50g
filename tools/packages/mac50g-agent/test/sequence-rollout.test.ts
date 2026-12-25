import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startWebServer } from '../src/web.js';
import { countedFixture, operations } from './sequence-host.js';

test('会话锁定入口，拒绝后不降级，取消撤销确认，客户端不能选择版本或伪造批准', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'm50-release-'));
  const old = process.env.MAC50G_AGENT_LOG_DIR;
  process.env.MAC50G_AGENT_LOG_DIR = dir;
  t.after(async () => {
    if (old === undefined) delete process.env.MAC50G_AGENT_LOG_DIR;
    else process.env.MAC50G_AGENT_LOG_DIR = old;
    await rm(dir, { recursive: true, force: true });
  });
  const f = await countedFixture();
  let release = true, decisions = 0;
  const versions: string[] = [];
  const server = await startWebServer({
    webDist: dir, serverEntry: '', socketPath: '', port: 0, settleMs: 0, maxIterations: 2,
    sequenceRollout() { decisions++; return release; },
    createProvider: () => ({
      name: 'fake', async listModels() { return []; },
      async complete({ tools }) {
        const sequence = tools.some(t => t.name === 'execute_sequence');
        versions.push(sequence ? 'new' : 'old');
        if (!sequence) return { kind: 'final', text: 'no tool' };
        return { kind: 'tool_calls', calls: [{ id: 'submit', name: 'execute_sequence', arguments: { steps: operations } }] };
      },
    }),
    createMCPClient: () => ({ ...f.context.mcp, async close() {} }),
  });
  t.after(() => server.close());
  const post = (endpoint: string, data: object) => fetch(server.url + '/api/' + endpoint,
    { method: 'POST', body: JSON.stringify(data) });
  const start = (conversationId: string, extra = {}) => post('run', {
    intent: '输入 2 再加自身', conversationId, provider: 'deepseek', apiKey: 'test', ...extra,
  });
  for (const option of ['sequenceTrial', 'sequenceReview', 'sequenceRollout']) {
    assert.equal((await start('one', { [option]: true })).status, 400);
  }
  assert.equal(decisions, 0);
  for (const cancel of [false, true]) {
    const res = await start('one');
    release = false;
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
        if (event.type === 'done') assert.equal(event.result.verified, false);
        if (event.type !== 'confirmation') continue;
        seen++;
        assert.deepEqual(Object.keys(event).sort(), ['goals','id','intent','kind','operations','prints','type']);
        assert.equal(event.kind, 'sequence');
        assert.equal(f.log.at(-1)?.name, 'unlock_input');
        assert.equal((await start('two')).status, 409);
        const response = cancel ? await post('cancel', {}) : await post('confirm', { id: event.id, approved: false });
        assert.equal(response.status, 200);
        assert.equal((await post('confirm', { id: event.id, approved: true })).status, 409);
      }
    }
    assert.equal(seen, 1);
  }
  assert.equal(decisions, 1);
  await (await start('two')).text();
  assert.equal(decisions, 2);
  assert.deepEqual(versions, ['new','new','old']);
  assert.equal(f.count(), 0);
});
