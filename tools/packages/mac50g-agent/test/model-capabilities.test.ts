import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { createProvider, getModelCapabilities, probeModel, requireCapabilities, type ProviderOptions } from '../src/providers/factory.js';
import { maximumOutputTokens, outputLimit } from '../src/providers/sdk.js';

const manual: ProviderOptions = {
  model: 'organization/experimental', baseURL: 'https://manual.invalid/v1', protocol: 'responses',
  apiKey: 'synthetic', stream: false, vision: false, reasoningEffort: 'medium',
};

const settings = { system: 'Device instructions', messages: [{ role: 'user' as const, content: 'User data' }], tools: [] };

function solve(init?: RequestInit) {
  const wire = JSON.parse(String(init?.body));
  const content = (wire.input ?? wire.messages).at(-1).content;
  const text = typeof content === 'string' ? content : content[0].text;
  const codes: string[] = JSON.parse(text.split('\n').at(-1));
  assert.equal(new Set(codes).size, 6);
  const sorted: string[] = [];
  for (const code of codes) sorted[Number(code[1])] = code[0];
  return sorted.join('');
}

function result(id: string, reasoning = true, args: object = {}) {
  return {
    id: 'r_1', model: id, status: 'completed', created_at: 1793084908,
    output: [{ type: 'function_call', id: 'i', call_id: 'c', status: 'completed', name: 'report', arguments: JSON.stringify(args) }],
    usage: { input_tokens: 10, output_tokens: 8, output_tokens_details: { reasoning_tokens: reasoning ? 4 : 0 } },
  };
}

test('Metadata is scoped by service, protocol and credential and includes unsupported and unverified models', async () => {
  const options: ProviderOptions = { ...manual, baseURL: 'https://discovery.invalid/v1', stream: true,
    fetch: async (input, init) => {
      assert.equal(new Request(input, init).method, 'GET');
      return Response.json({ data: [
        { id: manual.model, version: 'v1', capabilities: { tools: true, reasoning: { supported: true },
          vision: false, streaming: true } },
        { id: '__proto__', capabilities: { tools: false } }, { id: 'not-yet-released' },
      ] });
    },
  };
  assert.throws(() => requireCapabilities('openai', options));
  const catalog = await createProvider('openai', options).discoverModels!();
  assert.deepEqual(catalog.models, [manual.model, '__proto__', 'not-yet-released']);
  assert.deepEqual(catalog.capabilities?.['__proto__'], { source: 'metadata', tools: false });
  assert.deepEqual(catalog.capabilities?.['not-yet-released'], { source: 'unknown' });
  assert.deepEqual(getModelCapabilities('openai', options), {
    source: 'metadata', version: 'v1', reasoning: true, tools: true, vision: false, stream: true,
  });
  requireCapabilities('openai', options);
  assert.throws(() => requireCapabilities('openai', { ...options, vision: true }), { code: 'unsupported_vision_model' });
  for (const changes of [{ apiKey: 'other' }, { baseURL: 'https://elsewhere.invalid' },
    { protocol: 'chat' as const }, { model: 'not-yet-released' }]) {
    assert.throws(() => requireCapabilities('openai', { ...options, ...changes }));
  }
});

