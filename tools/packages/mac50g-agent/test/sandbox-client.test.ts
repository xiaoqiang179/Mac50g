import assert from 'node:assert/strict';
import { Duplex } from 'node:stream';
import { test } from 'node:test';
import type { Socket } from 'node:net';
import { privateSandbox, SandboxFailure } from '../src/sandbox/client.js';

function peer(name: string) {
  const requests: Record<string, any>[] = [];
  const socket = new Duplex({
    read() {},
    write(chunk, _encoding, done) {
      const request = JSON.parse(chunk);
      requests.push(request);
      const { id, method, params } = request;
      if (id !== undefined && params?.arguments?.action !== 'hold') {
        const result = method === 'initialize'
          ? { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name, version: '1' } }
          : params?.arguments?.action === 'bad' ? { isError: true, content: [{ type: 'text', text: 'invalidGesture' }],
            structuredContent: params.arguments.evidence }
            : { content: [], structuredContent: { role: 'sandbox' } };
        const reply = JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n';
        socket.push(reply.slice(0, 3));
        socket.push(reply.slice(3));
      }
      done();
    },
  });
  return { socket, requests, client: privateSandbox(socket as Socket) };
}

test('the private MCP handshake is lazy, serial and refuses an unexpected peer before forwarding anything', async () => {
  const { socket, requests, client } = peer('Other');
  try {
    assert.equal(requests.length, 0);
    await assert.rejects(client.call({ action: 'start' }), SandboxFailure);
    await assert.rejects(client.call({ action: 'start' }), SandboxFailure);
    assert.deepEqual(requests.map(r => r.method), ['initialize', 'notifications/initialized']);
  } finally { socket.destroy(); }
});

test('the private client pairs split frames, reports typed errors and cancels only its own MCP request', async () => {
  const { socket, requests, client } = peer('Mac50g-Sandbox');
  try {
    assert.deepEqual(await client.call({ action: 'start' }), { role: 'sandbox' });
    for (const evidence of [undefined, { inputSent: true }, { inputSent: 'false' }, { inputSent: false, extra: true }]) {
      await assert.rejects(client.call({ action: 'bad', evidence }), { code: 'invalidGesture', inputSent: null });
    }
    await assert.rejects(client.call({ action: 'bad', evidence: { inputSent: false } }),
      { code: 'invalidGesture', inputSent: false });
    const stop = new AbortController();
    const waiting = client.call({ action: 'hold' }, stop.signal);
    await new Promise(resolve => setImmediate(resolve));
    stop.abort();
    await assert.rejects(waiting);
    const [call, cancel] = requests.slice(-2);
    assert.equal(call.params.name, 'sandbox');
    assert.equal(call.params.arguments.action, 'hold');
    assert.equal(cancel.method, 'notifications/cancelled');
    assert.equal(cancel.params.requestId, call.id);
    assert.equal(requests.filter(r => r.method === 'initialize').length, 1);
  } finally { socket.destroy(); }
});
