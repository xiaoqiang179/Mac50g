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
import { claim, PrivateROM } from './sandbox-fixture.js';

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

function fixture(steps: Array<Choice | ((request: Request) => Choice)>, access: 'inspect' | 'explore' = 'explore') {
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
        const [name, args = {}, usage] = typeof action === 'function' ? action(req) : action;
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
    req => ['finish_sandbox', { ...claim(receipt(req).receipt), restores: 1 }]]);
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
  assert.match(result.answer, /Sandbox only/);
  assert.match(result.answer, /Confirmed checkpoint restores 1/);
  assert.deepEqual(result.keys, []);
  assert.deepEqual(exp.queries, [{ query: exp.params.intent }, manual[1],
    { block: 'block-1', adjacent: 'next' }, { block: 'block-1', page: 42 }]);
  assert(exp.requests[0].tools.some(t => t.name === 'execute_sequence'));
  for (const req of exp.requests.slice(1)) {
    assert(!req.tools.some(t => ['execute_sequence', 'read_calculator', 'finish_task', 'start_sandbox'].includes(t.name)));
    assert.doesNotMatch(JSON.stringify(req.messages), /paperID|nibblesBase64|instance|sessionID/);
    assert.equal(req.messages[0].role, 'user');
    assert(req.messages.length <= 13);
  }
  assert.match(JSON.stringify(exp.requests[3].messages), /Too Few Arguments/);
  assert.match(JSON.stringify(exp.requests[4].messages), /Original passage 2/);
  const steps = exp.rows.filter(r => r.type === 'sandbox_step');
  assert.equal(steps.length, 9);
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
  assert.equal(exp.events.filter(e => e.type === 'tool_result').length, 10);
  assert.doesNotMatch(JSON.stringify(exp.events), /sessionID|paperID|nibblesBase64|2 3 \+/);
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
    const report = claim(receipt(req).receipt);
    report.checks.push({ status: 'met', requirement: 'Observe a failure', evidence: [recovery.receipt],
      finding: 'Observed Too Few Arguments before recovery.' });
    return ['finish_sandbox', { ...report, restores: 1 }];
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
    return ['finish_sandbox', { ...claim(receipt(req).receipt), restores: 2 }];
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
    return ['finish_sandbox', claim(verified.receipt)];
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
    return ['finish_sandbox', claim(receipt(req).receipt)];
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
  }, enter, req => ['finish_sandbox', claim(receipt(req).receipt)]]);
  const complete = exp.params.provider.complete;
  let rejected = false;
  exp.params.provider.complete = async req => {
    if (exp.requests.length !== 1 || rejected) return complete(req);
    rejected = true;
    return { kind: 'tool_calls', calls: [manual, enter].map(([name, args], index) =>
      ({ name, arguments: args!, id: 'parallel-' + index })) };
  };
  assert.equal((await exp.run()).status, 'verified');
  assert.equal(exp.queries.length, 2);
  assert.deepEqual(exp.native.calls.map(i => i.action), ['start', 'run']);
  assert(exp.rows.some(r => r.type === 'agent_decision' && r.status === 'retry' && r.executed === 0));
});

test('two rejected references cannot consume the sole read-only claim correction', async () => {
  let current = '';
  const bad: Choice = ['search_manual', { block: 'unknown', adjacent: 'next' }];
  const exp = fixture([start, enter, req => {
    current = receipt(req).receipt;
    return bad;
  }, bad, manual, () => ['finish_sandbox', { ...claim(current), answer: 'Result {{1}}' }], req => {
    assert.deepEqual(req.tools.map(t => t.name), ['finish_sandbox']);
    assert.match(JSON.stringify(req.messages.at(-1)), /Include the letter f/);
    return ['finish_sandbox', claim(current)];
  }]);
  const lookup = exp.params.sandboxLookup!;
  exp.params.sandboxLookup = async request => {
    if ('block' in request) throw new TypeError('Unknown reference');
    return lookup(request);
  };
  assert.equal((await exp.run()).verified, true);
  assert.deepEqual(exp.rows.filter(r => r.type === 'sandbox_step' && r.status === 'rejected').map(r => r.error.code),
    ['invalidReference', 'invalidReference', 'invalidClaim']);
  assert.deepEqual(exp.native.calls.map(c => c.action), ['start', 'run']);
});

test('a mode readback can correct an unbound value placeholder without another key', async () => {
  let current = '';
  const mode = (answer: string): Choice => ['finish_sandbox', { receipt: current, values: [], printed: false, answer,
    checks: [{ status: 'met', evidence: [current], finding: 'GRD', requirement: 'Report the header' }] }];
  const exp = fixture([start, enter, req => {
    current = receipt(req).receipt;
    return mode('GRD {{f1}}');
  }, req => {
    assert.deepEqual(req.tools.map(t => t.name), ['finish_sandbox']);
    assert.match(JSON.stringify(req.messages.at(-1)), /remove all .* placeholders/);
    return mode('GRD');
  }]);
  exp.native.change = frame => {
    delete frame.stack;
    frame.display!.kind = 'algebraic';
    frame.display!.text = "GRD XYZ HEX R= 'X' ALG\n{HOME}";
  };
  assert.equal((await exp.run()).verified, true);
  assert.deepEqual(exp.native.calls.map(c => c.action), ['start', 'run']);
});

test('a claim correction can never replay input or cite an abandoned branch', async () => {
  for (const correction of [enter, ['finish_sandbox', claim('s1')] as Choice]) {
    let old = '';
    const exp = fixture([start, req => { old = receipt(req).receipt; return save; }, restore,
      req => ['finish_sandbox', { ...claim(old), receipt: receipt(req).receipt, restores: 1 }],
      req => {
        assert.deepEqual(req.tools.map(t => t.name), ['finish_sandbox']);
        return correction;
      }, req => {
        // An unavailable input tool cannot expand the correction's authority.
        assert.deepEqual(req.tools.map(t => t.name), ['finish_sandbox']);
        return ['finish_sandbox', claim('s1')];
      }]);
    const result = await exp.run();
    assert.equal(result.verified, false);
    assert.deepEqual(exp.native.calls.map(i => i.action), ['start', 'save', 'restore']);
  }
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
