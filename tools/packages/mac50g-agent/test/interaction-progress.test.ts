import assert from 'node:assert/strict';
import test from 'node:test';
import { TaskHistory } from '../src/interaction/history.js';
import { runInteraction } from '../src/interaction/run.js';
import { createProvider } from '../src/providers/factory.js';
import { ModelProposalError } from '../src/providers/models.js';
import type { LLMProvider, LLMResponse } from '../src/providers/provider.js';
import { SandboxSession } from '../src/sandbox/session.js';
import { PrivateROM } from './sandbox-fixture.js';

const usage = { inputTokens: 8, outputTokens: 2 };
const tool = { name: 'operate_calculator', inputSchema: { properties: { steps: {}, purpose: {} } } };
const call = (name: string, args: Record<string, unknown> = {}): LLMResponse => ({
  kind: 'tool_calls', calls: [{ name, id: crypto.randomUUID(), arguments: args }], usage,
});

function fixture() {
  const history = new TaskHistory();
  const events: Record<string, unknown>[] = [];
  const requests: Parameters<LLMProvider['complete']>[0][] = [];
  const provider = (step: (turn: number) => LLMResponse): LLMProvider => ({
    name: 'script', listModels: async () => [],
    async complete(request) { return step(requests.push(request)); },
  });
  const run = (model: LLMProvider, maxCalls: number, sandbox?: SandboxSession) => runInteraction({
    intent: '你手动输入一个矩阵，方阵，然后 4 维，并计算其秩', language: 'en', provider: model, sandbox,
    log: { runId: 'test', file: '', flush: async () => {}, write: (type, data) => events.push({ type, ...data }) },
    openCalculator: async () => assert.fail('Unexpected live device access'),
  }, {
    history, share: true, budget: { maxCalls, maxTokens: maxCalls * 10 },
    review: async () => assert.fail('Automatic resubmission prompted for more budget'),
  });
  return { history, events, requests, provider, run };
}

test('The SDK rejects unavailable tools before dispatch, reports the current choices and stops unchanged retries', async () => {
  const f = fixture();
  const outbound: string[] = [];
  const model = 'offline';
  const provider = createProvider('deepseek', { model, apiKey: 'fixture', baseURL: 'https://invalid.invalid',
    protocol: 'chat', vision: false, stream: false, fetch: async (_, init) => {
      const n = outbound.push(String(init?.body));
      const message = { role: 'assistant', content: null, reasoning_content: 'hidden diagnostics',
        tool_calls: [{ id: 'attempt-' + n, type: 'function', function: {
          name: 'untrusted_tool_' + n, arguments: JSON.stringify({ id: n, field: 'untrusted details' }),
        } }] };
      return Response.json({ model, choices: [{ index: 0, message, finish_reason: 'tool_calls' }],
        usage: { prompt_tokens: 8, completion_tokens: 2 } });
    } });
  const result = await f.run(provider, 2);
  assert.equal(outbound.length, 2);
  assert.equal(result.status, 'rejected');
  assert.equal(result.answerDelivered, false);
  assert.deepEqual(result.keys, []);
  assert.match(outbound[1], /tool_not_available.*Available tools.*read_calculator/);
  assert.doesNotMatch(JSON.stringify([outbound, f.events, f.history.lookup({ turn: 1 }), result]),
    /untrusted_tool_|untrusted details|hidden diagnostics/);
  const decisions = f.events.filter(event => event.stage === 'proposal');
  assert.deepEqual(decisions.map(event => event.status), ['retry', 'blocked']);
  assert.equal(f.events.at(-1)?.tokens, 20);
  assert.equal(f.events.at(-1)?.calls, 2);
});

test('Changing JSON order or narration cannot conceal a rejected action alternating with a different protocol error', async () => {
  const f = fixture();
  const result = await f.run(f.provider(turn => {
    if (turn === 2) return { kind: 'tool_calls', calls: [], usage };
    const input = turn === 1 ? { steps: [{ key: 'secret', ms: 10 }], purpose: 'first' }
      : { purpose: 'different', steps: [{ ms: 10, key: 'secret' }] };
    throw new ModelProposalError('invalid_tool_arguments', usage, { tool, input });
  }), 3);
  assert.equal(result.status, 'rejected');
  assert.equal(f.requests.length, 3);
  assert.match(f.requests[1].system, /operate_calculator received steps=array\[1\]/);
  assert.doesNotMatch(JSON.stringify([f.requests, f.events, f.history.lookup({ turn: 1 })]), /secret/);
});

test('Different corrections remain available and real observations reopen an earlier proposal', async () => {
  const f = fixture();
  const result = await f.run(f.provider(turn => {
    if (turn === 5) return call('read_task_history');
    if (turn === 7) return { kind: 'final', text: 'Reviewed the available evidence.', usage };
    const input = { steps: [turn === 6 ? 1 : turn] };
    throw new ModelProposalError('invalid_tool_arguments', usage, { tool, input });
  }), 7);
  assert.equal(result.status, 'answered');
  assert.equal(f.requests.length, 7);
  assert.equal(new Set(f.requests.slice(0, 5).map(request => request.system)).size, 5);
});

test('Repeated withheld private answers end with no delivery or budget renewal', async () => {
  const f = fixture();
  const result = await f.run(f.provider(turn => turn === 1 ? call('start_sandbox', { source: 'clean' })
    : { kind: 'final', text: 'private result ' + turn, usage }), 3, new SandboxSession(new PrivateROM()));
  assert.equal(f.requests.length, 3);
  assert.match(f.requests[2].system, /withheld/);
  assert.doesNotMatch(result.answer, /private result/);
  assert.equal(result.answerDelivered, false);
  assert.equal(result.status, 'partial');
});

test('A tool rejection includes the stable receipt even when call IDs and budget counters change', async () => {
  const f = fixture();
  const result = await f.run(f.provider(turn => call('operate_calculator', {
    purpose: 'Try ' + turn, steps: [],
  })), 2);
  assert.equal(f.requests.length, 2);
  assert.equal(result.status, 'rejected');
  assert.equal(result.toolCallCount, 2);
  assert.deepEqual(result.keys, []);
});
