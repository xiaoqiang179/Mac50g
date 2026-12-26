import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import type { ToolCall } from '../src/providers/provider.js';
import { encodeCommand } from '../src/sequence/command.js';
import { finishWithSupplement } from '../src/sequence/dialogue.js';
import { sceneFrom } from '../src/sequence/execute.js';
import { draftSequence, draftSupplement, type SequenceProposal } from '../src/sequence/review.js';
import { claimFor, countedFixture, operations } from './sequence-host.js';

const intent = '输入 2，与自身相加，再打印结果。';
const propose = (steps: unknown[]) => ({ name: 'execute_sequence', arguments: { steps } });
function gap() {
  const claim = claimFor(['4']);
  claim.checks.push({ requirement: '打印结果', status: 'missing', evidence: [], finding: '尚未打印。' });
  return { name: 'finish_task', arguments: { ...claim, requestSupplement: true, answer: '得到 {{f1}}，还未打印。' } };
}

async function execute(mode: 'approve' | 'decline' | 'reenter' | 'replay' | 'lost') {
  const f = await countedFixture();
  const frame = f.raw(4, 7);
  Object.assign(frame.printer, { text: '4', lineCount: 1, bytes: 3, rawBase64: Buffer.from('4\r\n').toString('base64') });
  f.frames.push(frame);
  if (mode === 'lost') {
    const handle = f.transport.handle;
    f.transport.handle = async (...args) => {
      const reply = await handle(...args);
      if (args[0] === 'press_keys' && f.count() === 4) throw Error('打印回执丢失');
      return reply;
    };
  }
  const checkpoint = createCheckpoint();
  const approvals: SequenceProposal[] = [];
  const claimed = claimFor(['4'], 1);
  claimed.answer = '已核对 {{s1.1}} 自加得到 {{s3.1}}，打印一次。';
  claimed.checks[0].evidence = ['s1.1', 's3.1', 's4.1', 'p1', 'f1'];
  const script: Omit<ToolCall, 'id'>[] = [propose(operations), gap(),
    propose(mode === 'replay' ? operations : [{ cmd: 'PR1' }]), { name: 'finish_task', arguments: claimed }];
  let calls = 0;
  const result = await runAssistant({
    intent, checkpoint, openCalculator: async () => f.context.mcp,
    sequenceReview: { async confirm(proposal) {
      assert.equal(proposal.intent, intent);
      assert.equal(f.log.at(-1)?.name, 'unlock_input');
      approvals.push(structuredClone(proposal));
      if (approvals.length === 1) return true;
      assert.equal(f.count(), 3);
      if (mode === 'reenter') f.reenter();
      // The approval callback cannot turn one supplemental print into two.
      proposal.steps.push({ cmd: 'PR1' });
      return mode !== 'decline';
    } },
    provider: { name: 'fake', async listModels() { return []; }, async complete({ tools, messages }) {
      if (calls === 1 || calls === 3) {
        assert.deepEqual(tools.map(t => t.name), ['finish_task']);
        assert.equal(JSON.stringify(tools[0].inputSchema).includes('requestSupplement'), calls === 1);
      }
      if (calls === 2) {
        assert.deepEqual(tools.map(t => t.name), ['execute_sequence']);
        const reminder = messages.at(-1)!;
        assert.ok(reminder.role === 'tool_result' && reminder.name === 'finish_task');
        assert.match(String(reminder.content), /execute_sequence.*missing steps.*Never repeat/);
        assert.doesNotMatch(String(reminder.content), /\p{Script=Han}/u);
        assert.equal(JSON.parse(JSON.stringify(tools[0].inputSchema)).properties.steps.maxItems, 21);
      }
      const call = script[calls++];
      assert.ok(call);
      return { kind: 'tool_calls', calls: [{ id: String(calls), ...call }] };
    } },
  });
  return { f, result, calls, approvals, record: checkpoint.sequence.latest() };
}

