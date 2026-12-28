import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant, type AssistantParams } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import { emptyHandbook } from '../src/handbook-content.js';
import { localAnswer } from '../src/recap.js';

function setup(intent: string) {
  const checkpoint = createCheckpoint();
  const events: Record<string, unknown>[] = [];
  const params: AssistantParams = {
    intent, checkpoint,
    log: { trace: true, runId: 'test', file: '', async flush() {}, write(type, data) { events.push({ type, ...data }); } },
    sequenceReview: { async confirm() { return assert.fail('Early local completion must skip approval'); } },
    provider: { name: 'mock', async listModels() { return []; },
      async complete() { return assert.fail('Early local completion must skip the model'); } },
    async openCalculator() { return assert.fail('Early local completion must skip the calculator'); },
  };
  const end = () => {
    assert.equal(events.filter(e => e.type === 'run_end').length, 1);
    assert.equal(events.at(-1)?.type, 'run_end');
    assert.equal(typeof events.at(-1)?.durationMs, 'number');
    return events.at(-1)!;
  };
  return { params, checkpoint, events, end };
}

test('Explicit cancellation clears pending questions, preserves the original answer, and ends the run', async () => {
  const { params, checkpoint, end } = setup('/cancel');
  checkpoint.setSequenceQuestion({ original: '计算', question: '数值？' });
  const result = await runAssistant(params);
  assert.equal(checkpoint.sequenceQuestion(), undefined);
  assert.deepEqual(result, localAnswer('已取消待办。'));
  const row = end();
  assert.deepEqual([row.status, row.route, row.reason, row.result], ['ok', 'sequence', 'cancelled', result]);
});

test('A task change during retrieval records the attempted lookup and discards the stale source', async () => {
  const { params, checkpoint, events, end } = setup('计算 2+2');
  const result = await runAssistant({ ...params, provider: { ...params.provider, async complete() {
    return { kind: 'tool_calls', calls: [{ id: 'source', name: 'search_manual', arguments: { query: 'ADD' } }] };
  } }, async lookupHandbook() {
    checkpoint.sequence.enter();
    const stale = emptyHandbook([]);
    stale.parts.push({ type: 'text', text: 'stale-source-marker' });
    return stale;
  } });
  assert.equal(result.status, 'rejected');
  assert.equal(result.verified, false);
  assert.deepEqual(result.keys, []);
  assert.equal(events.filter(e => e.type === 'model_request').length, 1);
  assert.ok(events.some(e => e.type === 'tool_start' && e.name === 'search_manual'));
  assert.ok(events.some(e => e.type === 'tool_result' && e.id === 'source' && e.error));
  assert.ok(!events.some(e => e.type === 'manual_context'));
  assert.doesNotMatch(JSON.stringify(events), /stale-source-marker/);
  const row = end();
  assert.deepEqual([row.status, row.route, row.result], ['ok', 'sequence', result]);
});

test('Resuming an empty task records one rejection', async () => {
  const { params, end } = setup('/resume');
  const result = await runAssistant(params);
  assert.equal(result.status, 'rejected');
  const row = end();
  assert.deepEqual([row.status, row.route, row.result], ['ok', 'sequence', result]);
});

test('A failing cancellation callback preserves the original abort evidence and attempts one end event', async () => {
  const { params, end } = setup('中止');
  await assert.rejects(runAssistant({ ...params, signal: AbortSignal.abort(),
    onEvent() { throw Error('界面已关闭'); } }), /界面已关闭/);
  const row = end();
  assert.equal(row.status, 'error');
  assert.equal((row.error as { message: string }).message, 'Cancelled.');
});

test('A failed end event never writes a second final state', async () => {
  const { params, end } = setup('/manual');
  const write = params.log!.write;
  params.log!.write = (type, data) => {
    write(type, data);
    if (type === 'run_end') throw Error('无法写入');
  };
  await assert.rejects(runAssistant(params), /无法写入/);
  assert.equal(end().route, 'unavailable');
});