test('Only explicit approval permits one synthetic probe without catalog access, device data or alternate URLs', async () => {
  const requests: Request[] = [];
  let reported = 'model-snapshot';
  const options: ProviderOptions = { ...manual, maxOutputTokens: 3072,
    fetch: async (url, init) => {
      requests.push(new Request(url, init));
      return Response.json(result(reported, true, requests.length === 1 ? { letters: solve(init) } : {}));
    },
  };
  await assert.rejects(probeModel('openai', options, false));
  await assert.rejects(probeModel('openai', options, 'yes' as unknown as boolean));
  assert.equal(requests.length, 0);
  assert.throws(() => requireCapabilities('openai', options));
  const evidence = await probeModel('openai', options, true);
  assert.deepEqual(evidence, { source: 'probe', reasoning: true, tools: true });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, manual.baseURL + '/responses');
  const body = JSON.parse(await requests[0].text());
  assert.equal(body.model, manual.model);
  assert.equal(body.max_output_tokens, 1024);
  assert.equal(body.reasoning.effort, 'medium');
  assert.equal(body.store, false);
  assert.notEqual(body.stream, true);
  assert.deepEqual(body.tools.map((t: { name: string }) => t.name), ['report']);
  assert.doesNotMatch(JSON.stringify(body), /User data|Device instructions|input_image|read_calculator|execute_sequence|synthetic-key/);
  requireCapabilities('openai', options);
  for (const change of [{ reasoningEffort: 'high' as const }, { stream: true }, { vision: true }]) {
    assert.throws(() => requireCapabilities('openai', { ...options, ...change }));
  }
  const provider = createProvider('openai', options);
  reported = 'silently-rerouted';
  await assert.rejects(provider.complete({ ...settings, tools: [{ name: 'report' }] }), { code: 'unsupported_reasoning_model' });
  assert.throws(() => requireCapabilities('openai', options));
});

test('A catalog version change invalidates a successful probe including a late response', async () => {
  let version = 1;
  let notify!: () => void;
  const started = new Promise<void>(resolve => { notify = resolve; });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const options: ProviderOptions = { ...manual, baseURL: 'https://versions.invalid/v1',
    fetch: async (url, init) => {
      if (new Request(url, init).method === 'GET') return Response.json({ data: [{ id: manual.model, version }] });
      if (version === 2) { notify(); await gate; }
      return Response.json(result(manual.model!, true, { letters: solve(init) }));
    },
  };
  const provider = createProvider('openai', options);
  await provider.listModels();
  await probeModel('openai', options, true);
  await provider.listModels();
  requireCapabilities('openai', options);
  version++;
  await provider.listModels();
  assert.throws(() => requireCapabilities('openai', options));
  const late = probeModel('openai', options, true);
  await started;
  version++;
  await provider.listModels();
  release();
  await assert.rejects(late, { code: 'unsupported_reasoning_model' });
  assert.throws(() => requireCapabilities('openai', options));
});

test('An accepted parameter cannot substitute for reasoning evidence or a valid function call', async () => {
  for (const [index, output] of [
    result(manual.model!, false), result(manual.model!, true, { letters: 'wrong' }),
    { ...result(manual.model!), reasoning: { effort: 'none' } },
    { ...result(manual.model!), status: 'incomplete' },
  ].entries()) {
    const options: ProviderOptions = { ...manual, baseURL: 'https://invalid.invalid/' + index,
      fetch: async (_, init) => {
        if (index !== 1) output.output[0].arguments = JSON.stringify({ letters: solve(init) });
        return Response.json(output);
      } };
    if (index === 0) assert.equal((await probeModel('openai', options, true)).reasoning, undefined);
    else await assert.rejects(probeModel('openai', options, true));
    assert.throws(() => requireCapabilities('openai', options));
  }
});

test('The visual probe verifies the returned colors and sends no device image', async () => {
  for (const correct of [true, false]) {
    const options: ProviderOptions = { ...manual, baseURL: 'https://picture.invalid/v1', vision: true,
      fetch: async (_, init) => {
        const body = JSON.parse(String(init?.body));
        const url = body.input[1].content[1].image_url;
        const data = Buffer.from(url.split(',')[1], 'base64');
        const pixels = inflateSync(data.subarray(41, 41 + data.readUInt32BE(33)));
        const colors = Array.from({ length: 5 }, (_, i) => {
          const [r, g, b] = pixels.subarray(1 + 144 * i, 4 + 144 * i);
          return b ? 'B' : r && g ? 'Y' : g ? 'G' : 'R';
        }).join('');
        return Response.json(result(manual.model!, true, { letters: solve(init), colors: correct ? colors : 'wrong' }));
      },
    };
    assert.equal((await probeModel('openai', options, true)).vision, correct);
    requireCapabilities('openai', { ...options, vision: false });
    if (correct) requireCapabilities('openai', options);
    else assert.throws(() => requireCapabilities('openai', options), { code: 'unsupported_vision_model' });
  }
});

