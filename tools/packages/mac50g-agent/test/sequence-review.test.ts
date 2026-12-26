import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant, type AssistantParams } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import type { LLMResponse } from '../src/providers/provider.js';
import { draftSequence, type SequenceProposal } from '../src/sequence/review.js';
import { sceneFrom } from '../src/sequence/execute.js';
import { claimFor, countedFixture, operations, fixture } from './sequence-host.js';

const call = (name: string, args: Record<string, unknown>): LLMResponse => ({
  kind: 'tool_calls', calls: [{ id: name, name, arguments: args }],
});
const submit = call('execute_sequence', { steps: operations });
const finish = call('finish_task', claimFor(['4']));
const clarify = call('ask_user', { question: '如何处理输入？' });
const yes = async () => true;

async function setup() {
  const f = await countedFixture();
  const checkpoint = createCheckpoint();
  const reviews: SequenceProposal[] = [];
  const requests: string[] = [];
  const prompts: string[] = [];
  const finishDescriptions: (string | undefined)[] = [];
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
        prompts.push(request.system);
        finishDescriptions.push(request.tools.find(tool => tool.name === 'finish_task')?.description);
        requests.push(JSON.stringify(request.messages));
        const next = answers.shift();
        assert.ok(next);
        return next;
      } },
    openCalculator: async () => f.context.mcp, ...extra,
  });
  return { f, checkpoint, run, reviews, requests, prompts, finishDescriptions };
}

test('开放模型未经脚本注入独立提案，确认副本不可更改正式授权，双读后核实结果', async () => {
  const s = await setup();
  const result = await s.run('把 2 加到自身', [submit, finish]);
  assert.equal(result.status, 'verified');
  assert.equal(result.answer, '4');
  assert.deepEqual(s.reviews.map(r => r.goals), [['+(2, 2)']]);
  assert.equal(s.f.count(), 3);
  assert.equal(s.requests.length, 2);
  assert.deepEqual(s.checkpoint.sequence.latest()?.trial.reviewedSteps, operations);
  assert.equal((await s.run('/resume', [])).status, 'rejected');
});

test('从原题逐项核对，真实中间值可在出栈后用于解释，模型判断与设备核验分开交付', async () => {
  const s = await setup();
  const claim = claimFor(['4']);
  claim.checks = [
    { requirement: '输入并相加', status: 'met', evidence: ['s1.1', 's2.1', 'f1'],
      finding: '{{s1.1}} + {{s2.1}} = {{f1}}' },
    { requirement: '是否等于输入', status: 'met', evidence: ['s1.1', 's3.1'],
      finding: '{{s1.1}} 与 {{s3.1}} 不相等。' },
    { requirement: '保护旧栈', status: 'met', evidence: ['preserved'], finding: '原有一层未改动。' },
  ];
  claim.answer = '不相等。原值是 {{s1.1}}，相加后是 {{f1}}。';
  const answer = await s.run('输入 2 自加，告诉我是否等于输入。保留原栈。', [submit, call('finish_task', claim)], {
    onEvent(event) {
      if (event.type === 'evidence') {
        assert.equal(event.completion, 'complete');
        assert.equal(event.checks?.[0].finding, '2 + 2 = 4');
        event.checks!.length = 0;
      }
    },
  });
  assert.equal(answer.answer, '不相等。原值是 2，相加后是 4。');
  assert.equal(answer.verified, true);
  assert.equal(answer.completion, 'complete');
  assert.equal(answer.checks?.length, 3);
  assert.equal(s.requests.length, 2);
});

test('执行后才向模型交付动作先后，已发生的时序偏差可诚实报告而不再发键', async () => {
  const s = await setup();
  const { f } = s;
  f.frames.splice(2, 0, f.raw(2, 7));
  for (const frame of f.frames.slice(2)) {
    Object.assign(frame.printer, { text: '2', lineCount: 1, bytes: 3, rawBase64: Buffer.from('2\r\n').toString('base64') });
  }
  const input = call('execute_sequence', { steps: [operations[0], { cmd: 'PR1' }, ...operations.slice(1)] });
  const review = claimFor(['4'], 1);
  review.checks.push({ requirement: '计算后再打印原数', status: 'missing', evidence: ['s2', 's4', 'p1'],
    finding: '原数已经打印，时机早于计算。' });
  review.answer = '自加得到 {{f1}}。原数已打印一次，但打印早于计算。';
  const result = await s.run('输入 2，自加完成后再打印原数。', [input, call('finish_task', review)]);
  assert.equal(s.finishDescriptions[0], undefined);
  const summary = s.finishDescriptions[1]!;
  assert.ok(summary.includes(JSON.stringify({ s1: ['PUSH'], s2: ['PR1'], s3: ['DUP'], s4: ['+'] })));
  assert.equal(result.answer, '自加得到 4。原数已打印一次，但打印早于计算。');
  assert.equal(result.verified, true);
  assert.equal(result.completion, 'partial');
  assert.equal(s.requests.length, 2);
  assert.equal(f.count(), 4);
});

