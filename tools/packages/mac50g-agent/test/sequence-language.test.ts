import assert from 'node:assert/strict';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import type { AgentEvent } from '../src/events.js';
import type { Language } from '../src/language.js';
import { sequenceEn } from '../src/locales/sequence-en.js';
import { sequenceZhHans } from '../src/locales/sequence-zh-Hans.js';
import { compileSequence } from '../src/sequence/compile.js';
import { sequenceDelivery } from '../src/sequence/delivery.js';
import { sequenceReplySchema } from '../src/sequence/result.js';
import { parseSequence, rebaseRejection, rejected } from '../src/sequence/validation.js';
import { countedFixture, operations } from './sequence-host.js';

test('Each host diagnostic has English and Chinese copy independently of the error code', () => {
  assert.deepEqual(Object.keys(sequenceEn).sort(), Object.keys(sequenceZhHans).sort());
  for (const key of Object.keys(sequenceEn) as (keyof typeof sequenceEn)[]) {
    assert.match(sequenceEn[key], /[a-z]/i, key);
    assert.doesNotMatch(sequenceEn[key], /\p{Script=Han}/u, key);
    assert.match(sequenceZhHans[key], /\p{Script=Han}/u, key);
  }
});

test('Keep distinct validation causes, untrusted input, and alternate languages out of the model payload', () => {
  for (const [steps, cause] of [
    [[], 'stepCount'], [[{ push: '[[1 2][3]]' }], 'invalidPush'], [[{ cmd: 'ADD ADD' }], 'invalidCommand'],
    [[{ keys: [] }], 'invalidKeys'], [[{ push: '2', token: 'secret' }], 'invalidStep'],
  ] as const) {
    const input = { steps };
    const reply = parseSequence(input);
    assert.ok('result' in reply);
    assert.equal(reply.diagnostic, cause);
    for (const language of ['en', 'zh-Hans', undefined] as const) {
      const { event, message } = sequenceDelivery('check', input, reply, undefined, language);
      const text = (language === 'en' ? sequenceEn : sequenceZhHans)[cause];
      assert.equal(event.result.status, 'rejected');
      assert.deepEqual(event.result.error, {
        code: 'invalid_input', message: text, inputSent: false, step: steps.length ? 1 : null,
      });
      assert.deepEqual(event.errorText, { en: sequenceEn[cause], 'zh-Hans': sequenceZhHans[cause] });
      assert.equal(event.error, text);
      assert.deepEqual(event.args, {});
      assert.deepEqual(message.content, [{ type: 'text', text: JSON.stringify(event.result) }]);
      assert.doesNotMatch(JSON.stringify(message), /secret|token|diagnostic|errorText/);
    }
  }
});

test('Rebase failed proposals without changing approval, cause, or the original recording', () => {
  const failed = compileSequence({ steps: [...operations, { cmd: 'CLST' }] }, [{ value: '2' }], 100);
  assert.ok('result' in failed);
  assert.equal(failed.diagnostic, 'clearApproval');
  const suffix = rebaseRejection(failed, 1, operations.length);
  const { event } = sequenceDelivery('extra', { steps: [{ cmd: 'CLST' }] }, suffix, undefined, 'en');
  assert.equal(event.result.status, 'rejected');
  assert.equal(event.result.error.code, 'unauthorized');
  assert.equal(event.result.error.step, 1);
  assert.equal(event.result.error.inputSent, false);
  assert.match(event.error!, /clear stack/);
  assert.equal(failed.result.total, operations.length + 1);
  assert.equal(sequenceReplySchema.safeParse({ ...failed, diagnostic: 'expired' }).success, false);
  const { result, lcd } = rejected(1, null, 'review_declined', 'reviewDeclined');
  assert.equal(result.status, 'rejected');
  result.error.message = '历史记录';
  const old = sequenceDelivery('recording', { steps: [operations[0]] }, { result, lcd }, undefined, 'en');
  assert.equal(old.event.error, result.error.message);
  assert.equal(old.event.errorText, undefined);
});

