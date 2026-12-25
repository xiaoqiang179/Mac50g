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
    sequenceReview: { async confirm() { return assert.fail('本机提前结束时不应审批'); } },
    provider: { name: 'mock', async listModels() { return []; },
      async complete() { return assert.fail('本机提前结束时不应调用模型'); } },
    async openCalculator() { return assert.fail('本机提前结束时不应连接计算器'); },
  };
  const end = () => {
    assert.equal(events.filter(e => e.type === 'run_end').length, 1);
    assert.equal(events.at(-1)?.type, 'run_end');
    assert.equal(typeof events.at(-1)?.durationMs, 'number');
    return events.at(-1)!;
  };
  return { params, checkpoint, events, end };
}

test('显式取消清除待答，保留原答复并结束这次运行', async () => {
  const { params, checkpoint, end } = setup('/cancel');
  checkpoint.setSequenceQuestion({ original: '计算', question: '数值？' });
  const result = await runAssistant(params);
  assert.equal(checkpoint.sequenceQuestion(), undefined);
  assert.deepEqual(result, localAnswer('已取消待办。'));
  const row = end();
  assert.deepEqual([row.status, row.route, row.reason, row.result], ['ok', 'sequence', 'cancelled', result]);
});

test('手册检索期间任务已变更，保留检索记录并仅结束原运行', async () => {
  const { params, checkpoint, events, end } = setup('计算 2+2');
  const result = await runAssistant({ ...params, async lookupHandbook() {
    checkpoint.sequence.enter();
    return emptyHandbook([]);
  } });
  assert.deepEqual(result, localAnswer('任务已变更，未发送按键。'));
  assert.ok(events.some(e => e.type === 'tool_result' && e.name === 'search_hp50g_manual'));
  const row = end();
  assert.deepEqual([row.status, row.route, row.reason, row.result], ['ok', 'sequence', 'task_changed', result]);
});

test('两种入口恢复空任务各自保持原有状态，只记一次结束', async () => {
  for (const legacy of [true, false]) {
    const { params, end } = setup('/resume');
    if (legacy) delete params.sequenceReview;
    const result = await runAssistant(params);
    if (legacy) assert.deepEqual(result, localAnswer('没有可恢复的任务。'));
    else assert.equal(result.status, 'rejected');
    const row = end();
    if (legacy) assert.equal(row.reason, 'no_pending_task');
    assert.deepEqual([row.status, row.route, row.result], ['ok', legacy ? 'resume' : 'sequence', result]);
  }
});

test('取消通知抛错也保留最初的中止证据，仅尝试写入一次结束事件', async () => {
  const { params, end } = setup('中止');
  await assert.rejects(runAssistant({ ...params, signal: AbortSignal.abort(),
    onEvent() { throw Error('界面已关闭'); } }), /界面已关闭/);
  const row = end();
  assert.equal(row.status, 'error');
  assert.equal((row.error as { message: string }).message, '已取消');
});

test('结束记录自身抛错时不重写第二条终态', async () => {
  const { params, end } = setup('/manual');
  const write = params.log!.write;
  params.log!.write = (type, data) => {
    write(type, data);
    if (type === 'run_end') throw Error('无法写入');
  };
  await assert.rejects(runAssistant(params), /无法写入/);
  assert.equal(end().route, 'unavailable');
});
