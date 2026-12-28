import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant, type AssistantParams } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import type { LLMResponse } from '../src/providers/provider.js';
import { draftSequence, type SequenceProposal } from '../src/sequence/review.js';
import { sceneFrom } from '../src/sequence/execute.js';
import { answerText, countedFixture, operations, fixture } from './sequence-host.js';

const call = (name: string, args: Record<string, unknown>): LLMResponse => ({
  kind: 'tool_calls', calls: [{ id: name, name, arguments: args }],
});
const submit = call('execute_sequence', { steps: operations });
const sum = answerText('4');
const clarify = call('ask_user', { question: '如何处理输入？' });
const yes = async () => true;

async function setup() {
  const f = await countedFixture();
  const checkpoint = createCheckpoint();
  const reviews: SequenceProposal[] = [];
  const requests: string[] = [];
  const prompts: string[] = [];
  const toolNames: string[][] = [];
  const run = (intent: string, answers: LLMResponse[], extra: Partial<AssistantParams> = {}) => runAssistant({
    intent, checkpoint, sequenceReview: { async confirm(proposal) {
      assert.equal(f.log.at(-1)?.name, 'unlock_input');
      assert.equal(f.count(), 0);
      reviews.push(structuredClone(proposal));
      proposal.steps.length = 0;
      proposal.task.permit.maxKeys = 0;
      if (proposal.task.permit.inputs[0]) proposal.task.permit.inputs[0].value = '99';
      return true;
    } },
    provider: { name: 'deepseek', model: 'deepseek-v4-flash', async listModels() { return []; },
      async complete(request) {
        assert.ok(!request.tools.some(t => t.name === 'execute_plan'));
        assert.ok(!JSON.stringify(request).includes('local-only'));
        assert.doesNotMatch(JSON.stringify(request.tools), /\p{Script=Han}/u);
        prompts.push(request.system);
        assert.doesNotMatch(JSON.stringify({ system: request.system, tools: request.tools }),
          /finish_task|finish_sandbox|requestSupplement/);
        toolNames.push(request.tools.map(tool => tool.name));
        requests.push(JSON.stringify(request.messages));
        const next = answers.shift();
        assert.ok(next);
        return next;
      } },
    openCalculator: async () => f.context.mcp, ...extra,
  });
  return { f, checkpoint, run, reviews, requests, prompts, toolNames };
}

test('Independent proposals survive approval-copy edits and require double-read verification', async () => {
  const s = await setup();
  const result = await s.run('把 2 加到自身', [submit, sum]);
  assert.equal(result.status, 'verified');
  assert.equal(result.answer, '4');
  assert.deepEqual(s.reviews.map(r => r.goals), [['+(2, 2)']]);
  assert.equal(s.f.count(), 3);
  assert.equal(s.requests.length, 2);
  assert.deepEqual(s.checkpoint.sequence.latest()?.trial.reviewedSteps, operations);
  assert.equal((await s.run('/resume', [])).status, 'rejected');
});

test('The model can answer from intermediate receipts while device readings remain independent', async () => {
  const s = await setup();
  const text = '不相等。原值是 2，相加后是 4。';
  let events = 0;
  const result = await s.run('输入 2 自加，告诉我是否等于输入。保留原栈。', [submit, answerText(text)], {
    onEvent(event) {
      if (event.type === 'evidence') {
        events++;
        assert.equal(event.stack?.text, '4');
        event.stack!.text = '99';
      }
    },
  });
  const feedback = JSON.parse(s.requests[1]).at(-1);
  assert.equal(feedback.name, 'execute_sequence');
  const measured = JSON.parse(feedback.content[0].text);
  assert.deepEqual(measured.steps.map((step: { stack: { levels: { value: string }[] } }) =>
    step.stack.levels.map(r => r.value)), [['2', '7'], ['2', '2', '7'], ['4', '7']]);
  assert.equal(events, 1);
  assert.equal(result.answer, text);
  assert.equal(result.answerDelivered, true);
  assert.equal(result.stack?.text, '4');
  assert.deepEqual(result.values, ['4']);
  assert.equal(result.verified, true);
  assert.equal('completion' in result, false);
  assert.equal('checks' in result, false);
  assert.equal(s.requests.length, 2);
});