async function submit(language: Language | undefined, approve: boolean,
    prepare?: (host: Awaited<ReturnType<typeof countedFixture>>) => void) {
  const host = await countedFixture();
  prepare?.(host);
  const events: AgentEvent[] = [];
  const rows: Record<string, unknown>[] = [];
  const answer = await runAssistant({
    intent: 'Add 2 to itself', language, openCalculator: async () => host.context.mcp,
    provider: { name: 'mock', async listModels() { return []; }, async complete() {
      return { kind: 'tool_calls', calls: [{ id: 'test', name: 'execute_sequence', arguments: { steps: operations } }] };
    } },
    sequenceReview: { async confirm() { return approve; } },
    onEvent: event => events.push(event),
    log: { file: '', runId: 'language', trace: true, async flush() {}, write(type, fields) { rows.push({ type, ...fields }); } },
  });
  const tool = events.find(event => event.type === 'tool_result');
  assert.ok(tool);
  return { host, answer, tool, rows };
}

test('Declining review sends no keys and delivers one consistent answer, event, and debugger diagnostic', async () => {
  for (const language of ['en', 'zh-Hans', undefined] as const) {
    const { host, answer, tool, rows } = await submit(language, false);
    const expected = language === 'en' ? sequenceEn.reviewDeclined : sequenceZhHans.reviewDeclined;
    assert.deepEqual(host.press(), []);
    assert.equal(answer.status, 'rejected');
    assert.equal(answer.answer, expected);
    assert.equal(tool.error, expected);
    assert.deepEqual(tool.errorText, { en: sequenceEn.reviewDeclined, 'zh-Hans': sequenceZhHans.reviewDeclined });
    assert.deepEqual(rows.find(r => r.stage === 'sequence_rejected')?.errorText, tool.errorText);
    assert.deepEqual(rows.find(r => r.stage === 'finish')?.reasonText, tool.errorText);
    assert.deepEqual(rows.find(r => r.type === 'tool_result')?.errorText, tool.errorText);
  }
});

test('Lost and partial receipts retain their transmission state and never trigger a second input', async () => {
  for (const language of ['en', 'zh-Hans'] as const) {
    for (const lost of [true, false]) {
      const { host, answer, tool, rows } = await submit(language, true, f => {
        const call = f.transport.handle;
        f.transport.handle = async (...args) => {
          const receipt = await call(...args);
          if (args[0] !== 'press_keys') return receipt;
          if (lost) throw Error('private transport detail');
          return { accepted: ['two'], cancelled: false, rejected: [] };
        };
      });
      const key = lost ? 'receiptLost' : 'partialPress';
      assert.deepEqual(host.press(), [['two', 'enter']]);
      assert.equal(answer.status, lost ? 'unknown' : 'partial');
      assert.equal(answer.answer, (language === 'en' ? sequenceEn : sequenceZhHans)[key]);
      assert.equal(tool.error, answer.answer);
      assert.deepEqual(tool.errorText, { en: sequenceEn[key], 'zh-Hans': sequenceZhHans[key] });
      const verify = rows.find(r => r.stage === 'verify');
      assert.equal(verify?.inputSent, lost ? null : true);
      assert.deepEqual(verify?.accepted, lost ? null : ['two']);
      assert.deepEqual(verify?.errorText, tool.errorText);
      const final = rows.find(r => r.stage === 'finish');
      assert.equal(final?.reason, answer.answer);
      assert.deepEqual(final?.reasonText, tool.errorText);
      if (!lost) assert.deepEqual(rows.find(r => r.stage === 'receipt')?.errorText, tool.errorText);
      assert.doesNotMatch(JSON.stringify([rows, answer]), /private transport detail/);
    }
  }
});

test('An incorrect object keeps its actual value even when the host explains the mismatch in English', async () => {
  const { host, answer, tool } = await submit('en', true, f => { f.frames[1] = f.raw(3, 7); });
  assert.equal(answer.status, 'partial');
  assert.equal(answer.answer, sequenceEn.stackValue);
  assert.equal(answer.stack?.text, '3');
  assert.equal(tool.errorText?.['zh-Hans'], sequenceZhHans.stackValue);
  assert.deepEqual(host.press(), [['two', 'enter']]);
});
