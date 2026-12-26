import type { SequenceDiagnostic } from './diagnostic.js';
import { z } from 'zod';
import { arrayPrintLines, matchesPrintedLines, printLines } from '../print-lines.js';
import { parseLiteral } from './input.js';
import { sequenceStackSchema, type SequenceResult, type SequenceStack } from './result.js';

const count = z.int().nonnegative();
// Match CalculatorReadback.maximumPaperBytes. Truncated tape beyond the host limit cannot confirm a print.
const maxBytes = 1 << 20;
const paper = z.object({
  available: z.literal(true), paperID: z.string().min(1),
  bytes: count.max(maxBytes), rawBase64: z.string(), text: z.string(), lineCount: count, graphicsLineCount: count,
});
export type PaperSnapshot = Readonly<z.infer<typeof paper>>;
export type PaperDelta = NonNullable<SequenceResult['printer']>;
type Reading = PaperSnapshot | null;

export function readPaper(value: unknown): Reading {
  const parsed = paper.safeParse(value);
  if (!parsed.success) return null;
  const { paperID, bytes, rawBase64, text, lineCount, graphicsLineCount } = parsed.data;
  // Buffer accepts some malformed Base64 strings. Require the exact
  // complete byte stream emitted by the host.
  if (rawBase64.length !== Math.ceil(bytes / 3) * 4) return null;
  const raw = Buffer.from(rawBase64, 'base64');
  if (!paperID.trim() || raw.length !== bytes || raw.toString('base64') !== rawBase64 ||
      lineCount > bytes || graphicsLineCount > lineCount ||
      (lineCount === 0 ? text !== '' : text.split('\n').length !== lineCount)) return null;
  return Object.freeze(parsed.data);
}

function change(before: Reading, after: Reading): { delta: PaperDelta; appended?: Buffer } {
  const unknown = { delta: { available: false, text: null, bytes: null } } as const;
  // Clearing and reprinting can recreate old content. Require matching generation
  // and raw prefix before attributing new tape.
  if (!before || !after || after.paperID !== before.paperID || after.bytes < before.bytes ||
      after.lineCount < before.lineCount || after.graphicsLineCount < before.graphicsLineCount ||
      !after.text.startsWith(before.text)) return unknown;
  const raw = Buffer.from(after.rawBase64, 'base64');
  if (!raw.subarray(0, before.bytes).equals(Buffer.from(before.rawBase64, 'base64'))) return unknown;
  const appended = raw.subarray(before.bytes);
  if (!appended.length && (before.text !== after.text || before.lineCount !== after.lineCount ||
      before.graphicsLineCount !== after.graphicsLineCount)) return unknown;

  // Swift joins physical lines with newlines. Strip only the separator
  // after the old tape and keep new blank lines.
  const suffix = after.text.slice(before.text.length);
  const text = before.lineCount && suffix.startsWith('\n') ? suffix.slice(1) : suffix;
  return { delta: { available: true, bytes: appended.length, text }, appended };
}

export function paperDelta(before: Reading, after: Reading): PaperDelta {
  return change(before, after).delta;
}

function objectLines({ type, value }: SequenceStack['levels'][number], whole: boolean): string[] | undefined {
  if (type === 'unknown') return;
  const format = (objectType: string, text: string) => printLines({ available: true, depth: 1, objectType, text });
  if (type === 'name' || type === 'algebraic') {
    if (value.startsWith("'") && value.endsWith("'")) return format('algebraic', value.slice(1, -1));
    return;
  }
  if (type === 'string') {
    try {
      const text: unknown = JSON.parse(value);
      // PRST preserves string delimiters. PR1 prints only the contents. An
      // empty string still emits one CR LF pair.
      if (typeof text === 'string') return [whole ? '"' + text + '"' : text];
    } catch { /* Quotes alone cannot identify a decoded string. */ }
    return;
  }
  if (type !== 'vector' && type !== 'matrix' && type !== 'list') return format(type, value);

  // Keep commas inside complex numbers, trailing decimal points on reals, and every integer digit.
  const literal = parseLiteral(value);
  if (literal?.kind !== type) return;
  const rows = literal.rows.map(row => row.map(item =>
    item.startsWith('(') ? format('complex', item)![0] : item));
  if (type === 'list') return [rows[0].length ? '{ ' + rows[0].join(' ') + ' }' : '{ }'];
  return arrayPrintLines(rows, type === 'vector');
}