test('Explicit non-streaming protocols preserve final answers, effort, limits, usage and cancellation', async () => {
  for (const protocol of ['chat', 'responses', 'messages'] as const) {
    const requests: Request[] = [];
    const model = 'new-custom-model';
    const options: ProviderOptions = { ...manual, protocol, model, maxOutputTokens: 5000, reasoningEffort: 'low',
      fetch: async (url, init) => {
        requests.push(new Request(url, init));
        const usage = { input_tokens: 15, output_tokens: 11 };
        if (protocol === 'messages') return Response.json({ type: 'message', id: 'm1', model, role: 'assistant',
          stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }], usage });
        if (protocol === 'responses') return Response.json({ id: 'r1', model, status: 'completed', created_at: 1793084908, usage,
          output: [{ type: 'message', id: 'm1', role: 'assistant', content: [{ type: 'output_text', text: 'ok', annotations: [] }] }] });
        return Response.json({ model, choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 15, completion_tokens: 11 } });
      },
    };
    const provider = createProvider('openai', options);
    const deltas: string[] = [];
    const answer = await provider.complete({ ...settings, callbacks: { onTextDelta: text => deltas.push(text) } });
    assert.equal(answer.kind, 'final');
    assert.equal(answer.text, 'ok');
    assert.deepEqual(deltas, ['ok']);
    assert.equal(answer.usage?.outputTokens, 11);
    assert.equal(requests[0].url, manual.baseURL + '/' + (protocol === 'chat' ? 'chat/completions' : protocol));
    const body = JSON.parse(await requests[0].text());
    assert.notEqual(body.stream, true);
    assert.equal(body.max_tokens ?? body.max_output_tokens ?? body.max_completion_tokens, 5000);
    if (protocol === 'messages') assert.deepEqual(body.thinking, { type: 'enabled', budget_tokens: 1024 });
    else assert.equal(body.reasoning?.effort ?? body.reasoning_effort, 'low');
    await assert.rejects(provider.complete({ ...settings, signal: AbortSignal.abort() }), { name: 'AbortError' });
    assert.equal(requests.length, 1);
  }
});

test('A real streaming tool call and reasoning signal enable an unlisted model without a second request', async () => {
  let requests = 0;
  const options: ProviderOptions = {
    ...manual, baseURL: 'https://stream.invalid', stream: true, protocol: 'chat', reasoningEffort: 'low',
    fetch: async (_, init) => {
      requests++;
      const wire = JSON.parse(String(init?.body));
      assert.equal(wire.stream, true);
      assert.equal(wire.reasoning_effort, 'low');
      const frames = [
        { choices: [{ index: 0, delta: { reasoning_content: 'test' } }] },
        { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: 'probe_1', type: 'function',
          function: { name: 'report', arguments: JSON.stringify({ letters: solve(init) }) } }] }, finish_reason: 'tool_calls' }] },
      ];
      return new Response(frames.map(frame => 'data: ' + JSON.stringify(frame) + '\n\n').join('') + 'data: [DONE]\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } });
    },
  };
  const facts = await probeModel('deepseek', options, true);
  assert.deepEqual(facts, { source: 'probe', reasoning: true, tools: true, stream: true });
  requireCapabilities('deepseek', options);
  assert.equal(requests, 1);
});

