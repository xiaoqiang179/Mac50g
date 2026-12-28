import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AgentEvent } from '../src/events.js';
import { runAssistant, type AssistantParams } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import { emptyHandbook } from '../src/handbook-content.js';
import type { HandbookRequest } from '../src/handbook.js';
import { assistantTimeout } from '../src/limits.js';
import type { LLMProvider, ModelUsage } from '../src/providers/provider.js';
import { SandboxSession } from '../src/sandbox/session.js';
import { TraceEncoder } from '../src/trace-log.js';
import { PrivateROM } from './sandbox-fixture.js';

type Request = Parameters<LLMProvider['complete']>[0];
type Choice = [name: string, args?: Record<string, unknown>, usage?: ModelUsage];
const start: Choice = ['start_sandbox'];
const read: Choice = ['read_sandbox'];
const save: Choice = ['sandbox_checkpoint', { action: 'save' }];
const enter: Choice = ['sandbox_keys', { segments: [{ gestures: ['enter'] }] }];
const pause: Choice = ['pause_request', { reason: 'unsupported' }];
const manual: Choice = ['search_manual', { query: 'program editor' }];
const restore: Choice = ['sandbox_checkpoint', { action: 'restore', checkpoint: 'c1' }];

function receipt(request: Request) {
  const last = request.messages.at(-1)!;
  assert(last.role === 'tool_result' && Array.isArray(last.content));
  assert.equal(last.content[0].type, 'text');
  return JSON.parse(last.content[0].text);
}

function fixture(steps: Array<string | Choice | ((request: Request) => Choice | string)>, access: 'inspect' | 'explore' = 'explore') {
  const native = new PrivateROM();
  const sandbox = new SandboxSession(native, undefined, access);
  const requests: Request[] = [];
  const queries: HandbookRequest[] = [];
  const events: AgentEvent[] = [];
  const rows: Record<string, any>[] = [];
  const encoder = new TraceEncoder('probe');
  const forbidden = async () => assert.fail('Unexpected foreground access');
  const params: AssistantParams = {
    sandbox, sandboxOnly: true, intent: 'Run an experiment.', language: 'en',
    checkpoint: createCheckpoint(), openCalculator: forbidden, confirmClear: forbidden, sequenceReview: { confirm: forbidden },
    log: { trace: true, runId: 'probe', file: '', flush: async () => {},
      write: (type, data) => rows.push(JSON.parse(encoder.encode(type, data ?? {}))) },
    onEvent(event) { events.push(event); },
    async sandboxLookup(request) {
      queries.push(request);
      const ref = { id: 'block-1', edition: 'edition-1', bookId: 'guide', pdf: 'guide.pdf',
        startPage: 42, endPage: 43, regionPages: [] };
      const context = emptyHandbook();
      context.summary.blocks.push(ref);
      return { ...context, references: [ref], parts: [{ type: 'text', text: 'Original passage ' + queries.length }] };
    },
    provider: {
      name: 'script', listModels: async () => [],
      async complete(req) {
        const action = steps[requests.length];
        requests.push(req);
        assert(action, 'Unexpected model call');
        const next = typeof action === 'function' ? action(req) : action;
        if (typeof next === 'string') return { kind: 'final', text: next };
        const [name, args = {}, usage] = next;
        return { kind: 'tool_calls', calls: [{ id: 'op-' + requests.length, name, arguments: args }], usage };
      },
    },
  };
  return { params, sandbox, native, requests, queries, events, rows, run: () => runAssistant(params) };
}

test('an unlimited foreground preset cannot remove the wall clock bound from a sandbox turn', () => {
  assert.equal(assistantTimeout(Infinity, false), Infinity);
  assert.equal(assistantTimeout(undefined, true), 180_000);
  assert.equal(assistantTimeout(undefined, true, true), 600_000);
  for (const ms of [Infinity, 0, NaN, 750_000]) assert.equal(assistantTimeout(ms, true), 600_000);
  assert.equal(assistantTimeout(2_500, true, true), 2_500);
});