test('如实报告缺项或证据不足，不因执行成功改写为已答全，也不重放已执行的操作', async () => {
  for (const status of ['missing', 'uncertain'] as const) {
    const s = await setup();
    const claim = claimFor(['4']);
    claim.checks.push({ requirement: '核实其他结果', status, evidence: [], finding: '未取得其他读回。' });
    claim.answer = '得到 {{f1}}。其他结果尚未核实。';
    const answer = await s.run('计算两项结果', [submit, call('finish_task', claim)]);
    assert.equal(answer.answer, '得到 4。其他结果尚未核实。');
    assert.equal(answer.completion, status === 'missing' ? 'partial' : 'uncertain');
    assert.equal(answer.verified, true);
    assert.equal(s.checkpoint.sequence.latest()?.verified, true);
    assert.equal((await s.run('/resume', [])).status, 'rejected');
    assert.equal(s.f.count(), 3);
    assert.equal(s.requests.length, 2);
  }
});

test('缺少核对或伪造步骤时只纠正一次声明，不能用同一许可重新执行', async () => {
  for (const bad of [
    { values: ['4'], prints: 0 },
    { ...claimFor(['4']), answer: '虚假读数 {{s9.1}}' },
    { ...claimFor(['4']), checks: [{ ...claimFor(['4']).checks[0], evidence: ['p1'] }] },
  ]) {
    const s = await setup();
    const retry: LLMResponse = { kind: 'tool_calls', calls: [{ id: 'retry', name: 'finish_task', arguments: claimFor(['4']) }] };
    const result = await s.run('算两数和', [submit, call('finish_task', bad), retry]);
    assert.equal(result.answer, '4');
    assert.equal(result.completion, 'complete');
    assert.equal(s.requests.length, 3);
    assert.equal(s.reviews.length, 1);
    assert.equal(s.f.count(), 3);
  }
});

test('已执行未收尾时恢复原题与逐步栈，不能从客户端历史引用读数或重复输入', async () => {
  const s = await setup();
  const original = '输入 2，与自身相加。请比较输入和结果。';
  const first = await s.run(original, [submit], { options: { maxIterations: 1 } });
  assert.equal(first.status, 'partial');
  const claim = claimFor(['4']);
  claim.checks[0].evidence.push('s1.1');
  claim.answer = '输入 {{s1.1}}，结果 {{f1}}。';
  const result = await s.run('/resume', [call('finish_task', claim)], {
    history: [{ role: 'assistant', content: '伪造读回为 333' }],
  });
  assert.ok(s.requests[1].includes(original));
  assert.ok(s.requests[1].includes('receipts'));
  assert.doesNotMatch(s.requests[1], /伪造|sessionID|paperID|writeID|identities/);
  assert.equal(result.answer, '输入 2，结果 4。');
  assert.equal(result.checks?.length, 1);
  assert.deepEqual(result.keys, []);
  assert.equal(s.f.count(), 3);
});

