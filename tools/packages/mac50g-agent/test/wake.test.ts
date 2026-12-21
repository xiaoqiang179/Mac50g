import assert from 'node:assert/strict';
import test from 'node:test';
import { RunStopped } from '../src/abort.js';
import { runAssistant } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import { createExecution } from '../src/execution.js';
import type { Status } from '../src/key-readback.js';
import type { MCPToolHandle } from '../src/mcp-client.js';
import { entryKeys } from '../src/rpn-entry.js';
import { readBack } from '../src/verify.js';

const unused = async (): Promise<never> => assert.fail('不访问模型或手册');
const provider = { name: 'unused', listModels: unused, complete: unused };
const print = entryKeys('PR1');

async function fixture(fault = '', initial: Status = {}) {
  const checkpoint = createCheckpoint();
  const abort = new AbortController();
  const writes: string[][] = [];
  let off = false;
  let locked = false;
  let polls = 0;
  let paper = '';
  const host: MCPToolHandle = {
    close: async () => {},
    listTools: async () => ['get_status', 'read_display_text', 'read_stack', 'read_printer', 'press_keys']
      .map(name => ({ name })),
    async callTool(name, args) {
      const sent = writes.length > 0;
      switch (name) {
        case 'lock_input': locked = true; return { token: 'lease' };
        case 'unlock_input': locked = false; return {};
        case 'cancel': return {};
        case 'get_status': {
          if (sent && ++polls > (fault === 'slow' ? 2 : 0) && fault !== 'dark') off = false;
          return { shutdown: off, inputLocked: locked && !(sent && fault === 'unlock'), romLoaded: true,
            cpuIdle: true, keyboardPending: false, heldKeys: [], stackDepthValid: true,
            stackDepth: sent && fault === 'depth' ? 2 : 1, ...(!sent && locked ? initial : {}) };
        }
        case 'read_display_text':
          if (off) return { available: false, text: '', mainRegionUnrecognizedRatio: 1 };
          return { available: true, text: sent && fault === 'dialog' ? '[未识别]' :
            "RAD DEC R= 'X'\n{HOME}\n1: 42\nF1: EDIT | F2: VIEW | F5: PURGE | F6: CLEAR" };
        case 'read_stack':
          if (locked && fault === 'unknown') return { available: false };
          return { available: true, depth: 1, objectType: 'integer', text: '42',
            nibblesBase64: sent && fault === 'replace' ? 'Ag==' : 'AQ==' };
        case 'read_printer': return { available: true, bytes: paper ? 4 : 0, text: paper };
        case 'press_keys':
          assert.ok(locked);
          writes.push(args.keys as string[]);
          if (!sent) {
            assert.deepEqual(args.keys, ['on']);
            if (fault === 'lost') throw new Error('模拟丢失回执');
            if (fault === 'cancel') abort.abort();
            if (fault === 'empty') return { accepted: [] };
          } else {
            assert.deepEqual(args.keys, print);
            paper = '42';
          }
          return { accepted: args.keys };
        default: assert.fail(name);
      }
    },
  };
  checkpoint.begin('查看栈顶');
  await readBack(checkpoint.wrap(host), 0);
  checkpoint.finish(true);
  off = true;
  return {
    writes, checkpoint, locked: () => locked,
    request: (intent = '打印对象 #1') => runAssistant({
      provider, checkpoint, intent, signal: abort.signal, openCalculator: async () => host, options: { settleMs: 0 },
    }),
    async plan(intent = '打印栈顶') {
      locked = true;
      checkpoint.begin(intent);
      const mcp = checkpoint.wrap(host);
      const execution = createExecution({ mcp, provider, checkpoint, intent, options: { settleMs: 0 } },
        await mcp.listTools(), []);
      await execution.execute({ id: 'pre', name: 'read_display_text', arguments: {} }, 0);
      assert.deepEqual(writes, []);
      return (step: object) => execution.execute({
        id: 'plan', name: 'execute_plan', arguments: { steps: [step] },
      }, 1);
    },
  };
}

test('关机后按编号打印标量，等待亮屏仅按一次 ON，开机不计作重录', async () => {
  const h = await fixture('slow');
  const result = await h.request();
  assert.ok(result.verified, result.answer);
  assert.match(result.answer, /与栈顶一致/);
  assert.deepEqual(h.writes, [['on'], print]);
  assert.deepEqual(h.checkpoint.snapshot().keys, ['on', ...print]);
  assert.deepEqual(result.keys, ['on', ...print]);
  assert.equal(h.locked(), false);
});

test('已验参的普通计划可从黑屏启动，独立打印仍只允许一份', async () => {
  const h = await fixture();
  const plan = await h.plan();
  const step = { action: 'PR1', source: 'stack' };
  await plan(step);
  await assert.rejects(plan(step));
  assert.deepEqual(h.writes, [['on'], print]);
});

test('只读、补参、探索、无效计划及明确禁止开机时均不唤醒', async () => {
  const h = await fixture();
  await h.request('查看这个结果');
  const source = '生成随机矩阵';
  const result = await runAssistant({
    intent: source, checkpoint: h.checkpoint, openCalculator: unused, lookupManual: unused,
    provider: { ...provider, complete: async () => ({ kind: 'tool_calls', calls: [{
      id: 'clarify', name: 'interpret_request', arguments: {
        route: 'clarify', goals: [{ source, goal: '生成矩阵', terms: ['RANM'], dependsOn: [] }],
        entities: [], constraints: [], questions: [{ goal: 1, roles: ['rows', 'cols'], question: '需要几行几列？' }],
      },
    }] }) },
  });
  assert.equal(result.answer, '需要几行几列？');
  assert.deepEqual(h.writes, []);
  const plan = await h.plan();
  await assert.rejects(plan({ action: 'PR1', source: 'previous' }));
  await assert.rejects(plan({ action: 'explore', query: '打印' }));
  const restricted = await h.plan('打印栈顶，别按 ON');
  await assert.rejects(restricted({ action: 'PR1', source: 'stack' }), /没有授权开机/);
  assert.deepEqual(h.writes, []);
});

test('关机时缺少输入锁、ROM、空闲状态或可靠原栈，零按键退出', async () => {
  for (const initial of [{ romLoaded: false }, { inputLocked: false }, { cpuIdle: false }, { keyboardPending: true },
    { heldKeys: ['alpha'] }, { heldKeys: undefined }, { stackDepthValid: false }, { stackDepth: -1 }]) {
    const h = await fixture('', initial);
    assert.equal((await h.request()).status, 'failed');
    assert.deepEqual(h.writes, []);
    assert.equal(h.locked(), false);
  }
  const h = await fixture('unknown');
  assert.equal((await h.request()).status, 'failed');
  assert.deepEqual(h.writes, []);
});

test('开机回执不明、锁丢失、栈变化、弹窗和持续黑屏时不重发也不打印', async () => {
  for (const fault of ['lost', 'empty', 'unlock', 'depth', 'replace', 'dialog', 'dark']) {
    const h = await fixture(fault);
    assert.equal((await h.request()).status, 'failed', fault);
    assert.deepEqual(h.writes, [['on']], fault);
    assert.equal(h.checkpoint.objects().length, 1);
    assert.equal(h.locked(), false);
  }
});

test('ON 后收到取消，释放输入锁并结束任务', async () => {
  const h = await fixture('cancel');
  await assert.rejects(h.request(), RunStopped);
  assert.deepEqual(h.writes, [['on']]);
  assert.equal(h.locked(), false);
});