test('the same planner chooses a sandbox, follows manual blocks and recovers from a ROM error', async () => {
  const exp = fixture([start, save, enter, manual, ['search_manual', { block: 'block-1', adjacent: 'next' }],
    restore, ['search_manual', { block: 'block-1', page: 42 }], ['sandbox_program', { operation: 'enter', text: '2 3 +' }],
    'The sandbox returned 5.']);
  exp.params.sandboxOnly = false;
  exp.native.change = (frame, input) => {
    if (input.action !== 'run') return;
    frame.outcome = 'romError';
    frame.display!.text = 'Too Few Arguments';
    frame.display!.kind = 'error';
    delete frame.stack;
  };
  const result = await exp.run();
  assert.equal(result.status, 'verified');
  assert.equal(result.sandbox?.attempt, 2);
  assert.equal(result.stack?.text, '5');
  assert.equal(result.answer, 'The sandbox returned 5.');
  assert.equal(result.answerDelivered, true);
  assert.equal(result.sandbox?.restores, 1);
  assert.equal(result.sandbox?.restarts, 0);
  assert.deepEqual(result.keys, []);
  assert.deepEqual(exp.queries, [manual[1],
    { block: 'block-1', adjacent: 'next' }, { block: 'block-1', page: 42 }]);
  assert(exp.requests[0].tools.some(t => t.name === 'execute_sequence'));
  for (const req of exp.requests.slice(1)) {
    assert(!req.tools.some(t => ['execute_sequence', 'read_calculator', 'finish_task', 'finish_sandbox', 'start_sandbox'].includes(t.name)));
    assert.doesNotMatch(JSON.stringify(req.messages), /paperID|nibblesBase64|instance|sessionID/);
    assert.equal(req.messages[0].role, 'user');
    assert(req.messages.length <= 13);
  }
  assert.match(JSON.stringify(exp.requests[3].messages), /Too Few Arguments/);
  for (const req of exp.requests.slice(0, 4)) assert.doesNotMatch(JSON.stringify(req.messages), /Original passage/);
  assert.match(JSON.stringify(exp.requests[4].messages), /Original passage 1/);
  const steps = exp.rows.filter(r => r.type === 'sandbox_step');
  assert.equal(steps.length, 8);
  for (const step of steps) {
    assert.equal(step.role, 'sandbox');
    const start = exp.rows.find(r => step.parentId === r.eventId)!;
    assert.equal(start.type, 'tool_start');
    assert.equal(start.id, step.toolCallId);
    assert.equal(step.instance, exp.native.instance);
  }
  assert.equal(steps[2].edges.length, 2);
  assert.equal(steps[2].status, 'error');
  assert.equal(steps[2].stack, null);
  assert(steps[2].image.data.$image);
  assert.equal(steps[3].references[0].pdf, 'guide.pdf');
  assert.notEqual(steps[5].session, steps[2].session);
  assert.equal(steps[5].recovery.receipt, steps[5].receipt);
  assert.equal(steps[5].recovery.diagnostics[0].error, 'Too Few Arguments');
  assert.deepEqual(receipt(exp.requests[6]).recovery, steps[5].recovery);
  assert.equal(steps[7].text, '2 3 +');
  assert.equal(exp.rows.at(-1)?.route, 'sandbox');
  assert.equal(exp.events.filter(e => e.type === 'tool_result').length, 8);
  assert.doesNotMatch(JSON.stringify(exp.events), /sessionID|paperID|nibblesBase64|2 3 \+/);
});

