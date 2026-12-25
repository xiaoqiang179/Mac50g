import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant, type AssistantParams } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import type { LLMResponse } from '../src/providers/provider.js';
import type { SequenceProposal } from '../src/sequence/review.js';
import { countedFixture, operations, fixture } from './sequence-host.js';

const call = (name: string, args: Record<string, unknown>): LLMResponse => ({
  kind: 'tool_calls', calls: [{ id: name, name, arguments: args }],
});
const submit = call('execute_sequence', { steps: operations });
const finish = call('finish_task', { values: ['4'], prints: 0 });
const clarify = call('ask_user', { question: '如何处理输入？' });
const yes = async () => true;

async function setup() {
  const f = await countedFixture();
  const checkpoint = createCheckpoint();
  const reviews: SequenceProposal[] = [];
  const requests: string[] = [];
  const prompts: string[] = [];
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
        requests.push(JSON.stringify(request.messages));
        const next = answers.shift();
        assert.ok(next);
        return next;
      } },
    openCalculator: async () => f.context.mcp, ...extra,
  });
  return { f, checkpoint, run, reviews, requests, prompts };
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
      kind === 'wrong' ? call('finish_task', { values: ['123456'], prints: 0 }) : text;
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
  assert.equal(s.checkpoint.sequenceQuestion(), undefined);
});
