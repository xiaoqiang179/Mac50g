import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runAssistant, type AssistantParams } from '../src/assistant.js';
import { emptyHandbook } from '../src/handbook-content.js';
import { createProvider } from '../src/providers/factory.js';
import { SandboxSession } from '../src/sandbox/session.js';
import { claim, PrivateROM } from './sandbox-fixture.js';

type Proposal = [name: string, args?: object | string, id?: string];
type Reply = { calls?: Proposal[]; text?: string; tokens?: number; reason?: string };
const propose = (...calls: Proposal[]): Reply => ({ calls });
const start = propose(['start_sandbox']);
const enter: Proposal = ['sandbox_keys', { segments: [{ gestures: ['enter'] }] }];
const save: Proposal = ['sandbox_checkpoint', { action: 'save' }];
const finish = (receipt: string) => propose(['finish_sandbox', claim(receipt)]);

// Exercise real SDK parsing and request assembly. Only HTTP and the private ROM are fixtures.
function experiment(...replies: Array<Reply | ((receipt: string) => Reply)>) {
  const bodies: Record<string, any>[] = [];
  const rows: Record<string, any>[] = [];
  const rom = new PrivateROM();
  const sandbox = new SandboxSession(rom);
  let receipt = '';
  const forbidden = async () => assert.fail('Unexpected foreground access');
  const params: AssistantParams = {
    intent: 'Measure the result.', sandboxOnly: true, sandbox, language: 'en',
    openCalculator: forbidden, sequenceReview: { confirm: forbidden },
    sandboxLookup: async () => ({ ...emptyHandbook(), references: [] }),
    log: { trace: true, runId: 'probe', file: '', flush: async () => {},
      write(type, fields) {
        rows.push({ type, ...fields });
        if (type === 'sandbox_step' && typeof fields?.receipt === 'string') receipt = fields.receipt;
      } },
    provider: createProvider('deepseek', {
      apiKey: 'synthetic', model: 'deepseek-v4-flash',
      async fetch(_, init) {
        bodies.push(JSON.parse(String(init?.body)));
        const next = replies.shift();
        assert(next, 'Unexpected model request');
        const { calls, text, reason, tokens = 100 } = typeof next === 'function' ? next(receipt) : next;
        const tool_calls = calls?.map(([name, args = {}, id], index) => ({
          index, type: 'function', id: id ?? 'call-' + bodies.length + '-' + index,
          function: { name, arguments: typeof args === 'string' ? args : JSON.stringify(args) },
        }));
        const events = [
          { choices: [{ index: 0, delta: { tool_calls, content: text, reasoning_content: 'reason-' + bodies.length } }] },
          { choices: [{ index: 0, delta: {}, finish_reason: reason ?? (calls ? 'tool_calls' : 'stop') }] },
          { choices: [], usage: { prompt_tokens: tokens, completion_tokens: 20 } },
        ];
        return new Response(events.map(e => 'data: ' + JSON.stringify(e) + '\n\n').join('') + 'data: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } });
      },
    }),
  };
  return { params, sandbox, rom, rows, bodies, run: () => runAssistant(params) };
}

test('repair S7 unavailable tools, empty replies and malformed JSON without dispatch or reply replay', async () => {
  for (const bad of [
    propose(['read_screen']), propose(['start_sandbox']), propose(['press_key', { key: 'enter' }]),
    propose(['sandbox_keys', '{"segments":']), propose(enter, ['unknown-private-marker']),
    { text: 'unverified-private-marker' }, {},
  ]) {
    const exp = experiment(start, bad, propose(enter), finish);
    const result = await exp.run();
    assert.equal(result.status, 'verified');
    assert.equal(result.toolCallCount, 3);
    assert.deepEqual(exp.rom.calls.map(i => i.action), ['start', 'run']);
    const next = exp.bodies[2];
    assert.match(next.messages[0].content, /None ran/);
    assert.match(next.messages[0].content, /Available tools are .*sandbox_keys/);
    assert.doesNotMatch(JSON.stringify(next), /private-marker|reason-2|call-2-0/);
    assert.deepEqual(next.messages.slice(1), exp.bodies[1].messages.slice(1));
    assert(exp.rows.some(r => r.type === 'agent_decision' && r.status === 'retry' && r.executed === 0));
    assert(exp.rows.some(r => r.type === 'model_response' && r.iteration === 3 && r.modelMetrics.recovery));
    assert(!exp.rows.some(r => r.type === 'model_error' && JSON.stringify(r.error).includes('private-marker')));
  }
});

test('a malformed or parallel finish cannot allow input while correcting a claim', async () => {
  for (const bad of [propose(['finish_sandbox', '{']), propose(enter, ['finish_sandbox'])]) {
    const exp = experiment(start, propose(enter), bad, propose(enter), finish);
    assert.equal((await exp.run()).status, 'verified');
    for (const body of exp.bodies.slice(3)) {
      assert.deepEqual(body.tools.map((t: any) => t.function.name), ['finish_sandbox']);
    }
    assert.deepEqual(exp.rom.calls.map(i => i.action), ['start', 'run']);
  }
  const exp = experiment(start, propose(['finish_sandbox', '{']));
  exp.params.options = { verificationRetries: 0 };
  assert.equal((await exp.run()).status, 'partial');
  assert.equal(exp.bodies.length, 2);
});

test('a duplicate call ID is rejected without replaying the confirmed gesture', async () => {
  const exp = experiment(start, propose(enter), propose([enter[0], enter[1], 'call-2-0']), finish);
  assert.equal((await exp.run()).status, 'verified');
  assert.deepEqual(exp.rom.calls.map(i => i.action), ['start', 'run']);
  assert(exp.rows.some(r => r.type === 'agent_decision' && r.error?.code === 'invalid_call_id' && r.executed === 0));
});

test('separate consecutive and total correction limits across confirmed progress', async () => {
  const parallel = propose(save, enter);
  const success = experiment(start, parallel, propose(save), parallel, propose(save), parallel, propose(enter), finish);
  assert.equal((await success.run()).status, 'verified');
  assert.deepEqual(success.rom.calls.map(c => c.action), ['start', 'save', 'save', 'run']);
  const repeated = experiment(start, parallel, { text: 'no tool' }, propose(['press_key']));
  assert.equal((await repeated.run()).status, 'partial');
  assert.equal(repeated.bodies.length, 4);
  assert.deepEqual(repeated.rom.calls.map(c => c.action), ['start']);
  const lookups = Array.from({ length: 6 }, (_, i) => propose(['search_manual', { query: 'page ' + i }]));
  const alternating = experiment(start, ...lookups.flatMap(lookup => [parallel, lookup]), parallel);
  assert.equal((await alternating.run()).status, 'partial');
  assert.equal(alternating.bodies.length, 14);
  assert.deepEqual(alternating.rom.calls.map(c => c.action), ['start']);
  assert.equal(alternating.rows.filter(r => r.type === 'sandbox_step' && r.stage === 'manual').length, 6);
});

test('charge failed SDK proposals, honor iteration limits and preserve provider or foreground stops', async () => {
  const bad = propose(['press_key']);
  const budget = experiment(start, { ...bad, tokens: 499_900 });
  assert.match((await budget.run()).answer, /budget/i);
  assert.equal(budget.bodies.length, 2);
  const last = experiment(start, bad);
  last.params.options = { maxIterations: 2 };
  assert.equal((await last.run()).status, 'partial');
  assert.equal(last.bodies.length, 2);
  for (const reason of ['length', 'error']) {
    const failed = experiment(start, { ...bad, reason });
    assert.equal((await failed.run()).status, 'partial');
    assert.equal(failed.bodies.length, 2);
  }
  const foreground = experiment(bad);
  foreground.params.sandboxOnly = false;
  assert.equal((await foreground.run()).status, 'rejected');
  assert.equal(foreground.bodies.length, 1);
  assert.equal(foreground.rom.calls.length, 0);
});

test('aborted or superseded responses cannot enter proposal recovery', async () => {
  const abort = new AbortController();
  const cancelled = experiment(start, () => { abort.abort(); return propose(['press_key']); });
  cancelled.params.signal = abort.signal;
  await assert.rejects(cancelled.run(), { reason: 'cancelled' });
  const stale = experiment(start, () => { stale.sandbox.begin(); return propose(['press_key']); });
  assert.equal((await stale.run()).status, 'partial');
  for (const exp of [cancelled, stale]) {
    assert.equal(exp.bodies.length, 2);
    assert.deepEqual(exp.rom.calls.map(c => c.action), ['start']);
  }
});
