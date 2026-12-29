import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { runInteraction } from '../src/interaction/run.js';
import { TaskHistory } from '../src/interaction/history.js';
import type { Review } from '../src/interaction/budget.js';
import type { LLMProvider, LLMResponse } from '../src/providers/provider.js';
import { SandboxSession } from '../src/sandbox/session.js';
import { PrivateROM } from './sandbox-fixture.js';
import { countedFixture } from './sequence-host.js';
import { enablePreview } from './preview-fixture.js';

type Request = Parameters<LLMProvider['complete']>[0];
type Step = LLMResponse | ((request: Request) => LLMResponse);
const call = (name: string, args: Record<string, unknown> = {}): LLMResponse =>
  ({ kind: 'tool_calls', calls: [{ id: randomUUID(), name, arguments: args }] });
const final = (text: string): LLMResponse => ({ kind: 'final', text });
const operate = (cmd: string) => call('operate_calculator', { purpose: 'Combine the current operands.', steps: [{ cmd }] });
const read = () => call('read_calculator');
const copy = () => call('start_sandbox', { source: 'copy' });
const leave = () => call('return_to_foreground');

function receipt(request: Request) {
  const item = request.messages.at(-1);
  assert.ok(item?.role === 'tool_result');
  const text = typeof item.content === 'string' ? item.content : item.content.find(part => part.type === 'text')?.text;
  assert.ok(text);
  return JSON.parse(text);
}

async function fixture() {
  const foreground = await countedFixture();
  enablePreview(foreground);
  const rom = new PrivateROM();
  const id = randomUUID();
  const sandbox = new SandboxSession(rom);
  let locked = false;
  const serve = foreground.transport.handle;
  foreground.frames.splice(0, foreground.frames.length, foreground.raw(2, 3), foreground.raw(5), foreground.raw(4));
  foreground.transport.handle = async (name, args, signal) => {
    if (name === 'get_capabilities') return {
      keys: ['add', 'subtract'], legends: ['add', 'subtract'].map((key, index) =>
        ({ key, normal: index ? '−' : '+', leftShift: '', rightShift: '', alpha: '' })),
    };
    const value = await serve(name, args, signal);
    if (name === 'lock_input') locked = true;
    if (name === 'unlock_input') locked = false;
    if (name === 'get_status') return { ...value as object, inputLocked: locked };
    return value;
  };
  const approvals: Extract<Parameters<Review>[0], { kind: 'task' }>[] = [];
  async function run(script: Step[], deny?: number) {
    let index = 0;
    const result = await runInteraction({
      intent: 'Use the current operands. Explore privately, then verify on the foreground.',
      language: 'en', sandbox, options: { vision: true },
      openCalculator: async () => foreground.context.mcp,
      provider: {
        name: 'script', async listModels() { return []; },
        async complete(request) {
          assert.equal(locked, false, 'Never hold the foreground during model decisions');
          const step = script[index++];
          assert.ok(step, 'Unexpected model turn');
          const response = typeof step === 'function' ? step(request) : step;
          return { ...response, usage: { inputTokens: 10, outputTokens: 4 } };
        },
      },
    }, {
      history: new TaskHistory(), share: true, controlTaskID: id,
      review: async request => {
        assert.equal(locked, false);
        assert.equal(request.kind, 'task');
        approvals.push(request);
        return approvals.length !== deny;
      },
    });
    assert.equal(locked, false);
    assert.equal(index, script.length);
    return result;
  }
  return { run, foreground, approvals, id, rom };
}

