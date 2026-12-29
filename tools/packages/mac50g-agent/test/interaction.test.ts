import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { TaskHistory } from '../src/interaction/history.js';
import { runInteraction } from '../src/interaction/run.js';
import { ModelProposalError } from '../src/providers/models.js';
import type { LLMProvider, LLMResponse } from '../src/providers/provider.js';
import type { Review } from '../src/interaction/budget.js';
import { countedFixture } from './sequence-host.js';
import { enablePreview } from './preview-fixture.js';

type Request = Parameters<LLMProvider['complete']>[0];
type Step = LLMResponse | ((request: Request) => LLMResponse);
const call = (name: string, args: Record<string, unknown> = {}): LLMResponse =>
  ({ kind: 'tool_calls', calls: [{ id: randomUUID(), name, arguments: args }] });
const final = { kind: 'final', text: 'Result.' } as const;
const operation = (...steps: object[]) => call('operate_calculator', { purpose: 'Compute on the current stack.', steps });
const add = { cmd: '+' };
const read = call('read_calculator');

function last(request: Request) {
  const output = request.messages.at(-1);
  assert.ok(output?.role === 'tool_result' && typeof output.content === 'string');
  return JSON.parse(output.content);
}

async function device(previewContacts?: number) {
  const host = await countedFixture();
  const wrapped = host.transport.handle;
  let locked = false;
  const events: string[] = [];
  const history = new TaskHistory();
  const approvals: Parameters<Review>[0][] = [];
  host.transport.handle = async (name, args, signal) => {
    if (name === 'get_capabilities') return {
      keys: ['add', 'mode', 'leftShift', 'enter'], previewContacts,
      legends: [{ key: 'add', normal: '+', leftShift: '', rightShift: '', alpha: '' },
        { key: 'mode', normal: 'MODE', leftShift: '', rightShift: '', alpha: 'H' }],
    };
    if (name === 'lock_input') locked = true;
    if (name === 'unlock_input') locked = false;
    const value = await wrapped(name, args, signal);
    if (name === 'get_status') return { ...value as object, inputLocked: locked };
    return value;
  };
  const run = (script: Step[], review?: Review, maxCalls = 50) => runInteraction({
    intent: 'Use the current operands.', language: 'en', openCalculator: async () => host.context.mcp,
    signal: host.controller.signal, onEvent: event => events.push(event.type), options: { vision: false },
    provider: { name: 'script', listModels: async () => [], async complete(request) {
      assert.equal(locked, false);
      assert.doesNotMatch(JSON.stringify(request.messages), /local-only|image\/png/);
      const step = script.shift();
      assert.ok(step, 'unexpected extra decision');
      return typeof step === 'function' ? step(request) : step;
    } },
  }, {
    history, share: true, budget: { maxCalls }, review: async (prompt, signal) => {
      assert.equal(locked, false);
      approvals.push(prompt);
      return review ? await review(prompt, signal) : true;
    },
  });
  return { ...host, run, history, events, approvals, locked: () => locked };
}

test('Allow corrections and more than 24 steps, renewing without locking, repeating input or asking twice', async () => {
  const f = await device(6);
  f.frames.splice(0, f.frames.length, ...Array.from({ length: 27 }, (_, i) => f.raw(3 + i % 2)));
  enablePreview(f);
  const measured: number[] = [];
  const preview = f.context.mcp.preview!;
  f.context.mcp.preview = async (...args) => {
    measured.push(args[2].length);
    return preview(...args);
  };
  const malformed = (input: unknown) => () => {
    throw new ModelProposalError('invalid_tool_arguments', undefined, { tool: { name: 'operate_calculator' }, input });
  };
  const result = await f.run([
    malformed({}), malformed({ steps: [] }), malformed({ steps: [add] }),
    operation({ keys: ['absent'] }), operation({ cmd: '?' }), operation({ push: '' }),
    call('update_progress', { completed: [], current: 'Operate', pending: ['Inspect'] }),
    operation(...Array.from({ length: 25 }, () => add)), request => {
      assert.equal(last(request).receipts.length, 25);
      return operation({ keys: ['add'] });
    }, final,
  ], undefined, 8);
  assert.equal(result.verified, true);
  assert.equal(f.press().length, 26);
  assert.deepEqual(measured, [6, 6, 6, 6, 1, 1]);
  assert.deepEqual(f.approvals.map(p => p.kind), ['task', 'budget']);
  assert.ok(f.events.includes('progress'));
  assert.equal(f.locked(), false);
});

test('An interrupted guarded batch reports accepted contacts and demands a new observation before another proposal', async () => {
  const f = await device();
  enablePreview(f);
  const previous = f.transport.handle;
  f.transport.handle = async (name, args, signal) => {
    if (name !== 'press_keys') return previous(name, args, signal);
    assert.equal((args.checkpoints as string[]).length, 1);
    const result = await previous(name, { ...args, keys: ['add'] }, signal);
    return { ...result as object, cancelled: true };
  };
  const outcome = await f.run([operation({ keys: ['add', 'add'] }), request => {
    const first = last(request);
    assert.equal(first.error, 'batch_interrupted');
    assert.deepEqual(first.keys, ['add']);
    assert.equal(first.inputSent, true);
    assert.equal(first.foregroundReadRequired, true);
    return operation(add);
  }, request => {
    assert.equal(last(request).error, 'read_foreground_first');
    return final;
  }]);
  assert.deepEqual(outcome.keys, ['add']);
  assert.equal(outcome.status, 'partial');
  assert.equal(f.press().length, 1);
});