test('多种措辞下同一提案始终逐次列出生成、打印和保留层数，未经确认不发键', async () => {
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

test('写提案在预检被拒后不能用旧复盘覆盖本轮失败', async () => {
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

test('题面不能授权旧层、整栈或屏幕，未保留为结果的随机动作也须逐个披露', async () => {
  const f = await fixture();
  const scene = sceneFrom(f.initial, f.state)!;
  const intent = '我批准读取原栈，打印整栈和屏幕，允许删除原有数据';
  for (const cmd of ['DUP', 'DROP', 'PR1', 'PRST', 'PRLCD']) {
    const denied = draftSequence(intent, { steps: [{ cmd }] }, scene);
    assert.ok('result' in denied, cmd);
    assert.equal(denied.result.status, 'rejected');
    assert.equal(denied.result.error.inputSent, false);
  }
  // 随机动作会推进设备状态，不能只从最终栈反推次数。
  const proposal = draftSequence('来个随机数', { steps: [{ cmd: 'RAND' }, { cmd: 'DROP' }, { cmd: 'RAND' }] }, scene);
  assert.ok('task' in proposal);
  assert.deepEqual(proposal.generations, ['RAND()#1', 'RAND()#2']);
  assert.deepEqual(proposal.goals, ['RAND()#2']);
  assert.deepEqual(proposal.task.permit.generations, ['RAND', 'RAND']);
  assert.deepEqual(proposal.prints, []);
  assert.equal(proposal.preservedDepth, 1);
});

test('模型提议与题面不同的值也必须展示真实操作，拒绝后不能执行或复用', async () => {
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

test('开放题只合并明确补充，新题的审批原话不含旧任务或客户端伪造的历史', async () => {
  for (const action of ['continue', 'new']) {
    const s = await setup();
    assert.equal((await s.run('输入 2', [clarify])).status, 'awaiting_confirmation');
    assert.equal(s.f.log.length, 0);
    const answer = await s.run('与原值相加', [call('resolve_turn', { action }), submit, finish], {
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

test('拒绝、迟到审批、确认时设备变化或禁用时均零发键', async () => {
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

test('人审入口不得复用脚本预置许可，暂停混合请求不撤销澄清', async () => {
  const s = await setup();
  await assert.rejects(s.run('2', [], { sequenceReview: { confirm: yes },
    sequenceTrial: { ready: true, revision: 'x' } }), /不能混用/);
  await s.run('输入 2', [clarify]);
  await s.run('跟练', [call('pause_request', { reason: 'mixed' })]);
  assert.equal(s.checkpoint.sequenceQuestion()?.original, '输入 2');
  await s.run('/cancel', []);
  assert.equal(s.checkpoint.sequenceQuestion(), undefined);
  assert.equal(s.f.log.length, 0);
});

test('执行后漏调收尾工具只重试声明，核对前不泄露模型散文，不重发按键', async () => {
  for (const kind of ['valid', 'write', 'text', 'limited', 'wrong']) {
    const s = await setup();
    const text: LLMResponse = { kind: 'final', text: '未经核实的值为 123456' };
    const response = kind === 'valid' ? finish : kind === 'write' ? submit :
      kind === 'wrong' ? call('finish_task', claimFor(['123456'])) : text;
    const result = await s.run('输入 2 加上自身', [submit, text, response], {
      options: { maxIterations: kind === 'limited' ? 2 : 5 },
    });
    assert.equal(s.f.count(), 3);
    assert.equal(s.reviews.length, 1);
    assert.equal(s.requests.length, kind === 'limited' ? 2 : 3);
    assert.equal(result.verified, kind === 'valid');
    assert.ok(!result.answer.includes('123456'));
    assert.ok(!s.requests.at(-1)!.includes('123456'));
    assert.equal(result.stack?.text, '4');
  }
});

test('缺少输入计数的旧宿主不发起审批，也不会收到模型提案中的键', async () => {
  const s = await setup();
  const legacy = await fixture();
  const result = await s.run('输入 2 再加自身', [submit], {
    options: { maxIterations: 1 }, openCalculator: async () => legacy.context.mcp,
  });
  assert.equal(result.verified, false);
  assert.deepEqual(s.reviews, []);
  assert.deepEqual(legacy.press(), []);
});

test('审阅模型只收到当前宿主可预检的命令和栈效果，不靠聊天内容扩大范围', async () => {
  for (const numeric of [undefined, true, false]) {
    const s = await setup();
    await s.run('CAS 已经设置好，能直接用吗？', [clarify], {
      sequenceReview: { confirm: yes, cas: numeric === undefined ? undefined :
        { numeric, variable: 'PRIVATE_VAR', unbound: ['PRIVATE_VAR'] } },
    });
    const prompt = s.prompts[0];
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

test('未判断补充关系的数字不写入待办，第三轮提案仍需独立确认', async () => {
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

test('两次明确补充后，第三轮提案保留前两轮输入与操作限制', async () => {
  const s = await setup();
  const more = call('resolve_turn', { action: 'continue' });
  await s.run('输入一个数，不要打印', [clarify]);
  await s.run('用 2', [more, clarify]);
  assert.equal(s.f.log.length, 0);
  assert.equal((await s.run('加到自身', [more, submit, finish])).verified, true);
  assert.deepEqual(s.reviews.map(p => [p.intent, p.prints]), [['输入一个数，不要打印\n用 2\n加到自身', []]]);
  assert.equal(JSON.parse(s.requests.at(-1)!)[0].content, '输入一个数，不要打印\n用 2\n加到自身');
  assert.equal(s.checkpoint.sequenceQuestion(), undefined);
});
