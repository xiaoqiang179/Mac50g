import { z } from 'zod';
import { arrayPrintLines, matchesPrintedLines, printLines } from '../planning/paper.js';
import { parseLiteral } from './input.js';
import { sequenceStackSchema, type SequenceResult, type SequenceStack } from './result.js';

const count = z.int().nonnegative();
// 与 CalculatorReadback.maximumPaperBytes 一致，超过宿主取证上限时不能据截断片段确认。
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
  // Buffer 会容忍多种损坏的 Base64 输入。纸带只接受宿主原样发出的完整字节流。
  if (rawBase64.length !== Math.ceil(bytes / 3) * 4) return null;
  const raw = Buffer.from(rawBase64, 'base64');
  if (!paperID.trim() || raw.length !== bytes || raw.toString('base64') !== rawBase64 ||
      lineCount > bytes || graphicsLineCount > lineCount ||
      (lineCount === 0 ? text !== '' : text.split('\n').length !== lineCount)) return null;
  return Object.freeze(parsed.data);
}

function change(before: Reading, after: Reading): { delta: PaperDelta; appended?: Buffer } {
  const unknown = { delta: { available: false, text: null, bytes: null } } as const;
  // 清空重打可能恰好复现旧内容。世代号和原始前缀都相同，才可把后缀归到本次调用。
  if (!before || !after || after.paperID !== before.paperID || after.bytes < before.bytes ||
      after.lineCount < before.lineCount || after.graphicsLineCount < before.graphicsLineCount ||
      !after.text.startsWith(before.text)) return unknown;
  const raw = Buffer.from(after.rawBase64, 'base64');
  if (!raw.subarray(0, before.bytes).equals(Buffer.from(before.rawBase64, 'base64'))) return unknown;
  const appended = raw.subarray(before.bytes);
  if (!appended.length && (before.text !== after.text || before.lineCount !== after.lineCount ||
      before.graphicsLineCount !== after.graphicsLineCount)) return unknown;

  // Swift 按换行符连接所有物理行。只去掉历史与新增行之间的分隔符，保留本次的空行。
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
      // PRST 保留字符串定界符，PR1 只输出内容，空字符串仍发送一组 CR LF。
      if (typeof text === 'string') return [whole ? '"' + text + '"' : text];
    } catch { /* 不是已解码的字符串原文，不能凭引号猜测。 */ }
    return;
  }
  if (type !== 'vector' && type !== 'matrix' && type !== 'list') return format(type, value);

  // 复数内的逗号不能当列分隔符，实数末尾的小数点和整数精度也不能丢。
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

  // ROM 2.15 的 PRST 从栈底往栈顶打印，矩阵只有首行带层号，末尾另有一个空行。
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
  // PRLCD 在 ENTER 时打印的画面可能仍有命令行。逐位比对提供的真实帧，缺帧或不同均不能确认。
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

export function verifyPaperStep(
  before: Reading, after: Reading, command: string | undefined, stack: SequenceStack | null, pixels?: Uint8Array,
): { delta: PaperDelta; verified: boolean; issue?: string } {
  const { delta, appended } = change(before, after);
  const fail = (issue: string) => ({ delta, verified: false, issue });
  if (!before || !after || !appended) return fail('纸带不可读、已重置或旧内容发生变化，无法核实增量');
  if (command === 'PRLCD') {
    if (after.graphicsLineCount !== before.graphicsLineCount + 10 || after.lineCount !== before.lineCount + 10 ||
        delta.text !== '\n'.repeat(9) || !matchesScreen(appended, pixels)) {
      return fail('无法将新增纸带图形与打印时的完整 LCD 逐像素核对');
    }
  } else if (command === 'PR1' || command === 'PRST') {
    const lines = expectedLines(stack, command === 'PRST');
    // 字节、物理折行和对象都要吻合。未经核实的字符集不能按 UTF-8 代替打印机编码。
    if (!lines || lines.some(line => /[^ -~]/.test(line)) ||
        !appended.equals(Buffer.from(lines.join('\r\n') + '\r\n', 'ascii')) ||
        !matchesPrintedLines(before, after, lines)) {
      return fail('新增纸带与打印前的对象、顺序或份数不符，无法确认打印');
    }
  } else if (appended.length) return fail('未请求打印的步骤出现纸带新增字节');
  return { delta, verified: true };
}
