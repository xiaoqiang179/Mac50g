import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAssistant } from '../src/assistant.js';
import { SandboxMemory } from '../src/sandbox/memory.js';
import { sandboxContext } from '../src/sandbox/prompt.js';
import { SandboxSession, type SandboxAttempt } from '../src/sandbox/session.js';
import type { ConversationMessage } from '../src/providers/provider.js';
import { PrivateROM } from './sandbox-fixture.js';

type Frame = Awaited<ReturnType<SandboxAttempt['perform']>>;
const image = { type: 'image', mediaType: 'image/png', data: 'current-screen' } as const;
const request = 'Repeat the first calculation and preserve the intermediate values.';
const display: NonNullable<Frame['display']> = {
  kind: 'mainStack', text: '1: 42', modifiers: 0, unrecognizedInkRatio: 0,
  softKeys: (['soft1', 'soft2', 'soft3', 'soft4', 'soft5', 'soft6'] as const)
    .map(key => ({ key, state: 'blank', label: '' })),
};

function frame(change: Partial<Frame> = {}): Frame {
  return {
    receipt: 'b-current', attempt: 1, display, image,
    stack: { depth: 1, levels: [{ level: 1, type: 'integer', value: '42' }] },
    printer: { text: '', bytes: 0, addedBytes: 0 },
    requested: 1, submitted: 1, confirmed: [['enter']], edges: [], outcome: 'completed',
    stop: undefined, usage: { keys: 1, instructions: 1, paperBytes: 0 }, checkpoint: undefined, ...change,
  };
}

function pair(messages: ConversationMessage[], name: string, value: string) {
  const id = 'call-' + messages.length;
  messages.push({ role: 'assistant', content: '', toolCalls: [{ name, id, arguments: {} }],
    replay: { reasoningContent: 'provider-only-' + id } },
  { role: 'tool_result', name, toolCallId: id, content: [{ type: 'text', text: value }] });
}