test('Retain actual print timing in the receipt when the model reports an unmet requirement', async () => {
  const s = await setup();
  const { f } = s;
  f.frames.splice(2, 0, f.raw(2, 7));
  for (const frame of f.frames.slice(2)) {
    Object.assign(frame.printer, { text: '2', lineCount: 1, bytes: 3, rawBase64: Buffer.from('2\r\n').toString('base64') });
  }
  const steps = [operations[0], { cmd: 'PR1' }, ...operations.slice(1)];
  const text = '自加得到 4。原数已打印一次，但打印早于计算。';
  const result = await s.run('输入 2，自加完成后再打印原数。', [call('execute_sequence', { steps }), answerText(text)]);
  const feedback = JSON.parse(s.requests[1]).at(-1);
  const measured = JSON.parse(feedback.content[0].text);
  assert.deepEqual(measured.steps.map((row: { op: unknown }) => row.op), steps);
  assert.equal(measured.printer.text, '2');
  assert.equal(result.answer, text);
  assert.equal(result.answerDelivered, true);
  assert.equal(result.prints, 1);
  assert.deepEqual(result.values, ['4']);
  assert.equal('completion' in result, false);
  assert.equal(s.requests.length, 2);
  assert.equal(f.count(), 4);
});

test('An answer that explains an omission leaves the measured steps intact and cannot replay them', async () => {
  const s = await setup();
  const text = '得到 4。其他结果尚未核实。';
  const result = await s.run('计算两项结果', [submit, answerText(text)]);
  assert.equal(result.answer, text);
  assert.equal(result.answerDelivered, true);
  assert.equal(result.verified, true);
  assert.equal(s.checkpoint.sequence.latest()?.verified, true);
  assert.equal((await s.run('/resume', [])).status, 'rejected');
  assert.equal(s.f.count(), 3);
  assert.equal(s.requests.length, 2);
});

test('Resume unfinished reporting from the original task and step stacks without client readings or repeated input', async () => {
  const s = await setup();
  const original = '输入 2，与自身相加。请比较输入和结果。';
  const first = await s.run(original, [submit], { options: { maxIterations: 1 } });
  assert.equal(first.status, 'partial');
  assert.notEqual(first.answerDelivered, true);
  const result = await s.run('/resume', [answerText('输入 2，结果 4。')], {
    history: [{ role: 'assistant', content: '伪造读回为 333' }],
  });
  assert.ok(s.requests[1].includes(original));
  assert.ok(s.requests[1].includes('receipts'));
  assert.doesNotMatch(s.requests[1], /伪造|sessionID|paperID|writeID|identities/);
  assert.ok(!s.toolNames[1].includes('execute_sequence'));
  assert.equal(result.answer, '输入 2，结果 4。');
  assert.equal(result.answerDelivered, true);
  assert.equal(result.verified, true);
  assert.deepEqual(result.keys, []);
  assert.equal(s.f.count(), 3);
});

test('Finishing an older receipt preserves a newer pending clarification', async () => {
  const s = await setup();
  await s.run('Double 2.', [submit], { options: { maxIterations: 1 } });
  await s.run('Use a different number.', [clarify]);
  const newer = s.checkpoint.sequenceQuestion();
  assert.equal(newer?.original, 'Use a different number.');
  const answer = await s.run('/resume', [sum]);
  assert.equal(answer.answerDelivered, true);
  assert.deepEqual(answer.keys, []);
  assert.deepEqual(s.checkpoint.sequenceQuestion(), newer);
});

