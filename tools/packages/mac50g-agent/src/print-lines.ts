import { matrixRows } from './matrix.js';

interface ObjectRead {
  available: boolean;
  depth: number;
  objectType?: string;
  text?: string;
  formula?: string;
}

export interface Paper {
  available: boolean;
  bytes: number;
  text: string;
  graphicsLineCount?: number;
  lineCount?: number;
}

export function arrayPrintLines(rows: string[][], vector: boolean) {
  const lines = rows.map(row => '[ ' + row.join(' ') + ' ]');
  if (vector) return lines.length === 1 ? lines : undefined;
  return lines.map((line, i) => (i === 0 ? '[' : ' ') + line + (i === lines.length - 1 ? ']' : ''));
}

// 只使用已解码的栈对象推导 PR1 的逻辑行。数字全程按字符串处理，保留符号、位数及元素边界。
export function printLines(input: ObjectRead): string[] | undefined {
  const value = input.formula ?? input.text;
  if (!input.available || !value || /[\x00-\x1f\x7f]/.test(value)) return;
  const real = (s: string) => /^-?\d+$/.test(s) ? s + '.' : s;
  switch (input.objectType) {
    case 'matrix':
    case 'vector': {
      const vector = input.objectType === 'vector';
      let rows: string[][];
      try {
        rows = matrixRows(vector ? '[' + value + ']' : value);
      } catch {
        return;
      }
      return arrayPrintLines(rows, vector);
    }
    case 'integer': return /^-?\d+$/.test(value) ? [value] : undefined;
    case 'real': return [real(value)];
    case 'complex': {
      const pair = /^\(([^,]+),([^,]+)\)$/.exec(value);
      if (pair) return ['(' + real(pair[1]) + ',' + real(pair[2]) + ')'];
      return;
    }
    case 'algebraic': return ["'" + value + "'"];
    case 'string': return [value];
  }
}

// HP82240PaperTextDecoder 先把字符记入当前文本行，随后铺点阵时才换行。
// 第 25 个字符仍记在首行，此后每 24 个字符换行，恰好在边界也会产生空行。
function paperLines(line: string) {
  const lines: string[] = [];
  let start = 0;
  for (let end = 25; end <= line.length; end += 24) {
    lines.push(line.slice(start, end));
    start = end;
  }
  lines.push(line.slice(start));
  return lines;
}

export function matchesPrintedObject(before: Paper, after: Paper, input: ObjectRead): boolean {
  const lines = printLines(input);
  return !!lines && matchesPrintedLines(before, after, lines);
}

export function matchesPrintedLines(before: Paper, after: Paper, lines: string[]): boolean {
  if (!before.available || !after.available || before.graphicsLineCount !== after.graphicsLineCount ||
      !Number.isSafeInteger(before.bytes) || before.bytes < 0 || !Number.isSafeInteger(after.bytes)) return false;
  // ROM 2.15 每个逻辑行另发两个换行字节，纸带自动折行不增加传输字节。
  const bytes = lines.reduce((sum, line) => sum + line.length + 2, 0);
  if (after.bytes - before.bytes !== bytes) return false;
  const printed = lines.flatMap(paperLines);
  if (before.lineCount !== undefined || after.lineCount !== undefined) {
    if (before.lineCount === undefined || after.lineCount !== before.lineCount + printed.length) return false;
  }
  const prefix = before.text || before.lineCount ? before.text + '\n' : '';
  return after.text === prefix + printed.join('\n');
}