test('Text-only replay keeps call IDs and encrypted reasoning but excludes all inline image parts', async () => {
  let sent = '';
  const provider = createProvider('openai', {
    ...manual, baseURL: 'https://no-image.invalid',
    fetch: async (_, init) => {
      sent = String(init?.body);
      return Response.json({ id: 'resp', created_at: 1793084908, model: manual.model, status: 'completed',
        output: [{ type: 'message', id: 'answer', role: 'assistant', content: [{ type: 'output_text', text: 'ok', annotations: [] }] }],
        usage: { input_tokens: 9, output_tokens: 3 } });
    },
  });
  const image = { type: 'image' as const, data: 'aW1hZ2U=', mediaType: 'image/png' };
  await provider.complete({
    system: 'Check the stack.', tools: [{ name: 'read' }],
    messages: [
      { role: 'user', content: [image] },
      { role: 'assistant', content: '', toolCalls: [{ id: 'call', name: 'read', arguments: {} }],
        replay: { provider: 'openai', protocol: 'responses', assistant: { role: 'assistant', content: [
          { ...image, type: 'file' },
          { type: 'reasoning', text: '', providerOptions: { openai: { itemId: 'rs', reasoningEncryptedContent: 'opaque' } } },
          { type: 'tool-call', toolCallId: 'call', toolName: 'read', input: {} },
        ] } } },
      { role: 'tool_result', name: 'read', toolCallId: 'call', content: [{ type: 'text', text: 'verified' }, image] },
    ],
  });
  assert.doesNotMatch(sent, /aW1hZ2U=|input_image|image_url|input_file/);
  assert.match(sent, /encrypted_content":"opaque/);
  assert.match(sent, /function_call_output/);
  assert.match(sent, /verified/);
});

test('Explicit reasoning disablement or an impossible Messages budget never reaches the network', async () => {
  let sent = 0;
  for (const change of [{ reasoningEffort: 'none' as never }, { protocol: 'messages' as const, maxOutputTokens: 512 }]) {
    const provider = createProvider('openai', { ...manual, ...change,
      fetch: async () => { sent++; return new Response(null, { status: 400 }); } });
    await assert.rejects(provider.complete(settings), { code: 'model_request_failed' });
  }
  assert.equal(sent, 0);
});

test('An alias with provider metadata pins the first reported version and stops on a changed receipt', async () => {
  let snapshot = 'deployment-a';
  const options: ProviderOptions = { ...manual, baseURL: 'https://versions.invalid/aliases',
    fetch: async (url, init) => {
      if (new Request(url, init).method === 'GET') return Response.json({
        data: [{ id: manual.model, capabilities: { reasoning: true, tools: true } }],
      });
      return Response.json({ id: 'r1', created_at: 1793084908, model: snapshot, status: 'completed',
        output: [{ type: 'message', id: 'answer', role: 'assistant', content: [{ type: 'output_text', text: 'ok', annotations: [] }] }],
        usage: { input_tokens: 9, output_tokens: 3 } });
    },
  };
  const provider = createProvider('openai', options);
  await provider.listModels();
  requireCapabilities('openai', options);
  assert.equal((await provider.complete(settings)).kind, 'final');
  snapshot = 'deployment-b';
  await assert.rejects(provider.complete(settings), { code: 'unsupported_reasoning_model' });
  assert.throws(() => requireCapabilities('openai', options));
});

test('A superseded probe may not reinstate older evidence even when the model ID stays the same', async () => {
  let signal!: () => void, release!: () => void;
  const ready = new Promise<void>(resolve => { signal = resolve; });
  const wait = new Promise<void>(resolve => { release = resolve; });
  let count = 0;
  const options: ProviderOptions = { ...manual, baseURL: 'https://overlap.invalid',
    fetch: async (_, init) => {
      const first = count++ === 0;
      if (first) { signal(); await wait; }
      return Response.json(result(manual.model!, first, { letters: solve(init) }));
    },
  };
  const late = probeModel('openai', options, true);
  await ready;
  assert.equal((await probeModel('openai', options, true)).reasoning, undefined);
  release();
  await assert.rejects(late, { code: 'unsupported_reasoning_model' });
  assert.throws(() => requireCapabilities('openai', options));
});