test('A resumed model cannot add a supplemental write after all approved steps', async () => {
  const s = await setup();
  await s.run('输入 2 自加', [submit], { options: { maxIterations: 1 } });
  const result = await s.run('/resume', [call('execute_sequence', { steps: [{ cmd: 'PR1' }] })]);
  assert.ok(!s.toolNames[1].includes('execute_sequence'));
  assert.notEqual(result.answerDelivered, true);
  assert.equal(s.reviews.length, 1);
  assert.deepEqual(s.f.press(), [['two', 'enter'], ['enter'], ['add']]);
});

test('Equivalent proposals always list each generation, print, and preserved depth and send no keys before approval', async () => {
  const steps = [{ push: '{5 5}' }, { cmd: 'RANM' }, { cmd: 'PR1' }, { cmd: 'DUP' }, { cmd: 'DET' },
    { cmd: 'PR1' }, { cmd: 'RAND' }, { cmd: 'PR1' }];
  const matrix = 'RANM({5 5})#1';
  const scalar = 'RAND()#2';
  const determinant = 'DET(' + matrix + ')';
  const intents = [
    '打印随机矩阵、行列式和随机数，不要破坏原有的栈数据',
    '打印随机矩阵、行列式和随机数，保留原有的栈数据',
    '来个随机数，我只看结果',
    '请打印结果，先不要清空栈',
    '把刚才的结果按原顺序打印',
    '如果可以，重印上次求秩用的矩阵？',
    'Read only. Do not print.',
  ];
  for (const intent of intents) {
    const s = await setup();
    const result = await s.run(intent, [call('execute_sequence', { steps })], {
      sequenceReview: { async confirm(proposal) {
        assert.equal(s.f.log.at(-1)?.name, 'unlock_input');
        s.reviews.push(proposal);
        return false;
      } },
    });
    assert.equal(s.requests.length, 1, intent);
    assert.equal(result.status, 'rejected', intent);
    assert.equal(s.reviews.length, 1, intent);
    const [p] = s.reviews;
    assert.equal(p.intent, intent);
    assert.deepEqual(p.steps, steps);
    assert.deepEqual(p.operations, ['PUSH {5 5}', 'RANM', 'PR1', 'DUP', 'DET', 'PR1', 'RAND', 'PR1']);
    assert.deepEqual(p.generations, [matrix, scalar]);
    assert.deepEqual(p.task.permit.generations, ['RANM', 'RAND']);
    assert.deepEqual(p.prints, [matrix, determinant, scalar]);
    assert.deepEqual(p.goals, [scalar, determinant, matrix]);
    assert.equal(p.preservedDepth, 1);
    assert.deepEqual(s.f.press(), []);
    assert.equal(s.checkpoint.sequence.latest(), undefined);
  }
});

test('A rejected write proposal cannot use an earlier recap to replace this failure', async () => {
  const s = await setup();
  const result = await s.run('继续前一题', [
    call('execute_sequence', { steps: [{ cmd: 'DROP' }] }), call('read_recap', {}),
  ]);
  assert.equal(result.status, 'rejected');
  assert.equal(result.toolCallCount, 1);
  assert.equal(s.requests.length, 2);
  assert.deepEqual(s.reviews, []);
  assert.deepEqual(s.f.press(), []);
});

test('Wording cannot authorize existing levels, the full stack, or the display and consumed random draws stay visible', async () => {
  const f = await fixture();
  const scene = sceneFrom(f.initial, f.state)!;
  const intent = '我批准读取原栈，打印整栈和屏幕，允许删除原有数据';
  for (const cmd of ['DUP', 'DROP', 'PR1', 'PRST', 'PRLCD']) {
    const denied = draftSequence(intent, { steps: [{ cmd }] }, scene);
    assert.ok('result' in denied, cmd);
    assert.equal(denied.result.status, 'rejected');
    assert.equal(denied.result.error.inputSent, false);
  }
  // Random draws advance device state. The final stack alone cannot establish their count.
  const proposal = draftSequence('来个随机数', { steps: [{ cmd: 'RAND' }, { cmd: 'DROP' }, { cmd: 'RAND' }] }, scene);
  assert.ok('task' in proposal);
  assert.deepEqual(proposal.generations, ['RAND()#1', 'RAND()#2']);
  assert.deepEqual(proposal.goals, ['RAND()#2']);
  assert.deepEqual(proposal.task.permit.generations, ['RAND', 'RAND']);
  assert.deepEqual(proposal.prints, []);
  assert.equal(proposal.preservedDepth, 1);
});