test('A private answer is withheld and a fresh foreground read alone cannot complete the task', async () => {
  const { run, foreground, rom } = await fixture();
  const outcome = await run([
    operate('+'), call('start_sandbox', { source: 'clean' }),
    request => {
      assert.equal(receipt(request).role, 'sandbox');
      assert.ok(!request.tools.some(t => ['operate_calculator', 'read_calculator'].includes(t.name)));
      return call('sandbox_keys', { segments: [{ gestures: ['enter'] }] });
    },
    final('private result only'),
    request => {
      assert.match(request.system, /withheld/);
      assert.doesNotMatch(JSON.stringify(request.messages), /private result only/);
      return leave();
    },
    read(), final('all done'),
  ]);
  assert.equal(outcome.verified, false);
  assert.equal(outcome.answerDelivered, false);
  assert.equal(outcome.status, 'partial');
  assert.doesNotMatch(outcome.answer, /private result only|all done/);
  assert.deepEqual(foreground.press(), [['add']]);
  assert.deepEqual(rom.calls.map(c => c.action), ['start', 'run']);
});

test('Refusing either local copying or disclosure never contacts the private or foreground device', async () => {
  for (const deny of [1, 2]) {
    const { run, approvals, foreground, rom } = await fixture();
    const outcome = await run([copy(), request => {
      assert.equal(receipt(request).error, 'copy_declined');
      assert.equal(receipt(request).inputSent, false);
      return final('Copy declined.');
    }], deny);
    assert.equal(outcome.verified, false);
    assert.equal(approvals.length, deny);
    assert.ok(approvals.every(item => item.highImpact));
    assert.match(approvals[0].scope, /Copy/);
    if (deny === 2) assert.match(approvals[1].scope, /Share.*provider.*LCD/);
    assert.deepEqual(rom.calls, []);
    assert.deepEqual(foreground.log, []);
  }
});

test('Returning does not allow a write before re-observation, even with previous foreground approval', async () => {
  const { run, foreground, approvals } = await fixture();
  const outcome = await run([
    operate('+'), call('start_sandbox', { source: 'clean' }), leave(), operate('-'),
    request => {
      assert.equal(receipt(request).error, 'read_foreground_first');
      assert.equal(receipt(request).inputSent, false);
      return final('No write was performed after returning.');
    },
  ]);
  assert.equal(outcome.verified, false);
  assert.equal(outcome.answerDelivered, false);
  assert.equal(approvals.length, 1);
  assert.deepEqual(foreground.press(), [['add']]);
});

test('After a private copy, the model sees edited operands and the old ordinary task grant cannot authorize another write', async () => {
  for (const decline of [false, true]) {
    const { run, foreground, approvals, rom, id } = await fixture();
    rom.change = (_, request) => {
      assert.equal(request.action, 'start');
      assert.equal(request.copy, true);
      assert.equal(request.controlTaskID, id);
      assert.deepEqual(approvals.map(a => a.highImpact), [false, true, true]);
      // Replace the foreground stack while the private machine still has the earlier sum.
      foreground.frames[1] = foreground.raw(2, 6);
      foreground.reenter();
    };
    const script: Step[] = [
      operate('+'), copy(),
      request => {
        assert.equal(receipt(request).stack.levels[0].value, '5');
        assert.ok(!JSON.stringify(request.messages).includes(id));
        return leave();
      },
      read(),
      request => {
        const current = receipt(request);
        assert.equal(current.role, 'foreground');
        assert.equal(current.changed, true);
        assert.deepEqual(current.stack.levels.map((x: { value: string }) => x.value), ['2', '6']);
        assert.equal(approvals.length, 3);
        return operate('-');
      },
    ];
    if (!decline) script.push(request => {
      const current = receipt(request);
      assert.equal(current.stack.levels[0].value, '4');
      assert.equal(current.inputSent, true);
      return final('Current foreground result: 4.');
    });
    const outcome = await run(script, decline ? 4 : undefined);
    assert.deepEqual(approvals.map(a => a.highImpact), [false, true, true, false]);
    assert.equal(rom.calls.length, 1);
    assert.deepEqual(foreground.press(), decline ? [['add']] : [['add'], ['subtract']]);
    assert.equal(outcome.verified, !decline);
    assert.equal(outcome.answerDelivered, !decline);
    assert.equal(outcome.stack?.text, decline ? '2' : '4');
  }
});
