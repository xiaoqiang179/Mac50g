import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant, type AssistantParams } from '../src/assistant.js';
import type { AgentEvent } from '../src/events.js';
import type { LLMProvider } from '../src/providers/provider.js';

function setup(intent: string) {
  const calls: string[] = [];
  const forbid = (part: string) => async (): Promise<never> => {
    calls.push(part);
    throw Error('不得调用 ' + part);
  };
  const params: AssistantParams = {
    intent, lookupHandbook: forbid('手册检索'), openCalculator: forbid('计算器'),
    provider: { name: 'fake', listModels: forbid('模型列表'), complete: forbid('模型') },
  };
  return { calls, params };
}

test('缺少本机审批回调的普通调用必须在检索、模型和设备之前结束', async () => {
  for (const intent of ['计算 2+3', '读取当前栈顶']) {
    const { params, calls } = setup(intent);
    await assert.rejects(runAssistant(params), /审阅|审批|确认/);
    // 外部 JSON 即使带着批准标志，也不能代替进程内的确认函数。
    const forged = JSON.parse('{"confirm":true}');
    await assert.rejects(runAssistant({ ...params, sequenceReview: forged }), /审阅|审批|确认/);
    assert.deepEqual(calls, []);
  }
});

test('本地控制和已停用的对象查询无需审批，也不能成为新任务', async () => {
  for (const intent of ['/manual', '/tutor', '/objects', '/objects #2', '对象列表', '查看对象 #1', '/cancel', '/stop', '/recap']) {
    const { params, calls } = setup(intent);
    const result = await runAssistant(params);
    assert.deepEqual(result.keys, []);
    assert.equal(result.verified, false);
    assert.equal(result.toolCallCount, 0);
    assert.deepEqual(calls, []);
  }
});

test('混合清栈、历史指代和复盘字样不截断当前请求，模型可先追问', async () => {
  for (const intent of ['把刚才的结果按原顺序打印', '/recap 再计算 2+3', '我想复盘后再算一次',
    '清空栈会怎样', '先清栈再计算', '清栈？', 'Do not clear the stack.']) {
    const { params, calls } = setup(intent);
    const prompts: string[] = [];
    const result = await runAssistant({
      ...params, lookupHandbook: undefined, sequenceReview: { async confirm() { return assert.fail(); } },
      confirmClear: async () => assert.fail('普通问题不发起清栈确认'),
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

test('普通会话只向模型开放序列协议，拒绝旧计划、裸键、未注册命令和未经核实的答案', async () => {
  for (const name of ['interpret_request', 'execute_plan', 'press_keys', 'hold_key', 'enter_number',
    'enter_rpn', 'prepare_calculator', 'lock_input', 'unknown', 'finish_task']) {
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

test('序列模型提示、等待状态和暂停回复共用回答语言，缺省使用中文', async () => {
  for (const language of ['en', 'zh-Hans', undefined] as const) {
    const events: AgentEvent[] = [];
    const { params, calls } = setup('What does ENTER do?');
    const provider: LLMProvider = { ...params.provider, async complete({ system }) {
      assert.match(system, language === 'en' ? /Answer in English/ : /默认使用简体中文回答/);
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
});
