import { randomInt } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { abortable, bindTimeoutSignal, throwIfAborted } from '../abort.js';
import { ModelError, type ModelCapabilities } from './models.js';
import type { ContentPart, LLMProvider } from './provider.js';

function chunk(tag: string, data: Buffer) {
  const size = Buffer.alloc(4), checksum = Buffer.alloc(4);
  const payload = Buffer.concat([Buffer.from(tag), data]);
  size.writeUInt32BE(data.length);
  // zlib.crc32 was added after the oldest supported Node 20 release.
  let crc = -1;
  for (const byte of payload) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  checksum.writeUInt32BE(~crc >>> 0);
  return Buffer.concat([size, payload, checksum]);
}

// A random image challenge distinguishes a model that can inspect the picture
// from an endpoint that accepts an image field and silently ignores it.
function testImage() {
  const palette = { R: [255, 0, 0], G: [0, 255, 0], B: [0, 0, 255], Y: [255, 255, 0] };
  const colors: (keyof typeof palette)[] = [];
  while (colors.length < 5) {
    const color = (['R', 'G', 'B', 'Y'] as const)[randomInt(4)];
    if (color !== colors.at(-1)) colors.push(color);
  }
  const row = Buffer.from([0, ...colors.flatMap(c => Array(48).fill(palette[c]).flat())]);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(240);
  header.writeUInt32BE(64, 4);
  header.set([8, 2], 8);
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array(64).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
  return { data: png.toString('base64'), answer: colors.join('') };
}

export async function runProbe(provider: LLMProvider, vision: boolean, stream: boolean, signal?: AbortSignal) {
  const image = vision ? testImage() : undefined;
  // Fresh independent inputs prevent a canned or cached call from satisfying the probe.
  const letters = Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  const digits = Array.from('0123456789');
  const codes = Array.from({ length: 6 }, () =>
    letters.splice(randomInt(letters.length), 1)[0] + digits.splice(randomInt(digits.length), 1)[0]);
  const expected = [...codes].sort((a, b) => Number(a[1]) - Number(b[1])).map(code => code[0]).join('');
  const content: ContentPart[] = [{ type: 'text', text:
    'Use the report tool once. Sort the codes by ascending digit. Return only the letters in that order.' +
    (image ? ' Also report the five colors from left to right in the image as five letters. ' +
      'Each of five equal columns is red R, green G, blue B, or yellow Y.' : '') +
    '\n' + JSON.stringify(codes) }];
  if (image) content.push({ type: 'image', mediaType: 'image/png', data: image.data });
  const deadline = bindTimeoutSignal(signal, 60_000);
  try {
    throwIfAborted(deadline.signal);
    // No device, transcript, real tool handlers or follow-up completion is available here.
    const reply = await abortable(provider.complete({
      system: 'This is a synthetic API compatibility test. Respond with only the requested tool call.',
      signal: deadline.signal, messages: [{ role: 'user', content }],
      tools: [{ name: 'report', description: 'Report the compatibility test result.', inputSchema: {
        type: 'object', properties: { letters: { type: 'string' }, ...(image && { colors: { type: 'string' } }) },
        required: image ? ['letters', 'colors'] : ['letters'], additionalProperties: false,
      } }],
    }), deadline.signal);
    throwIfAborted(deadline.signal);
    const call = reply.kind === 'tool_calls' && reply.calls.length === 1 ? reply.calls[0] : undefined;
    if (!call?.id.trim() || call.name !== 'report' || call.arguments.letters !== expected) {
      throw new ModelError('unsupported_reasoning_model');
    }
    const facts: ModelCapabilities = { source: 'probe', tools: true };
    if (stream) facts.stream = true;
    if (image) facts.vision = call.arguments.colors === image.answer;
    return facts;
  } finally {
    deadline.dispose();
  }
}