test('Execute only a newly approved supplemental print while validating and citing both segments', async () => {
  const { f, result, calls, approvals, record } = await execute('approve');
  assert.equal(result.verified, true, result.answer);
  assert.equal(result.completion, 'complete');
  assert.equal(result.answer, '已核对 2 自加得到 4，打印一次。');
  assert.deepEqual(approvals.map(a => [a.completedSteps, a.operations, a.prints, a.goals]), [
    [undefined, ['PUSH 2', 'DUP', '+'], [], ['+(2, 2)']],
    [3, ['PR1'], ['+(2, 2)'], ['+(2, 2)']],
  ]);
  assert.deepEqual(f.press(), [['two', 'enter'], ['enter'], ['add'], encodeCommand('PR1').keys]);
  assert.equal(calls, 4);
  assert.equal(record?.verified, true);
  assert.deepEqual(record?.trial.reviewedSteps, [...operations, { cmd: 'PR1' }]);
  assert.deepEqual(record?.progress.receipts?.map(r => r.step), [1, 2, 3, 4]);
});

test('Refusal, identical reentry, or resubmission adds no keys and preserves the verified partial result', async () => {
  for (const mode of ['decline', 'reenter', 'replay'] as const) {
    const { f, result, calls, approvals, record } = await execute(mode);
    assert.equal(result.completion, 'partial', mode);
    assert.equal(result.answer, '得到 4，还未打印。');
    assert.deepEqual(record?.trial.reviewedSteps, operations);
    assert.equal(approvals.length, mode === 'replay' ? 1 : 2);
    assert.equal(calls, 3);
    assert.equal(f.count(), 3);
  }
});

test('Losing a supplemental print receipt preserves only the confirmed prefix without replay or stale conclusions', async () => {
  const { f, result, calls, record } = await execute('lost');
  assert.equal(result.status, 'unknown');
  assert.equal(result.completion, undefined);
  assert.equal(result.verified, false);
  assert.equal(calls, 3);
  assert.equal(f.count(), 4);
  assert.equal(record?.progress.receipts?.length, 3);
  assert.ok(record?.progress.uncertain);
});

test('Supplements require a stated omission and reject repeated effects, cumulative overruns, or existing stack use', async () => {
  assert.equal(finishWithSupplement.safeParse({ ...claimFor(['4']), requestSupplement: true }).success, false);
  const f = await countedFixture();
  const scene = sceneFrom(f.initial, f.state)!;
  const approved = draftSequence(intent, { steps: [{ cmd: 'RAND' }, { cmd: 'PR1' }] }, scene);
  assert.ok('task' in approved);
  for (const steps of [[{ cmd: 'PR1' }], [{ keys: encodeCommand('PR1').keys }],
    [{ cmd: 'DUP' }, { cmd: 'RAND' }], [{ cmd: 'DROP2' }], Array(23).fill({ cmd: 'DUP' })]) {
    const rejected = draftSupplement(approved.task, approved.steps, { steps }, scene);
    assert.ok('result' in rejected);
    assert.equal(rejected.result.status, 'rejected');
    assert.equal(rejected.result.error.inputSent, false);
  }
});

test('Track generation arguments by provenance and block repeated printing or identical random generation', async () => {
  const f = await countedFixture();
  const scene = sceneFrom(f.initial, f.state)!;
  const approved = draftSequence(intent, { steps: [{ push: '{2 3}' }, { cmd: 'RANM' }, { cmd: 'PR1' }] }, scene);
  assert.ok('task' in approved);
  const supplement = (value: string) => draftSupplement(approved.task, approved.steps,
    { steps: [{ push: value }, { cmd: 'RANM' }] }, scene);
  const second = supplement('{3 2}');
  assert.ok('task' in second);
  assert.deepEqual(second.generations, ['RANM({3 2})#2']);
  const repeat = supplement('{2 3}');
  assert.ok('result' in repeat && repeat.result.status === 'rejected');
  assert.equal(repeat.result.error.code, 'replayed_effect');
  const drop = draftSupplement(approved.task, approved.steps, { steps: [{ cmd: 'DROP' }] }, scene);
  assert.ok('task' in drop);
  assert.deepEqual([drop.goals, drop.prints, drop.completedSteps], [[], [], 3]);
});