test('the S7 repair of 14 2 * - can deliver 19 without any predeclared task or closing tool', async () => {
  const submit = (text: string): Choice => ['sandbox_program', { operation: 'enter', text }];
  const evaluate: Choice = ['sandbox_program', { operation: 'evaluate' }];
  const answer = 'The subtraction needs another operand. I added 9 before subtraction and read 19.';
  const exp = fixture([start, submit('14 2 * -'), evaluate, req => {
    assert.equal(receipt(req).outcome, 'romError');
    assert.match(receipt(req).display.text, /Too Few Arguments/);
    return manual;
  }, ['sandbox_keys', { segments: [{ gestures: ['backspace'] }] }], submit('14 2 * 9 -'), evaluate, req => {
    assert.equal(receipt(req).stack.levels[0].value, '19');
    return answer;
  }]);
  exp.params.intent = 'Run « 14 2 * - » on empty, then fix it to double 14 and subtract 9. Run the correction.';
  let body = '';
  exp.native.change = (frame, input) => {
    frame.stack = [];
    frame.display!.text = '1:';
    if (input.action === 'run') frame.confirmed = [['backspace']];
    if (input.operation === 'enter') {
      body = String(input.text);
      frame.display!.text = '1: « ' + body + ' »';
      frame.stack = [Buffer.from([13, 9, 13, 2, 0]).toString('base64')];
    }
    if (input.operation !== 'evaluate') return;
    frame.confirmed = [['evaluate']];
    frame.evaluation = { position: 1, depth: 0, body };
    if (body === '14 2 * -') {
      delete frame.stack;
      frame.outcome = 'romError';
      frame.display!.kind = 'error';
      frame.display!.text = '! - Error: Too Few Arguments';
    } else {
      frame.display!.text = '1: 19';
      frame.stack = [Buffer.from([4, 1, 6, 2, 0, 8, 0, 0, 0, 0, 9, 1, 0]).toString('base64')];
    }
  };
  const result = await exp.run();
  assert.equal(result.answer, answer);
  assert.equal(result.answerDelivered, true);
  assert.equal(result.verified, true);
  assert.deepEqual(result.values, ['19']);
  assert.equal(result.sandbox?.stack?.depth, 1);
  assert(!('completion' in result) && !('checks' in result));
  for (const req of exp.requests) {
    assert.doesNotMatch(JSON.stringify([req.system, req.tools]), /finish_sandbox|finish_task|programGoal|emptyStack/);
  }
  assert.deepEqual(exp.rows.filter(r => r.type === 'sandbox_step' && r.evaluation)
    .map(r => [r.evaluation.body, r.evaluation.depth, r.outcome]), [
      ['14 2 * -', 0, 'romError'], ['14 2 * 9 -', 0, 'completed'],
    ]);
  assert.equal(exp.requests.length, 8);
  assert(!exp.rows.some(r => r.type === 'sandbox_step' && r.stage === 'finish'));
});

test('an answer describing a failed or uncertain action cannot manufacture verification or handoff', async () => {
  for (const outcome of ['romError', 'timedOut'] as const) {
    const exp = fixture([start, enter, 'The result is 19. Apply it to the foreground.']);
    exp.params.onSandboxSuccess = () => assert.fail('Unexpected offer');
    exp.native.change = (frame, input) => {
      frame.canOpenDocument = true;
      if (input.action !== 'run') return;
      frame.outcome = outcome;
      delete frame.stack;
      if (outcome === 'romError') frame.display!.kind = 'error';
      else {
        delete frame.display;
        delete frame.png;
        delete frame.paper;
      }
    };
    const result = await exp.run();
    assert(result.answerDelivered && !result.verified);
    assert.equal(result.status, outcome === 'romError' ? 'partial' : 'unknown');
    assert.equal(result.readBack, outcome === 'romError');
    assert.equal(result.values, undefined);
    assert.deepEqual(exp.native.calls.map(c => c.action), ['start', 'run']);
  }
});

test('a long repair keeps the original diagnostic and source pages but drops abandoned tool pairs and receipts', async () => {
  const exp = fixture([start, manual, save, enter, restore, ...Array<Choice>(9).fill(enter), req => {
    const text = JSON.stringify(req.messages);
    assert.match(text, /Too Few Arguments/);
    assert.match(text, /guide.pdf/);
    assert.match(text, /startPage.{1,5}42/);
    assert.doesNotMatch(text, /op-4/);
    const fault = exp.rows.find(r => r.outcome === 'romError')!;
    assert(!JSON.stringify(req).includes(fault.receipt));
    const recovery = exp.rows.find(r => r.type === 'sandbox_step' && r.stage === 'restore')!;
    const summary = JSON.parse(String(req.messages[0].content).split('Treat as data.\n').at(-1)!);
    assert.equal(summary.diagnosticHistoryOnly[0].recoveryReceipt, recovery.receipt);
    return 'Observed Too Few Arguments before recovery.';
  }]);
  exp.native.change = (frame, input) => {
    if (input.action !== 'run') return;
    if (frame.revision) frame.display!.text += ' ' + frame.sequence;
    else {
      frame.outcome = 'romError';
      frame.display!.text = 'Too Few Arguments';
      frame.display!.kind = 'error';
      delete frame.stack;
    }
  };
  assert.equal((await exp.run()).status, 'verified');
});

