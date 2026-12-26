import { numberKeys } from './number-entry.js';

export function matrixRows(value: string): string[][] {
  const normalized = value.replaceAll('−', '-');
  if (!normalized.startsWith('[[') || !normalized.endsWith(']]')) throw new Error('需要完整的整数矩阵');
  const rows = normalized.slice(2, -2).split(/\]\s*,?\s*\[/).map(row => {
    const values = row.trim().split(/\s*,\s*|\s+/);
    if (!values.every(v => /^-?\d+$/.test(v))) throw new Error('需要完整的整数矩阵');
    return values;
  });
  if (rows.some(row => row.length !== rows[0].length)) throw new Error('矩阵各行长度不一致');
  return rows;
}

export function matrixEntryRows(
  rows: string[][], cellKeys = (value: string) => numberKeys(value).slice(0, -1),
): string[][] {
  return rows.map((row, i) => {
    const keys = i ? ['right'] : ['leftShift', 'multiply'];
    keys.push('leftShift', 'multiply');
    for (const [j, value] of row.entries()) {
      if (j) keys.push('space');
      // Move the cursor between cells. Commit the whole matrix at the end so
      // entries never reach the stack individually.
      keys.push(...cellKeys(value));
    }
    if (i === rows.length - 1) keys.push('enter');
    return keys;
  });
}
