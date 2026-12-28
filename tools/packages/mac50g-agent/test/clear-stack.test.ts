import assert from 'node:assert/strict';
import test from 'node:test';
import { clearStack, requestsClear } from '../src/clear-stack.js';
import type { MCPToolHandle } from '../src/mcp-client.js';
import { runAssistant } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startSequenceFixture } from '../src/web.js';

function device() {
  const stack = ['42', '73'];
  const writes: string[][] = [];
  const mcp: MCPToolHandle = {
    listTools: async () => [], close: async () => {},
    async callTool(name, args) {
      if (name === 'lock_input') return { token: 'local' };
      if (name === 'get_status') return { cpuIdle: true, keyboardPending: false, stackDepthValid: true, stackDepth: stack.length };
      if (name === 'read_display_text') return { available: true,
        text: 'RAD DEC RPN\n{HOME}\n1: 42\nF1: EDIT | F5: PURGE | F6: CLEAR' };
      if (name === 'read_stack') {
        const level = Number(args.level);
        return { available: !!stack.length, level, depth: stack.length, nibblesBase64: stack[level - 1] };
      }
      if (name === 'press_keys') {
        writes.push(args.keys as string[]);
        stack.length = 0;
        return { accepted: args.keys };
      }
      return { ok: true };
    },
  };
  return { stack, writes, mcp };
}

test('Clearing requires a standalone command and sends no keys after refusal, expiry, or a lower-level change', async () => {
  for (const text of ['请清空栈', '清空堆栈', '清栈', '清空栈', 'clear stack', 'clear the stack']) {
    assert.equal(requestsClear(text), true, text);
  }
  for (const text of ['不要清栈', '请清栈？', '清空栈会怎样', '我确认清空刚才那两层', '先清栈再计算', 'clear stack?', '/clear']) {
    assert.equal(requestsClear(text), false);
  }
  for (const mode of ['reject', 'expire', 'change']) {
    const { mcp, writes, stack } = device();
    const result = await clearStack(mcp, async request => {
      assert.equal(request.depth, 2);
      if (mode === 'change') stack[1] = '37';
      if (mode === 'expire') await new Promise(resolve => setTimeout(resolve, 20));
      return mode !== 'reject';
    }, undefined, mode === 'expire' ? 5 : 1000);
    assert.equal(result.verified, false);
    assert.deepEqual(writes, []);
  }
});

test('Standalone clearing verifies local approval each time without sequence review or a model', async () => {
  const { mcp, writes } = device();
  const unused = async (): Promise<never> => assert.fail('Stack clearing must stay local');
  const request = {
    intent: '清空栈', checkpoint: createCheckpoint(), openCalculator: async () => mcp,
    lookupHandbook: unused, provider: { name: 'fake', complete: unused, listModels: unused },
  };
  const denied = await runAssistant(request);
  assert.equal(denied.verified, false);
  assert.deepEqual(writes, []);
  const approved = await runAssistant({ ...request, async confirmClear(prompt) {
    assert.equal(prompt.depth, 2);
    return true;
  } });
  assert.equal(approved.verified, true);
  assert.deepEqual(writes, [['soft6']]);
  assert.deepEqual(request.checkpoint.snapshot().keys, ['soft6']);
});

