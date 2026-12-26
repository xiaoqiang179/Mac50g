import { randomUUID } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { HP50G_KEYS } from '@mac50g/shared';
import type { SandboxConnection } from '../src/sandbox/client.js';
import type { NativeFrame } from '../src/sandbox/receipt.js';

// Produce a valid 4× monochrome frame without a ROM, an image library or user data.
function chunk(name: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(name), data]);
  const bytes = Buffer.alloc(data.length + 12);
  bytes.writeUInt32BE(data.length);
  body.copy(bytes, 4);
  // The earliest supported Node 20 builds lack zlib.crc32. Only this small fixture needs a PNG checksum.
  let crc = -1;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  bytes.writeUInt32BE(~crc >>> 0, bytes.length - 4);
  return bytes;
}
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
  chunk('IHDR', Buffer.from('0000020c000001400800000000', 'hex')),
  chunk('IDAT', deflateSync(Buffer.alloc(525 * 320))), chunk('IEND', Buffer.alloc(0))]).toString('base64');

export class PrivateROM implements SandboxConnection {
  calls: Record<string, unknown>[] = [];
  instance = randomUUID();
  session = randomUUID();
  paperID = randomUUID();
  revision = 0;
  change?: (frame: NativeFrame, input: Record<string, unknown>) => void;

  async call(input: Record<string, unknown>, signal?: AbortSignal) {
    signal?.throwIfAborted();
    this.calls.push(input);
    const { action } = input;
    if (action === 'close') return {};
    if (action === 'restore' || action === 'restart') {
      this.revision++;
      this.session = randomUUID();
      this.paperID = randomUUID();
    }
    if (action === 'restart') {
      this.instance = randomUUID();
      this.revision = 0;
    }
    const keyInput = action === 'run' || action === 'program';
    const result: NativeFrame = {
      role: 'sandbox', conversation: String(input.conversation), task: Number(input.task),
      instance: this.instance, session: this.session, sequence: this.calls.length, revision: this.revision,
      outcome: 'completed', usage: { keys: 0, instructions: 0, paperBytes: 0 },
      requested: keyInput ? 1 : 0, submitted: keyInput ? 1 : 0,
      confirmed: keyInput ? [['enter']] : [], edges: keyInput ? [true, false].map(pressed => ({ row: 0, mask: 1, pressed })) : [],
      display: {
        kind: 'mainStack', text: '1: 5', modifiers: 0, unrecognizedInkRatio: 0,
        softKeys: HP50G_KEYS.slice(0, 6).map(key => ({ key, state: 'blank', label: '' })),
      },
      png, paper: '', paperText: '', paperID: this.paperID, graphicsLines: 0, paperLines: 0,
      stack: [Buffer.from([4, 1, 6, 2, 0, 7, 0, 0, 0, 0, 5, 0]).toString('base64')],
    };
    if (action === 'start' || action === 'restart') {
      result.legends = HP50G_KEYS.map(key => ({ key, alpha: '', normal: key, leftShift: '', rightShift: '' }));
    }
    if (action === 'save') result.checkpoint = randomUUID();
    this.change?.(result, input);
    return result;
  }
}

export function claim(receipt: string) {
  return { receipt, values: ['5'], printed: false, answer: 'The value is {{f1}}.',
    checks: [{ status: 'met', evidence: [receipt], finding: 'Measured {{f1}}.', requirement: 'Find the value' }] };
}