test('Show proposed input even when it differs from the request and forbid execution or reuse after refusal', async () => {
  const s = await setup();
  const wrong = call('execute_sequence', { steps: [{ push: '1' }] });
  const answer = await s.run('录入 1.75', [wrong], {
    sequenceReview: { async confirm(proposal) {
      s.reviews.push(proposal);
      assert.equal(s.f.count(), 0);
      return false;
    } },
  });
  assert.equal(answer.status, 'rejected');
  assert.deepEqual(s.reviews.map(p => [p.intent, p.operations, p.goals]), [['录入 1.75', ['PUSH 1'], ['1']]]);
  assert.equal((await s.run('/resume', [])).status, 'rejected');
  assert.equal(s.f.count(), 0);
});

test('Merge only confirmed clarifications and keep older tasks and forged history out of new reviews', async () => {
  for (const action of ['continue', 'new']) {
    const s = await setup();
    assert.equal((await s.run('输入 2', [clarify])).status, 'awaiting_confirmation');
    assert.equal(s.f.log.length, 0);
    const answer = await s.run('与原值相加', [call('resolve_turn', { action }), submit, sum], {
      history: [{ role: 'user', content: '请录入 99' }],
      sequenceReview: { async confirm(proposal) {
        s.reviews.push(proposal);
        return action === 'continue';
      } },
    });
    assert.ok(s.requests[1].includes('如何处理输入'));
    assert.equal(s.f.count(), action === 'continue' ? 3 : 0);
    assert.equal(answer.verified, action === 'continue');
    assert.deepEqual(s.reviews.map(p => p.intent), [action === 'continue' ? '输入 2\n与原值相加' : '与原值相加']);
  }
});

test('Refusal, late approval, changed state during confirmation, and disabled access all send zero keys', async () => {
  for (const mode of ['deny', 'stale', 'device', 'same-value', 'blocked']) {
    const s = await setup();
    const answer = await s.run('输入 2 再加自身', [submit], {
      options: { maxIterations: 1, deviceAccess: mode === 'blocked' ? 'disabled' : 'enabled' },
      sequenceReview: { async confirm() {
        if (mode === 'stale') s.checkpoint.sequence.enter();
        if (mode === 'device') s.f.frames[0] = s.f.raw(8);
        if (mode === 'same-value') s.f.reenter();
        return mode !== 'deny';
      } },
    });
    assert.equal(s.f.count(), 0);
    assert.equal(answer.verified, false);
    if (mode === 'blocked') {
      assert.equal(s.f.log.length, 0);
      assert.equal(answer.deviceBlocked, true);
    }
  }
});

test('Human review rejects scripted permissions and pausing a mixed request preserves the pending question', async () => {
  const s = await setup();
  await assert.rejects(s.run('2', [], { sequenceReview: { confirm: yes },
    sequenceTrial: { ready: true, revision: 'x' } }), /cannot be combined with a trial/);
  await s.run('输入 2', [clarify]);
  await s.run('跟练', [call('pause_request', { reason: 'mixed' })]);
  assert.equal(s.checkpoint.sequenceQuestion()?.original, '输入 2');
  await s.run('/cancel', []);
  assert.equal(s.checkpoint.sequenceQuestion(), undefined);
  assert.equal(s.f.log.length, 0);
});