function expectedLines(stack: SequenceStack | null, whole: boolean) {
  if (!stack || !sequenceStackSchema.safeParse(stack).success) return;
  if (!whole) return stack.depth ? objectLines(stack.levels[0], false) : undefined;

  // ROM 2.15 prints PRST from bottom to top. Only the first matrix row
  // gets a level number. One blank line follows.
  const lines: string[] = [];
  if (!stack.depth) lines.push('Empty Stack');
  for (let i = stack.depth - 1; i >= 0; i--) {
    const object = objectLines(stack.levels[i], true);
    if (!object) return;
    lines.push(`${i + 1}: ${object[0]}`, ...object.slice(1));
  }
  lines.push('');
  return lines;
}

function matchesScreen(raw: Buffer, pixels?: Uint8Array) {
  // PRLCD may capture the command line on ENTER. Require a bitwise match to the
  // supplied real frame. A missing frame fails.
  const width = 131, height = 80;
  if (!pixels || pixels.length !== width * height || raw.length !== height / 8 * (width + 4)) return false;
  let offset = 0;
  for (let y = 0; y < height; y += 8) {
    if (raw[offset++] !== 27 || raw[offset++] !== width) return false;
    for (let x = 0; x < width; x++) {
      const column = raw[offset++];
      for (let bit = 0; bit < 8; bit++) {
        if (((column >> bit) & 1) !== pixels[(y + bit) * width + x]) return false;
      }
    }
    if (raw[offset++] !== 13 || raw[offset++] !== 10) return false;
  }
  return true;
}

function matchesObjects(before: PaperSnapshot, after: PaperSnapshot, appended: Buffer, lines?: string[]) {
  // Match bytes, physical wrapping and objects. Never assume UTF-8 for an unverified printer encoding.
  return !!lines && !lines.some(line => /[^ -~]/.test(line)) &&
    appended.equals(Buffer.from(lines.join('\r\n') + '\r\n', 'ascii')) && matchesPrintedLines(before, after, lines);
}

export function matchesTopCopies(before: PaperSnapshot, after: PaperSnapshot, stack: SequenceStack, count: number) {
  const { appended } = change(before, after);
  const lines = expectedLines(stack, false);
  return !!appended && !!lines && count > 0 &&
    matchesObjects(before, after, appended, Array.from({ length: count }, () => lines).flat());
}

export function verifyPaperStep(
  before: Reading, after: Reading, command: string | undefined, stack: SequenceStack | null, pixels?: Uint8Array,
): { delta: PaperDelta; verified: boolean; issue?: SequenceDiagnostic } {
  const { delta, appended } = change(before, after);
  const fail = (issue: SequenceDiagnostic) => ({ delta, verified: false, issue });
  if (!before || !after || !appended) return fail('paperUnavailable');
  if (command === 'PRLCD') {
    if (after.graphicsLineCount !== before.graphicsLineCount + 10 || after.lineCount !== before.lineCount + 10 ||
        delta.text !== '\n'.repeat(9) || !matchesScreen(appended, pixels)) {
      return fail('paperScreen');
    }
  } else if (command === 'PR1' || command === 'PRST') {
    const lines = expectedLines(stack, command === 'PRST');
    if (!matchesObjects(before, after, appended, lines)) {
      return fail('paperObjects');
    }
  } else if (appended.length) return fail('unexpectedPrint');
  return { delta, verified: true };
}
