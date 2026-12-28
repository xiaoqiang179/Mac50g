import { Socket } from 'node:net';
import { isDeepStrictEqual } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { ReadBuffer, serializeMessage } from '@modelcontextprotocol/sdk/shared/stdio.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { throwIfAborted } from '../abort.js';

export interface SandboxConnection {
  call(input: Record<string, unknown>, signal?: AbortSignal): Promise<unknown>;
  disconnect?(): Promise<void>;
}

export class SandboxFailure extends Error {
  // Unknown is the default for broken replies, including faults with familiar validation codes.
  constructor(readonly code: string, readonly inputSent: false | null = null) {
    super('Private calculator request failed.');
  }
}

export function confirmedUnsent(error: unknown): boolean {
  return error instanceof SandboxFailure && error.inputSent === false;
}

// Only the app can supply the duplex descriptor. Neither MCP discovery nor a failed
// request can redirect this connection to a filesystem socket or another device.
class ParentTransport implements Transport {
  onmessage?: Transport['onmessage'];
  onclose?: Transport['onclose'];
  onerror?: Transport['onerror'];

  constructor(private readonly channel: Socket) {}

  async start() {
    const reader = new ReadBuffer({ maxBufferSize: 2 << 20 });
    this.channel.on('data', (chunk: Buffer) => {
      try {
        reader.append(chunk);
        for (let frame = reader.readMessage(); frame; frame = reader.readMessage()) this.onmessage?.(frame);
      } catch {
        this.channel.destroy();
      }
    });
    this.channel.once('close', () => this.onclose?.());
    this.channel.on('error', () => this.onerror?.(new SandboxFailure('disconnected')));
  }

  async send(message: JSONRPCMessage) {
    const line = serializeMessage(message);
    if (Buffer.byteLength(line) > 64 * 1024 || !this.channel.writable) throw new SandboxFailure('disconnected', false);
    await new Promise<void>((resolve, reject) => {
      this.channel.write(line, error => error ? reject(new SandboxFailure('disconnected')) : resolve());
    });
  }

  async close() { this.channel.destroy(); }
}

export function privateSandbox(socket: Socket): SandboxConnection {
  const client = new Client({ name: 'mac50g-agent', version: '1' });
  let connected: Promise<void> | undefined;
  async function connect() {
    await client.connect(new ParentTransport(socket), { timeout: 5_000 });
    if (client.getServerVersion()?.name !== 'Mac50g-Sandbox') throw new SandboxFailure('wrongSession');
  }
  return {
    disconnect: () => client.close(),
    async call(input, signal) {
      throwIfAborted(signal);
      try { await (connected ??= connect()); }
      catch (error) {
        // A handshake never forwards the pending calculator operation.
        throw new SandboxFailure(error instanceof SandboxFailure ? error.code : 'disconnected', false);
      }
      throwIfAborted(signal);
      const result = await client.callTool({ name: 'sandbox', arguments: input }, undefined,
        // A native save panel and the normal unsaved-document choice can outlive a device command.
        { signal, timeout: input.action === 'document' ? 600_000 : 40_000 });
      if (result.isError) {
        const item = Array.isArray(result.content) ? result.content[0] : undefined;
        const code = item?.type === 'text' && /^[A-Za-z]{1,48}$/.test(item.text) ? item.text : 'disconnected';
        const unsent = isDeepStrictEqual(result.structuredContent, { inputSent: false });
        throw new SandboxFailure(code, unsent ? false : null);
      }
      if (!result.structuredContent) throw new SandboxFailure('invalidFrame');
      return result.structuredContent;
    },
  };
}