test('Only explicit positive token capacities survive metadata discovery and version changes', async () => {
  let catalog: object[] = [
    { id: manual.model, version: 'one', context_length: 128_000, top_provider: {
      context_length: 96_000, max_completion_tokens: 20_000,
    }, capabilities: { responses: { max_output_tokens: 12_000 }, chat: { max_output_tokens: 3_000 } } },
    { id: 'malformed', context_window: '999', max_output_tokens: -4, limits: { maxOutputTokens: 2.5 },
      top_provider: { context_length: Number.MAX_SAFE_INTEGER + 1 }, max_tokens: 9_999 },
    { id: 'manual-128k', context_length: null },
  ];
  const options: ProviderOptions = { ...manual, baseURL: 'https://metadata.invalid/data',
    fetch: async () => Response.json({ data: catalog }) };
  const provider = createProvider('openai', options);
  const first = await provider.discoverModels!();
  const expected = { source: 'metadata', version: 'one', contextWindow: 96_000, maxOutputTokens: 12_000 };
  assert.deepEqual(first.capabilities?.[manual.model!], expected);
  assert.deepEqual(getModelCapabilities('openai', options), expected);
  assert.deepEqual(first.capabilities?.malformed, { source: 'unknown' });
  assert.deepEqual(first.capabilities?.['manual-128k'], { source: 'unknown' });
  assert.throws(() => requireCapabilities('openai', options));
  assert.equal(getModelCapabilities('openai', { ...options, protocol: 'chat' }).contextWindow, undefined);
  catalog = [{ id: manual.model, version: 'two', limits: { contextWindow: 45_000 } }];
  await provider.listModels();
  assert.deepEqual(getModelCapabilities('openai', options), { source: 'metadata', version: 'two', contextWindow: 45_000 });
  catalog = [];
  await provider.listModels();
  assert.deepEqual(getModelCapabilities('openai', options), { source: 'unknown' });
});

test('Negotiated output never exceeds the current deployment, user setting, or local safety bound', async () => {
  const sent: number[] = [];
  let version = 1;
  let limit: number | undefined = 6_000;
  const settingsFor = (maxOutputTokens?: number): ProviderOptions => ({
    ...manual, maxOutputTokens, baseURL: 'https://metadata.invalid/limits',
    fetch: async (url, init) => {
      if (new Request(url, init).method === 'GET') {
        return Response.json({ data: [{ id: manual.model, version, max_output_tokens: limit }] });
      }
      sent.push(JSON.parse(String(init?.body)).max_output_tokens);
      return Response.json({ id: 'resp', created_at: 1793084908, model: manual.model, status: 'completed',
        output: [{ type: 'message', id: 'answer', role: 'assistant', content: [{ type: 'output_text', text: 'ok', annotations: [] }] }],
        usage: { input_tokens: 9, output_tokens: 3 } });
    },
  });
  const provider = createProvider('openai', settingsFor());
  await provider.listModels();
  await provider.complete(settings);
  await createProvider('openai', settingsFor(3500)).complete(settings);
  version++;
  limit = 900;
  await provider.listModels();
  await provider.complete(settings);
  version++;
  limit = undefined;
  await provider.listModels();
  await provider.complete(settings);
  await createProvider('openai', settingsFor(Number.MAX_SAFE_INTEGER)).complete(settings);
  assert.deepEqual(sent, [6_000, 3500, 900, outputLimit, maximumOutputTokens]);
  assert.equal(getModelCapabilities('openai', settingsFor()).maxOutputTokens, undefined);
});

test('A small endpoint limit constrains the approved probe without inventing capacity or disabling thinking', async () => {
  const options: ProviderOptions = {
    ...manual, baseURL: 'https://metadata.invalid/probe',
    fetch: async (url, init) => {
      if (new Request(url, init).method === 'GET') {
        return Response.json({ data: [{ id: manual.model, max_output_tokens: 768, context_window: 8192 }] });
      }
      const body = JSON.parse(String(init?.body));
      assert.equal(body.max_output_tokens, 768);
      assert.equal(body.reasoning.effort, 'medium');
      return Response.json(result(manual.model!, true, { letters: solve(init) }));
    },
  };
  await createProvider('openai', options).listModels();
  assert.deepEqual(await probeModel('openai', options, true), {
    source: 'probe', reasoning: true, tools: true, maxOutputTokens: 768, contextWindow: 8192,
  });
  const messages = { ...options, protocol: 'messages' as const };
  await createProvider('openai', messages).listModels();
  await assert.rejects(probeModel('openai', messages, true), { code: 'model_request_failed' });
});