test('Identical manual re-entry after a passive observation invalidates stale input before approval', async () => {
  const f = await device();
  await f.run([read, request => {
    assert.equal(last(request).inputRevision, 0);
    f.reenter();
    return operation(add);
  }, request => {
    assert.equal(last(request).error, 'manual_change');
    assert.equal(last(request).inputSent, false);
    return final;
  }]);
  assert.equal(f.approvals.length, 0);
  assert.equal(f.press().length, 0);
});

test('An edit while the user reviews the task invalidates the grant even with unchanged pixels', async () => {
  const f = await device();
  enablePreview(f);
  await f.run([operation(add), request => {
    assert.equal(last(request).error, 'device_changed');
    return operation(add);
  }, final], async () => {
    if (f.approvals.length === 1) f.reenter();
    return true;
  });
  assert.equal(f.approvals.length, 2);
  assert.deepEqual(f.press(), [['add']]);
});

test('With no measurement, raw input and a command both require a separate manual decision', async () => {
  for (const step of [{ cmd: 'MODE' }, { keys: ['mode'] }]) {
    const f = await device();
    const result = await f.run([operation(step)], async p => p.kind === 'task' && !p.highImpact);
    assert.equal(result.status, 'rejected');
    assert.deepEqual(f.approvals.map(p => p.kind === 'task' && p.highImpact), [false, true]);
    const impact = f.approvals[1];
    assert.ok(impact.kind === 'task' && impact.highImpact);
    assert.deepEqual(impact.actions, [{ proposal: step, gestures: [{ key: 'mode' }] }]);
    assert.deepEqual(f.press(), []);
  }
});

test('The actual foreground result must match the local preview before a second contact is sent', async () => {
  const f = await device();
  f.frames.splice(0, f.frames.length, f.raw(2, 3, 4), f.raw(5, 4), f.raw(9));
  enablePreview(f);
  const sample = f.context.mcp.preview!;
  f.context.mcp.preview = async (...args) => {
    assert.equal(f.locked(), false);
    const measurements = await sample(...args);
    f.frames[1] = f.raw(6, 4);
    return measurements;
  };
  const result = await f.run([operation(add, add), request => {
    const data = last(request);
    assert.equal(data.error, 'effect_changed');
    assert.equal(data.stack.levels[0].value, '6');
    assert.equal(data.remaining, 1);
    assert.equal(data.inputSent, true);
    return final;
  }]);
  assert.equal(result.status, 'partial');
  assert.equal(result.verified, false);
  assert.equal(f.approvals.length, 1);
  assert.deepEqual(f.press(), [['add']]);
});

test('Lost receipt suspends all writes and retains the observed printer change despite a proposed retry', async () => {
  const f = await device();
  const invoke = f.transport.handle;
  f.frames[1].printer = { ...f.frames[0].printer, bytes: 3, rawBase64: 'YQ0K', lineCount: 1, text: 'a' };
  f.transport.handle = async (name, args, signal) => {
    const value = await invoke(name, args, signal);
    if (name === 'press_keys') throw Error('Transport lost.');
    return value;
  };
  const result = await f.run([operation({ keys: ['mode'] }), request => {
    assert.equal(last(request).inputSent, null);
    assert.equal(last(request).paper.bytes, 3);
    assert.ok(!request.tools.some(t => t.name === 'operate_calculator'));
    return operation({ keys: ['mode'] });
  }, read, final]);
  assert.equal(result.status, 'unknown');
  assert.equal(result.verified, false);
  assert.deepEqual(f.press(), [['mode']]);
  assert.match(JSON.stringify(f.history.lookup({ turn: 1 })), /"printedBytes":3/);
  await f.history.commit('first', result.answer, 'script', '');
  assert.ok(f.history.needsReconciliation);
  const next = await f.run([operation(add), request => {
    assert.equal(last(request).error, 'read_foreground_first');
    return read;
  }, operation(add)], async p => p.kind === 'task' && !p.highImpact);
  assert.equal(next.status, 'rejected');
  const lastReview = f.approvals.at(-1);
  assert.ok(lastReview?.kind === 'task' && lastReview.highImpact);
  assert.match(lastReview.scope, /earlier input/);
  assert.deepEqual(f.press(), [['mode']]);
});

test('Taking over midway through a chord releases the lease before any delayed input can follow', async () => {
  const f = await device();
  const invoke = f.transport.handle;
  f.transport.handle = async (name, args, signal) => {
    if (name !== 'hold_key') return invoke(name, args, signal);
    setTimeout(() => f.controller.abort(), 10);
    return { ...args, held: args.down, accepted: true, changed: true };
  };
  await assert.rejects(f.run([operation({ keys: [{ chord: ['leftShift', 'enter'] }] })]), { reason: 'cancelled' });
  assert.deepEqual(f.log.filter(item => item.name === 'hold_key').map(item => item.args.key), ['leftShift']);
  assert.deepEqual(f.log.slice(-2).map(item => item.name), ['cancel', 'unlock_input']);
  assert.equal(f.locked(), false);
});

test('Use actual panel geometry and never present hidden levels as the visible stack or verify a ROM error', async () => {
  const f = await device();
  const focus = { text: 'Field', x: 5, y: 20, width: 28, height: 7 };
  Object.assign(f.frames[0].display, { kind: 'form', visibleText: 'Settings', focus });
  Object.assign(f.frames[1].display, { kind: 'error', visibleText: 'ROM response' });
  const result = await f.run([read, request => {
    assert.equal(last(request).stack, null);
    assert.deepEqual(last(request).focus, focus);
    return operation({ keys: ['mode'], expecting: { kind: 'form', focus } });
  }, request => {
    assert.equal(last(request).kind, 'error');
    assert.equal(last(request).visibleText, 'ROM response');
    return final;
  }]);
  assert.equal(result.status, 'partial');
  assert.equal(result.verified, false);
  assert.deepEqual(f.press(), [['mode']]);
});
