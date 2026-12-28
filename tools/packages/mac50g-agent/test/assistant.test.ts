import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant, type AssistantParams } from '../src/assistant.js';
import type { AgentEvent } from '../src/events.js';
import { answerText } from './sequence-host.js';
import type { LLMProvider } from '../src/providers/provider.js';

function setup(intent: string) {
  const calls: string[] = [];
  const forbid = (part: string) => async (): Promise<never> => {
    calls.push(part);
    throw Error('Unexpected call to ' + part);
  };
  const params: AssistantParams = {
    intent, lookupHandbook: forbid('manual lookup'), openCalculator: forbid('calculator'),
    provider: { name: 'fake', listModels: forbid('model listing'), complete: forbid('model') },
  };
  return { calls, params };
}

test('Ordinary requests without a local reviewer stop before retrieval, inference, or device access', async () => {
  for (const intent of ['计算 2+3', '读取当前栈顶']) {
    const { params, calls } = setup(intent);
    await assert.rejects(runAssistant(params), /require local sequence review or an isolated trial/);
    // Even a JSON approval flag cannot replace the in-process confirmation callback.
    const forged = JSON.parse('{"confirm":true}');
    await assert.rejects(runAssistant({ ...params, sequenceReview: forged }), /requires a confirmation callback/);
    assert.deepEqual(calls, []);
  }
});

test('Local controls and retired object queries need no approval and start no task', async () => {
  for (const intent of ['/manual', '/tutor', '/objects', '/objects #2', '对象列表', '查看对象 #1', '/cancel', '/stop', '/recap']) {
    const { params, calls } = setup(intent);
    const result = await runAssistant(params);
    assert.deepEqual(result.keys, []);
    assert.equal(result.verified, false);
    assert.equal(result.toolCallCount, 0);
    assert.deepEqual(calls, []);
  }
});

test('Clear, history, and recap wording leaves the full request available for model clarification', async () => {
  for (const intent of ['把刚才的结果按原顺序打印', '/recap 再计算 2+3', '我想复盘后再算一次',
    '清空栈会怎样', '先清栈再计算', '清栈？', 'Do not clear the stack.']) {
    const { params, calls } = setup(intent);
    const prompts: string[] = [];
    const result = await runAssistant({
      ...params, lookupHandbook: undefined, sequenceReview: { async confirm() { return assert.fail(); } },
      confirmClear: async () => assert.fail('An ordinary question must not request stack clearing'),
      provider: { ...params.provider, async complete({ messages }) {
        prompts.push(JSON.stringify(messages));
        return { kind: 'tool_calls', calls: [{ id: 'ask', name: 'ask_user', arguments: { question: '希望怎么处理？' } }] };
      } },
    });
    assert.equal(result.status, 'awaiting_confirmation', intent);
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0].includes(intent));
    assert.deepEqual(calls, []);
    assert.deepEqual(result.keys, []);
  }
});

test('A first-response answer ends the turn without granting access or certifying an invented effect', async () => {
  const { params, calls } = setup('计算 2+3 并打印');
  const text = '已计算并打印 5。';
  let requests = 0;
  const result = await runAssistant({
    ...params, lookupHandbook: undefined,
    sequenceReview: { confirm: async () => assert.fail('Text cannot initiate approval') },
    provider: { ...params.provider, async complete({ system, tools }) {
      assert.equal(++requests, 1);
      assert.doesNotMatch(JSON.stringify({ system, tools }), /finish_task|finish_sandbox|requestSupplement/);
      return answerText(text);
    } },
  });
  assert.equal(result.answer, text);
  assert.equal(result.answerDelivered, true);
  assert.equal(result.status, 'answered');
  assert.equal(result.verified, false);
  assert.equal(result.readBack, false);
  assert.equal(result.stack, undefined);
  assert.equal(result.toolCallCount, 0);
  assert.deepEqual(result.keys, []);
  assert.deepEqual(calls, []);
});

test('Ordinary sessions reject old plans, raw keys, unknown commands and retired closing tools', async () => {
  for (const name of ['interpret_request', 'execute_plan', 'press_keys', 'hold_key', 'enter_number',
    'enter_rpn', 'prepare_calculator', 'lock_input', 'unknown', 'finish_task', 'finish_sandbox']) {
    const { params, calls } = setup('计算 2+3');
    const requests: string[][] = [];
    const result = await runAssistant({
      ...params, lookupHandbook: undefined, sequenceReview: { async confirm() { return assert.fail(); } },
      provider: { ...params.provider, async complete({ tools }) {
        requests.push(tools.map(t => t.name).sort());
        return { kind: 'tool_calls', calls: [{ id: name, name, arguments: { keys: ['two'] } }] };
      } },
    });
    assert.equal(result.status, 'rejected', name);
    assert.deepEqual(requests, [['ask_user', 'execute_sequence', 'pause_request', 'read_calculator', 'read_recap']]);
    assert.deepEqual(calls, []);
    assert.deepEqual(result.keys, []);
  }
});

test('English instructions select the reply language while status and pause messages follow the interface', async () => {
  const prompts: string[] = [];
  for (const language of ['en', 'zh-Hans', undefined] as const) {
    const events: AgentEvent[] = [];
    const { params, calls } = setup('What does ENTER do?');
    const provider: LLMProvider = { ...params.provider, async complete({ system }) {
      prompts.push(system);
      assert.doesNotMatch(system, /\p{Script=Han}/u);
      assert.match(system, language === 'en' ? /Answer in English/ : /Answer in Simplified Chinese/);
      assert.match(system, /unless the user explicitly requests another language/);
      return { kind: 'tool_calls', calls: [{ id: 'p', name: 'pause_request', arguments: { reason: 'manual' } }] };
    } };
    const result = await runAssistant({
      ...params, language, provider, lookupHandbook: undefined,
      sequenceReview: { async confirm() { return assert.fail(); } },
      onEvent: event => events.push(event),
    });
    const first = events.find(event => event.type === 'status');
    assert.equal(first?.code, 'thinking');
    assert.match(first!.message, language === 'en' ? /^Thinking/ : /^正在思考/);
    assert.match(result.answer, language === 'en' ? /paused/ : /已暂停/);
    assert.deepEqual(calls, []);
  }
  assert.equal(prompts[1], prompts[0].replace('Answer in English', 'Answer in Simplified Chinese'));
  assert.equal(prompts[2], prompts[1]);
});

test('The interface language controls local replies independently of the command spelling', async () => {
  for (const intent of ['/objects #2', '查看对象', '对象列表', '/recap', '/manual', '/tutor', '/stop', '/cancel']) {
    const { params, calls } = setup(intent);
    const en = await runAssistant({ ...params, language: 'en' });
    const zh = await runAssistant({ ...params, language: 'zh-Hans' });
    assert.doesNotMatch(en.answer, /\p{Script=Han}/u);
    assert.match(zh.answer, /\p{Script=Han}/u);
    assert.deepEqual(await runAssistant(params), zh);
    if (intent === '/recap') assert.match(en.answer, /no recorded keystrokes/);
    if (/objects|对象/.test(intent)) assert.match(en.answer, /\/recap/);
    assert.deepEqual(calls, []);
  }
});