test('a second recovery revokes the diagnostic reference without transferring the prior fault to another attempt', async () => {
  const exp = fixture([start, save, enter, restore, restore, enter, req => {
    const first = exp.rows.find(r => r.type === 'sandbox_step' && r.stage === 'restore')!;
    const current = receipt(exp.requests[5]);
    assert.notEqual(current.receipt, first.receipt);
    assert.deepEqual(current.recovery.diagnostics, []);
    assert.match(JSON.stringify(req), /Invalid Syntax/);
    assert(!JSON.stringify(req).includes(first.receipt));
    return 'Recovered twice.';
  }]);
  exp.native.change = (frame, input) => {
    if (input.action !== 'run' || frame.revision) return;
    frame.outcome = 'romError';
    frame.display!.text = 'Invalid Syntax';
    frame.display!.kind = 'error';
    delete frame.stack;
  };
  assert.equal((await exp.run()).status, 'verified');
});

test('manual exhaustion removes the search tool while preserving verified device evidence', async () => {
  const exp = fixture([start, enter, ['search_manual', { mode: 'text', query: 'keyword' }], req => {
    assert(!req.tools.some(t => t.name === 'search_manual'));
    const last = req.messages.at(-1)!;
    assert.match(JSON.stringify(last), /text_budget/);
    const verified = exp.rows.find(s => s.type === 'sandbox_step' && s.stage === 'run')!;
    assert(verified.receipt);
    return 'Read 5.';
  }]);
  exp.params.sandboxLookup = async request => {
    if ('query' in request && request.query === 'keyword') assert.equal(request.mode, 'text');
    return { ...emptyHandbook(['text_budget']), references: [] };
  };
  assert.equal((await exp.run()).status, 'verified');
});

test('a rejected guard sends no keys and saving a checkpoint does not count as an unchanged input', async () => {
  const exp = fixture([start, save, enter, enter, req => {
    assert.match(receipt(req).precondition, /BEFORE/);
    return 'The screen had changed.';
  }]);
  exp.native.change = (frame, input) => {
    if (input.action === 'run') Object.assign(frame, { submitted: 0, confirmed: [], edges: [], outcome: 'screenChanged' });
  };
  assert.equal((await exp.run()).status, 'readback');
  assert(!exp.rows.some(s => s.type === 'sandbox_step' && s.edges?.length));
});

test('a parallel proposal runs no part of the group and permits a bounded serial correction', async () => {
  const exp = fixture([start, req => {
    assert.match(req.system, /None ran/);
    return manual;
  }, enter, 'Observed 5.']);
  const complete = exp.params.provider.complete;
  let rejected = false;
  exp.params.provider.complete = async req => {
    if (exp.requests.length !== 1 || rejected) return complete(req);
    rejected = true;
    return { kind: 'tool_calls', calls: [manual, enter].map(([name, args], index) =>
      ({ name, arguments: args!, id: 'parallel-' + index })) };
  };
  assert.equal((await exp.run()).status, 'verified');
  assert.deepEqual(exp.queries, [manual[1]]);
  assert.deepEqual(exp.native.calls.map(i => i.action), ['start', 'run']);
  assert(exp.rows.some(r => r.type === 'agent_decision' && r.status === 'retry' && r.executed === 0));
});