test('Clearing requires one manual confirmation per ID and a depth recheck without model calls', async t => {
  // Keep simulated clear-stack logs out of the user's conversation directory.
  const old = process.env.MAC50G_AGENT_LOG_DIR;
  const directory = await mkdtemp(join(tmpdir(), 'mac50g-clear-'));
  process.env.MAC50G_AGENT_LOG_DIR = directory;
  t.after(async () => {
    if (old === undefined) delete process.env.MAC50G_AGENT_LOG_DIR;
    else process.env.MAC50G_AGENT_LOG_DIR = old;
    await rm(directory, { recursive: true, force: true });
  });
  const { mcp, writes } = device();
  const server = await startSequenceFixture({ port: 0, socketPath: '', serverEntry: '', webDist: '',
    maxIterations: 1, createMCPClient: () => mcp,
    createProvider: () => ({ name: 'test', listModels: async () => [], complete: async () => assert.fail() }),
  });
  const post = (path: string, data: unknown) => fetch(server.url + path, { method: 'POST', body: JSON.stringify(data) });
  try {
    const stream = await post('/api/run', { intent: '清空栈', provider: 'deepseek', apiKey: 'test' });
    const reader = stream.body!.getReader();
    const next = async () => JSON.parse(new TextDecoder().decode((await reader.read()).value).slice(6));
    const prompt = await next();
    assert.equal(prompt.type, 'confirmation');
    assert.equal((await post('/api/confirm', { id: 'wrong', approved: true })).status, 409);
    const request = { id: prompt.id, approved: true };
    // A valid ID cannot turn clearing into an ordinary sequence. Reject
    // Auto-run and preserve manual confirmation.
    assert.equal((await post('/api/confirm', { ...request, source: 'automatic' })).status, 409);
    assert.deepEqual(writes, []);
    assert.equal((await post('/api/confirm', request)).status, 200);
    assert.equal((await post('/api/confirm', request)).status, 409);
    const done = await next();
    assert.equal(done.result.verified, true);
    assert.deepEqual(writes, [['soft6']]);
    assert.deepEqual(done.result.keys, ['soft6']);
  } finally {
    await server.close();
  }
});

test('Clear replies use the requested language and verify both singular and plural depths', async () => {
  const unused = async (): Promise<never> => assert.fail('Clearing must stay local');
  for (const depth of [1, 2]) {
    const { stack, writes, mcp } = device();
    stack.length = depth;
    const request = { intent: 'clear stack', language: 'en' as const, openCalculator: async () => mcp,
      provider: { name: 'fake', listModels: unused, complete: unused }, lookupHandbook: unused };
    const denied = await runAssistant(request);
    assert.match(denied.answer, /declined.*No keys/);
    assert.deepEqual(writes, []);
    const approved = await runAssistant({ ...request, intent: '清空栈', confirmClear: async () => true });
    assert.equal(approved.answer, 'Cleared ' + (depth === 1 ? '1 level.' : '2 levels.') + ' Verified stack depth 0.');
    assert.equal(approved.verified, true);
    assert.equal((await runAssistant(request)).answer, 'The stack is already empty.');
    assert.match((await runAssistant({ ...request, language: 'zh-Hans' })).answer, /栈为空/);
    assert.deepEqual(writes, [['soft6']]);
  }
});

test('English clearing distinguishes a blocked send from a lost receipt and never exposes raw errors', async () => {
  for (const mode of ['status', 'off', 'depth', 'display', 'object', 'changed', 'expiry', 'transport', 'lost']) {
    const { stack, writes, mcp } = device();
    const forward = mcp.callTool;
    mcp.callTool = async (name, args, signal) => {
      if (name === 'get_status' && mode === 'status') return {};
      if (name === 'get_status' && mode === 'transport') throw Error('private-token');
      if (name === 'get_status' && (mode === 'off' || mode === 'depth')) {
        return { cpuIdle: true, keyboardPending: false, shutdown: mode === 'off', stackDepthValid: false };
      }
      if (mode === 'display' && name === 'read_display_text' || mode === 'object' && name === 'read_stack') return {};
      const data = await forward(name, args, signal);
      if (mode === 'lost' && name === 'press_keys') throw Error('private-token');
      return data;
    };
    const result = await clearStack(mcp, async () => {
      if (mode === 'changed') stack[1] = '99';
      if (mode === 'expiry') await new Promise(resolve => setTimeout(resolve, 20));
      return true;
    }, undefined, mode === 'expiry' ? 5 : 1000, 'en');
    assert.equal(result.verified, false);
    assert.doesNotMatch(result.answer, /private-token|\p{Script=Han}/u);
    if (mode === 'lost') {
      assert.match(result.answer, /Do not resend CLEAR/);
      assert.doesNotMatch(result.answer, /No keys/);
      assert.deepEqual(writes, [['soft6']]);
    } else {
      assert.match(result.answer, /[Nn]o keys|is off/);
      assert.deepEqual(writes, []);
    }
  }
});
