import type { MCPToolHandle } from '../src/mcp-client.js';
import { readSequenceSnapshot } from '../src/sequence/readback.js';

export function integer(value: number) {
  if (value < 1 || value > 9) throw Error('The fixture encodes only digits 1 through 9');
  return Buffer.from([4, 1, 6, 2, 0, 7, 0, 0, 0, 0, value, 0]).toString('base64');
}

export function sample(objects: string[] = []) {
  const labels = ['EDIT', '[空]', 'RCL', '', '[空]', 'CLEAR'];
  const menu = labels.map((s, i) => 'F' + (i + 1) + ': ' + s).join(' | ');
  return {
    available: true, depth: objects.length,
    levels: objects.map((nibblesBase64, i) => ({
      level: i + 1, nibbleCount: Buffer.from(nibblesBase64, 'base64').length, nibblesBase64,
    })),
    display: {
      available: true, width: 131, height: 80, pixelsBase64: Buffer.alloc(131 * 80).toString('base64'),
      // Synthetic PNGs test attachment transport. Real frames and graphic
      // prints are verified on an isolated host.
      pngBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6FsAAAAASUVORK5CYII=',
      text: "RAD XYZ DEC R= 'X'\n{HOME}\n2:\n1: 999\n" + menu,
      mainRegionUnrecognizedRatio: 0,
      elements: labels.map((text, i) => ({ text, key: 'soft' + (i + 1), selected: false })),
    },
    printer: { available: true, rawBase64: '', paperID: 'test', bytes: 0, text: '', lineCount: 0, graphicsLineCount: 0 },
  };
}

export function idle(depth: number) {
  return { cpuIdle: true, romLoaded: true, shutdown: false, keyboardPending: false, heldKeys: [] as string[],
    inputLocked: true, stackDepth: depth, stackDepthValid: true };
}

export function read(callTool: MCPToolHandle['callTool'], timeoutMs = 600) {
  return readSequenceSnapshot({ callTool }, { intervalMs: 1, timeoutMs });
}

export function observe(snapshot: ReturnType<typeof sample>) {
  return read(async name => name === 'get_status' ? idle(snapshot.depth) : snapshot);
}