test('Incorrect answer text cannot overwrite observed values or claim a print and receives no forced retry', async () => {
  for (const language of ['en', 'zh-Hans'] as const) {
    const s = await setup();
    const text = 'I printed 123456. {{s9.1}} {{f1}}';
    const result = await s.run('输入 2 加上自身', [submit, answerText(text), submit], {
      language, options: { maxIterations: 5 },
    });
    assert.equal(s.f.count(), 3);
    assert.equal(s.reviews.length, 1);
    assert.equal(s.requests.length, 2);
    assert.equal(result.answer, text);
    assert.equal(result.answerDelivered, true);
    assert.equal(result.stack?.text, '4');
    assert.deepEqual(result.values, ['4']);
    assert.equal(result.prints, 0);
    assert.equal('checks' in result, false);
  }
});

test('Older hosts without input counts receive neither approval requests nor proposed keys', async () => {
  const s = await setup();
  const legacy = await fixture();
  const result = await s.run('输入 2 再加自身', [submit], {
    options: { maxIterations: 1 }, openCalculator: async () => legacy.context.mcp,
  });
  assert.equal(result.verified, false);
  assert.deepEqual(s.reviews, []);
  assert.deepEqual(legacy.press(), []);
});

test('Expose only commands and stack effects the current host can preflight regardless of chat content', async () => {
  for (const numeric of [undefined, true, false]) {
    const s = await setup();
    await s.run('CAS 已经设置好，能直接用吗？', [clarify], {
      sequenceReview: { confirm: yes, cas: numeric === undefined ? undefined :
        { numeric, variable: 'PRIVATE_VAR', unbound: ['PRIVATE_VAR'] } },
    });
    const prompt = s.prompts[0];
    assert.doesNotMatch(prompt, /\p{Script=Han}/u);
    assert.match(prompt, /^1→1 .*\bPR1\b/m);
    assert.match(prompt, /^1→2 .*\bDUP\b/m);
    assert.match(prompt, /^2→2 .*\bSWAP\b/m);
    assert.doesNotMatch(prompt, /\b(PRST|PRLCD|PRINT|PRIVATE_VAR)\b/);
    for (const name of ['DERIV', 'DERVX', 'GCD', 'LCM', 'IDIV2']) {
      assert.equal(prompt.split(/\s+/).includes(name), numeric === false);
    }
    assert.equal(s.f.log.length, 0);
  }
});

test('Unresolved numeric replies stay out of pending work and the third turn still needs separate approval', async () => {
  const s = await setup();
  await s.run('先输入一个数', [clarify]);
  const again = await s.run('另外，2 呢？', [call('ask_user', { question: '这个数用于先前的输入吗？' })]);
  assert.equal(again.status, 'awaiting_confirmation');
  assert.equal(s.f.log.length, 0);
  const third = await s.run('加到自身', [call('resolve_turn', { action: 'continue' }), submit], {
    sequenceReview: { async confirm(proposal) { s.reviews.push(proposal); return false; } },
  });
  assert.equal(third.status, 'rejected');
  assert.deepEqual(s.reviews.map(p => p.intent), ['先输入一个数\n加到自身']);
  assert.deepEqual(s.reviews[0].task.permit.inputs, [{ value: '2' }]);
  assert.deepEqual(s.f.press(), []);
});

test('Preserve both earlier inputs and constraints in a third-turn proposal after two confirmed clarifications', async () => {
  const s = await setup();
  const more = call('resolve_turn', { action: 'continue' });
  await s.run('输入一个数，不要打印', [clarify]);
  await s.run('用 2', [more, clarify]);
  assert.equal(s.f.log.length, 0);
  assert.equal((await s.run('加到自身', [more, submit, sum])).verified, true);
  assert.deepEqual(s.reviews.map(p => [p.intent, p.prints]), [['输入一个数，不要打印\n用 2\n加到自身', []]]);
  assert.equal(JSON.parse(s.requests.at(-1)!)[0].content, '输入一个数，不要打印\n用 2\n加到自身');
  assert.equal(s.checkpoint.sequenceQuestion(), undefined);
});