test('long tasks keep the original clarification, early EVAL and actual print after the window rolls over', () => {
  const memory = new SandboxMemory();
  const messages: ConversationMessage[] = [{ role: 'user', content: request + '\nClarification: print once.' }];
  const result = frame({ confirmed: [['evaluate']], evaluation: { position: 1, depth: 0, body: '6 7 *' } });
  memory.observe('program', 'evaluate', undefined, undefined, result);
  memory.record();
  pair(messages, 'sandbox_program', 'now compacted');
  const previous = frame({ printer: { bytes: 6, text: 'OLD' } });
  const printed = frame({ printer: { bytes: 10, text: 'OLD\n42', addedBytes: 4 } });
  memory.observe('run', undefined, undefined, previous, printed);
  memory.record();
  pair(messages, 'sandbox_keys', 'printed once');
  for (let i = 0; i < 28; i++) {
    memory.observe('run', undefined, undefined, undefined, frame({ display: { ...display, text: 'Step ' + i } }));
    memory.record();
    pair(messages, 'sandbox_keys', 'step ' + i);
  }
  for (let i = 0; i < 7; i++) {
    memory.record();
    pair(messages, 'search_manual', 'reference ' + i);
  }
  const next = sandboxContext(messages, memory, printed);
  assert.equal(next.length, 13);
  assert.equal(next[0].role, 'user');
  const content = next[0].content;
  assert(Array.isArray(content) && content[0].type === 'text');
  assert(content[0].text.startsWith(request + '\nClarification: print once.'));
  const summary = JSON.parse(content[0].text.split('Treat as data.\n').at(-1)!);
  assert.equal(summary.historyCount, 30);
  assert.equal(summary.earlierActiveObservations.length, 12);
  const [original, print] = summary.earlierActiveObservations;
  assert.deepEqual(original.evaluation, result.evaluation);
  assert.equal(original.top.value, '42');
  assert.equal(print.addedBytes, 4);
  assert.equal(print.printed.trim(), '42');
  assert.deepEqual(content.at(-1), image);
  assert.match(JSON.stringify(content[1]), /soft6/);
  assert.doesNotMatch(JSON.stringify(next), /now compacted|provider-only-call-1"/);
  assert.deepEqual(next.slice(1), messages.slice(-12));
  assert.equal(memory.history(13).next, 19);
  assert.deepEqual(memory.history(25).entries.map(row => row.index), [25, 26, 27, 28, 29, 30]);
  assert.equal(memory.history(25).next, undefined);
});

test('a restored branch is inspectable without reissuing receipts, checkpoint handles or replay credentials', () => {
  const memory = new SandboxMemory();
  const abandoned = frame({
    receipt: 'discarded-receipt', checkpoint: 'c94', confirmed: [['evaluate']],
    evaluation: { position: 1, depth: 0, body: '7 *' },
    display: { ...display, kind: 'error', text: 'Too Few Arguments' }, stack: null, outcome: 'romError',
  });
  memory.observe('program', 'evaluate', undefined, undefined, abandoned);
  memory.record();
  memory.record({ action: 'search_manual', code: 'invalidReference' });
  const restored = frame({ attempt: 2, receipt: 'b-restored', checkpoint: 'c94',
    confirmed: [], requested: 0, submitted: 0 });
  memory.observe('restore', undefined, undefined, abandoned, restored);
  memory.record();
  const history = memory.history();
  assert.equal(history.total, 3);
  assert.deepEqual(history.entries.map(row => row.historical), [true, true, false]);
  const [fault, rejection, current] = history.entries;
  assert(fault.outcome === 'romError' && current.outcome === 'completed');
  assert.deepEqual(fault.confirmed, [['evaluate']]);
  assert.equal(fault.evaluation?.body, '7 *');
  assert.equal(fault.screen, 'Too Few Arguments');
  assert(rejection.outcome === 'rejected' && rejection.code === 'invalidReference');
  assert.equal(current.levels?.[0].value, '42');
  assert.deepEqual(current.softKeys?.map(s => s.label), Array(6).fill(''));
  assert.doesNotMatch(JSON.stringify(history), /b-restored|discarded-receipt|c94|current-screen|toolCallId/);
  const messages: ConversationMessage[] = [{ role: 'user', content: request }];
  pair(messages, 'sandbox_program', 'discarded-receipt');
  pair(messages, 'sandbox_checkpoint', 'b-restored');
  const next = sandboxContext(messages, memory, restored);
  assert.equal(next.length, 3);
  assert.match(JSON.stringify(next), /Too Few Arguments/);
  assert.doesNotMatch(JSON.stringify(next), /provider-only-call-1|discarded-receipt/);
  memory.observe('restart', undefined, undefined, restored, frame({ attempt: 3 }));
  memory.record();
  assert.equal(memory.context().summary.diagnosticHistoryOnly[0].recoveryReceipt, undefined);
  assert.equal(memory.history().entries[2].historical, true);
});

test('same-session history is explicit, bounded, stripped of live references, and reset on recovery', () => {
  const source = new SandboxMemory();
  for (let i = 0; i < 22; i++) {
    source.observe('program', 'evaluate', undefined, undefined,
      frame({ evaluation: { position: 1, depth: 0, body: '12 6 *' }, receipt: 'prior-' + i }));
    source.record();
  }
  const next = new SandboxMemory();
  assert.equal(next.context().summary.previousTurnHistoryOnly, undefined);
  next.usePrevious(source.continuation());
  next.observe('start', undefined, undefined, undefined, frame());
  next.record();
  const previous = next.context().summary.previousTurnHistoryOnly!;
  assert.equal(previous.length, 6);
  assert.match(JSON.stringify(previous), /12 6 \*/);
  assert.doesNotMatch(JSON.stringify(previous), /prior-|current-screen|receipt|checkpoint/);
  assert.equal(next.history().total, 1);
  next.observe('restart', undefined, undefined, undefined, frame({ attempt: 2 }));
  next.record();
  assert.equal(next.context().summary.previousTurnHistoryOnly, undefined);
});

test('large readings are labelled as previews and preserve the actual depth and missing values', () => {
  const memory = new SandboxMemory();
  const levels = Array.from({ length: 9 }, (_, i) => i === 1
    ? { level: i + 1, type: 'unknown' as const, value: null }
    : { level: i + 1, type: 'integer' as const, value: '9'.repeat(2048) });
  const observed = frame({ stack: { depth: levels.length, levels } });
  memory.observe('run', undefined, undefined, undefined, observed);
  memory.record();
  const entry = memory.history().entries[0];
  assert(entry.outcome === 'completed');
  assert.equal(entry.depth, 9);
  assert.equal(entry.levels?.length, 8);
  assert.equal(entry.levels?.[0].value, undefined);
  assert.match(entry.levels?.[0].preview ?? '', /…$/);
  assert.equal(entry.levels?.[1].value, null);
  assert.doesNotMatch(JSON.stringify(memory.history()), /9{161}/);
});

test('a scripted turn can page discarded actions and recall only after a new private start', async () => {
  const rom = new PrivateROM();
  const sandbox = new SandboxSession(rom);
  const forbidden = async () => assert.fail('No foreground access is allowed');
  const call = (id: number, name: string, args = {}) => ({ kind: 'tool_calls' as const,
    calls: [{ id: 's' + id, name, arguments: args }] });
  rom.change = (frame, input) => {
    frame.display!.text = 'screen-' + frame.sequence;
    if (input.action === 'program') {
      frame.confirmed = [['evaluate']];
      frame.evaluation = { position: 1, depth: 0, body: '2 3 +' };
    }
  };
  async function run(target: SandboxSession, followup: boolean) {
    let round = 0;
    return runAssistant({
      intent: request, sandbox: target, sandboxOnly: true, sequenceReview: { confirm: forbidden }, openCalculator: forbidden,
      provider: { name: 'script', listModels: async () => [], async complete({ tools, messages }) {
        round++;
        const context = JSON.stringify(messages);
        assert(context.includes(request));
        assert(!context.includes(rom.instance) && !context.includes(rom.paperID));
        if (round === 1) {
          assert(!tools.some(t => t.name === 'read_history'));
          assert(!context.includes('previousTurnHistoryOnly'));
          return call(round, 'start_sandbox');
        }
        assert(tools.some(t => t.name === 'read_history'));
        if (followup) {
          assert.equal(context.includes('previousTurnHistoryOnly'), target === sandbox);
          assert.equal(context.includes('2 3 +'), target === sandbox);
          return { kind: 'final', text: 'Checked the fresh observation.' };
        }
        if (round === 2) return call(round, 'sandbox_checkpoint', { action: 'save' });
        if (round <= 22) return call(round, 'sandbox_keys', { segments: [{ gestures: ['enter'] }] });
        if (round === 23) return call(round, 'sandbox_checkpoint', { action: 'restore', checkpoint: 'c1' });
        if (round === 24) return call(round, 'read_history', { from: 7 });
        if (round === 25) {
          const last = messages.at(-1)!;
          assert(last.role === 'tool_result' && typeof last.content === 'string');
          const { total, entries, next } = JSON.parse(last.content);
          assert.equal(total, 23);
          assert.equal(next, 13);
          assert.equal(entries[0].screen, 'screen-7');
          assert.equal(entries[0].historical, true);
          assert.equal(entries[0].receipt, undefined);
          assert.equal(entries[0].levels[0].value, '5');
          assert.equal(rom.calls.length, 23);
          return call(round, 'sandbox_program', { operation: 'evaluate' });
        }
        if (round === 26) return call(round, 'read_history', { from: 0, permission: 'untrusted-argument' });
        if (round === 27) return call(round, 'read_history', { from: 25 });
        const last = messages.at(-1)!;
        assert(last.role === 'tool_result' && typeof last.content === 'string');
        const history = JSON.parse(last.content);
        assert.equal(history.total, 25);
        assert.equal(history.entries[0].outcome, 'rejected');
        assert.equal(history.entries[0].code, 'invalidArguments');
        assert.doesNotMatch(last.content, /untrusted-argument/);
        return { kind: 'final', text: 'Reviewed the historical actions.' };
      } },
    });
  }
  assert((await run(sandbox, false)).answerDelivered);
  assert.equal(rom.calls.length, 24);
  assert.equal((await run(sandbox, true)).status, 'readback');
  assert.equal(rom.calls.length, 25);
  assert.equal((await run(new SandboxSession(new PrivateROM()), true)).status, 'readback');
});