test('an answer after bad manual references uses no template expansion, claim correction or extra input', async () => {
  const bad: Choice = ['search_manual', { block: 'unknown', adjacent: 'next' }];
  const exp = fixture([start, enter, bad, bad, manual, 'Literal {{1}} and {{f1}}.']);
  const lookup = exp.params.sandboxLookup!;
  exp.params.sandboxLookup = async request => {
    if ('block' in request) throw new TypeError('Unknown reference');
    return lookup(request);
  };
  const result = await exp.run();
  assert.equal(result.answer, 'Literal {{1}} and {{f1}}.');
  assert.equal(result.stack?.text, '5');
  assert.deepEqual(exp.rows.filter(r => r.type === 'sandbox_step' && r.status === 'rejected').map(r => r.error.code),
    ['invalidReference', 'invalidReference']);
  assert.deepEqual(exp.native.calls.map(c => c.action), ['start', 'run']);
});

test('the GRD header needs no numeric value or final declaration', async () => {
  const exp = fixture([start, enter, 'The header shows GRD.']);
  exp.native.change = frame => {
    delete frame.stack;
    frame.display!.kind = 'algebraic';
    frame.display!.text = "GRD XYZ HEX R= 'X' ALG\n{HOME}";
  };
  const result = await exp.run();
  assert.equal(result.answer, 'The header shows GRD.');
  assert.equal(result.answerDelivered, true);
  assert.equal(result.verified, true);
  assert.equal(result.sandbox?.algebraicValue, undefined);
  assert.equal(result.sandbox?.stack, null);
  assert.equal(exp.requests.length, 3);
});

test('restoring a branch disqualifies a previous input, regardless of what the answer claims', async () => {
  const exp = fixture([start, save, enter, restore, 'My previous result was accepted.']);
  exp.native.change = frame => { frame.canOpenDocument = true; };
  exp.params.onSandboxSuccess = () => assert.fail('The old branch must not offer a handoff.');
  const result = await exp.run();
  assert.equal(result.answerDelivered, true);
  assert.equal(result.verified, false);
  assert.equal(result.status, 'readback');
  assert.equal(result.sandbox?.attempt, 2);
  assert.deepEqual(exp.native.calls.map(i => i.action), ['start', 'save', 'run', 'restore']);
});

test('the private target excludes foreground commands, device overrides, approval and legacy shortcuts', async () => {
  for (const intent of ['clear stack', '/resume', '/recap', 'run']) {
    for (const forbidden of ['execute_sequence', 'read_calculator', 'finish_task', 'read_recap']) {
      const exp = fixture([start, [forbidden], pause]);
      exp.params.intent = intent;
      assert.equal((await exp.run()).verified, false);
      assert.deepEqual(exp.native.calls.map(c => c.action), ['start']);
      assert(!exp.requests[0].tools.some(t => t.name === forbidden));
    }
  }
  for (const mode of ['disabled', 'unavailable', 'trial']) {
    const exp = fixture([]);
    if (mode === 'disabled') exp.params.options = { deviceAccess: 'disabled' };
    if (mode === 'unavailable') exp.params.sandbox = undefined;
    if (mode === 'trial') {
      exp.params.sequenceReview = undefined;
      exp.params.sequenceTrial = { revision: 'r', ready: true, readOnly: true };
    }
    assert.equal((await exp.run()).status, 'rejected');
    assert.equal(exp.native.calls.length, 0);
    assert.equal(exp.queries.length, 0);
  }
  const readOnly = fixture([start, enter, pause], 'inspect');
  readOnly.params.sandboxOnly = false;
  assert.equal((await readOnly.run()).verified, false);
  assert.equal(readOnly.native.calls.length, 1);
  assert(!readOnly.requests[1].tools.some(t => ['sandbox_keys', 'sandbox_checkpoint', 'sandbox_program'].includes(t.name)));
});

