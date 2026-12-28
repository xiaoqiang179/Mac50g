import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { runAssistant } from '../src/assistant.js';
import { createCheckpoint } from '../src/checkpoint.js';
import { openConversationLog } from '../src/conversation-log.js';
import { assembleHandbook, embeddingModel, handbookFormat } from '../src/handbook-content.js';
import { createProvider } from '../src/providers/factory.js';
import { countedFixture } from './sequence-host.js';
import { sample } from './sequence-sample.js';

// Stub only HTTP, manual material, and the device. A lookup precedes two rejected proposals.
const intent = '【离线合成样例】生成一个 8×8 随机矩阵，求秩，按顺序打印原矩阵和秩。';
const tail = [{ keys: ['evaluate'] }, { cmd: 'DUP' }, { cmd: 'PR1' },
  { push: "'RANK'" }, { keys: ['evaluate'] }, { cmd: 'PR1' }];
const plans = [[{ push: "'RANM({8,8})'" }, ...tail], [{ push: '{8,8}' }, { push: "'RANM'" }, ...tail]];
const original = Array.from({ length: 8 }, (_, i) =>
  'Synthetic sample ' + (i + 1) + '. A matrix with equal row and column counts is square.').join('\n');
const image = sample().display.pngBase64;

function reply(index: number) {
  assert.ok(index === 0 || plans[index - 1], 'No further request after two consecutive rejections');
  const call = { id: 'call_' + index, index: 0, type: 'function',
    function: index === 0 ? { name: 'search_manual', arguments: JSON.stringify({ query: 'RANM' }) }
      : { name: 'execute_sequence', arguments: JSON.stringify({ steps: plans[index - 1] }) } };
  const events = [
    { choices: [{ index: 0, delta: { reasoning_content: 'mock-private-reasoning' } }] },
    { choices: [{ index: 0, delta: { tool_calls: [call] } }] },
    { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
    { choices: [], usage: { prompt_tokens: 900 + index * 150, completion_tokens: 110 + index * 20,
      completion_tokens_details: { reasoning_tokens: 35 }, prompt_cache_hit_tokens: index * 500 } },
  ];
  return new Response(events.map(e => 'data: ' + JSON.stringify(e) + '\n\n').join('') + 'data: [DONE]\n\n',
    { headers: { 'content-type': 'text/event-stream' } });
}

async function exercise(directory?: string) {
  const sent: Record<string, any>[] = [];
  const provider = createProvider('deepseek', {
    model: 'deepseek-flash', apiKey: 'fake-private-key', baseURL: 'https://offline.invalid',
    fetch: async (_, init) => {
      sent.push(JSON.parse(String(init?.body)));
      return reply(sent.length - 1);
    },
  });
  const host = await countedFixture();
  const png = Buffer.from(image, 'base64');
  const log = directory ? await openConversationLog({ intent, provider: provider.name, model: provider.model }, directory)
    : undefined;
  const result = await runAssistant({
    intent, provider, log, checkpoint: createCheckpoint(),
    sequenceReview: { confirm: async () => assert.fail('Failed preflight must skip confirmation') },
    openCalculator: async () => host.context.mcp,
    lookupHandbook: async query => {
      assert.equal(query, 'RANM');
      assert.equal(sent.length, 1);
      return assembleHandbook({
        format: handbookFormat, model: embeddingModel, mode: 'vector', fallback: null,
        results: [{ id: 'G1', pdf: '/private/sample.pdf', book: 'Synthetic', bookId: 'demo', startPage: 8, endPage: 9,
          titleZh: '合成索引', titleEn: 'Square matrix', vector: { score: 0.89, language: 'zh' }, original,
          images: [{ kind: 'figure', imageId: 'demo', bytes: png.length, page: 8, ordinal: 1 }] }],
      }, () => png);
    },
  });
  assert.equal(sent.length, 3);
  assert.ok(sent[0].tools.some((t: any) => t.function.name === 'search_manual'));
  assert.ok(!JSON.stringify(sent[0]).includes(image));
  assert.ok(sent.every(r => r.messages.some((m: any) => m.role === 'user' && m.content === intent)));
  assert.doesNotMatch(JSON.stringify(sent[0]), /Synthetic sample/);
  for (const request of sent.slice(1)) {
    const tool = request.messages.find((m: any) => m.role === 'tool' && m.tool_call_id === 'call_0');
    assert.ok(tool.content.includes(original));
    assert.equal(request.messages.filter((m: any) => JSON.stringify(m).includes(original.split('\n')[0])).length, 1);
    const frame = request.messages.find((m: any) => m.content?.[0]?.text === 'Manual figure (call_0)');
    assert.equal(frame.content[1].image_url.url, 'data:image/png;base64,' + image);
  }
  assert.match(JSON.stringify(sent[1]), /mock-private-reasoning/);
  assert.doesNotMatch(JSON.stringify(sent), /合成索引/);
  assert.deepEqual(host.press(), []);
  assert.equal(result.status, 'rejected');
  if (log) {
    await log.flush();
    const raw = await readFile(log.file, 'utf8');
    assert.doesNotMatch(raw, /mock-private-reasoning|fake-private-key|local-only|private\/sample/);
    assert.ok(!raw.includes(host.frames[0].sessionID));
    const rows = raw.trim().split('\n').map(line => JSON.parse(line));
    const by = (type: string) => rows.filter(r => r.type === type);
    const proposals = by('model_response').flatMap(r =>
      r.response.calls.filter((c: any) => c.name === 'execute_sequence').map((c: any) => c.arguments.steps));
    assert.deepEqual(proposals, plans);
    assert.deepEqual(by('model_response').map(r => r.modelMetrics.usage.reasoningTokens), [35, 35, 35]);
    assert.deepEqual(by('tool_start').find(r => r.name === 'execute_sequence').args, {});
    const decisions = by('tool_result').filter(r => r.name === 'execute_sequence').map(r => r.result.error);
    assert.deepEqual(decisions.map(e => [e.code, e.step, e.inputSent]),
      [['invalid_input', 1, false], ['unsupported_object', 2, false]]);
    assert.equal(by('run_end')[0].result.status, 'rejected');
    assert.equal(by('manual_context')[0].parentId, by('tool_start')[0].eventId);
    assert.equal(by('manual_context')[0].toolCallId, 'call_0');
    assert.ok(by('model_outbound')[0].eventId < by('manual_context')[0].eventId);
    assert.ok(by('manual_context')[0].eventId < by('model_outbound')[1].eventId);
    for (const type of ['model_context', 'model_outbound']) {
      assert.deepEqual(by(type).map(r => r.parentId), by('model_request').map(r => r.eventId));
    }
    // Capture source text and images once and scope later references to the same run.
    const texts = rows.flatMap(r => Object.values(r.traceTexts ?? {}));
    // A provider may concatenate a JSON header and the passage in the tool result.
    const sourceTexts = texts.filter(t => String(t).includes(original));
    assert.ok(sourceTexts.length > 0);
    assert.equal(new Set(sourceTexts).size, sourceTexts.length);
    assert.equal(raw.split(image).length, 2);
    // Integration creates an empty directory for AppKit to read the same
    // fixtures. Ordinary unit tests clean up the logs.
    const destination = process.env.MAC50G_DEBUGGER_TEST_FIXTURE;
    if (destination) await writeFile(join(destination, 'fixture.jsonl'), raw, { flag: 'wx', mode: 0o600 });
  }
  return { sent, result };
}

test('Tracing two offline rejections keeps proposals, attachments, and the first error without changing requests or results', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'mac50g-debugger-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  assert.deepEqual(await exercise(directory), await exercise());
});