test('stagnation, manual loops, token and device limits stop before another mutation', async () => {
  for (const steps of [[start, read, read, read], [start, manual, manual, manual],
    [start, ['sandbox_keys', enter[1], { inputTokens: 500001 }] as Choice]]) {
    const exp = fixture(steps);
    const result = await exp.run();
    assert.equal(result.status, 'partial');
    assert.match(result.answer, /Repeated|budget/);
    assert(!exp.native.calls.some(c => c.action === 'run'));
  }
  const exp = fixture([start, enter]);
  exp.native.change = (frame, input) => {
    if (input.action !== 'run') return;
    Object.assign(frame, { outcome: 'stopped', stop: 'input', stack: undefined, png: undefined, display: undefined,
      paper: undefined, paperID: undefined, paperText: undefined, paperLines: undefined, graphicsLines: undefined });
  };
  const stopped = await exp.run();
  assert.match(stopped.answer, /resource limit/);
  assert(!stopped.readBack && !stopped.sandbox?.image);
});

test('lost or foreign observations stop writes without substituting an earlier success', async () => {
  for (const changes of [{ role: 'foreground', secret: 'unsent' }, { stack: undefined }, { png: undefined }]) {
    const exp = fixture([start, enter]);
    exp.native.change = (frame, input) => { if (input.action === 'run') Object.assign(frame, changes); };
    const result = await exp.run();
    assert(!result.verified && !result.readBack);
    assert.equal(result.stack, undefined);
    assert.equal(result.sandbox?.receipt, undefined);
    assert.equal(exp.native.calls.length, 2);
    assert.doesNotMatch(JSON.stringify(exp.rows), /unsent/);
  }
});

test('a cancelled device request has no retry, fallback or foreground keys', async () => {
  const exp = fixture([start, enter]);
  const controller = new AbortController();
  exp.params.signal = controller.signal;
  exp.native.change = (_, input) => { if (input.action === 'run') controller.abort(); };
  await assert.rejects(exp.run(), { reason: 'cancelled', keys: [] });
  assert(exp.rows.some(row => row.type === 'sandbox_step' && row.status === 'interrupted'));
  assert.equal(exp.native.calls.length, 2);
  assert.deepEqual(exp.events.filter(e => e.type === 'cancelled').map(e => e.keys), [[]]);
});

test('a manual search can precede device selection without creating a private session or a write grant', async () => {
  const exp = fixture([manual, req => {
    assert.deepEqual(exp.native.calls, []);
    assert(req.tools.some(t => t.name === 'start_sandbox'));
    assert(req.tools.some(t => t.name === 'execute_sequence'));
    assert.match(JSON.stringify(req.messages), /Original passage 1/);
    return start;
  }, ['search_manual', { block: 'block-1', page: 42 }], req => {
    assert(!req.tools.some(t => t.name === 'execute_sequence'));
    assert.match(JSON.stringify(req.messages), /Original passage 1/);
    assert.match(JSON.stringify(req.messages), /Original passage 2/);
    return 'Inspected the screen.';
  }]);
  exp.params.sandboxOnly = false;
  const result = await exp.run();
  assert.equal(result.status, 'readback');
  assert.equal(exp.queries.length, 2);
  assert.deepEqual(exp.native.calls.map(c => c.action), ['start']);
  assert.equal(exp.rows.filter(r => r.type === 'sandbox_step' && r.stage === 'manual').length, 1);
  assert.equal(exp.rows.filter(r => r.type === 'manual_context' && r.phase === 'agent').length, 2);
});

test('a rejected parallel search cannot open either device or leak arguments on the retry', async () => {
  const exp = fixture([]);
  exp.params.sandboxOnly = false;
  let calls = 0;
  exp.params.provider.complete = async req => {
    if (!calls++) return { kind: 'tool_calls', calls: [
      { id: 'a', name: 'start_sandbox', arguments: {} },
      { id: 'b', name: 'search_manual', arguments: { query: 'private-query' } },
    ] };
    assert.match(req.system, /Rejected 2 simultaneous calls/);
    assert.doesNotMatch(JSON.stringify(req), /private-query/);
    assert(req.tools.some(t => t.name === 'execute_sequence'));
    assert(req.tools.some(t => t.name === 'start_sandbox'));
    return { kind: 'final', text: 'No input was submitted.' };
  };
  const result = await exp.run();
  assert.equal(result.status, 'answered');
  assert.equal(result.sandbox, undefined);
  assert.equal(calls, 2);
  assert.deepEqual(exp.native.calls, []);
  assert.deepEqual(exp.queries, []);
});
