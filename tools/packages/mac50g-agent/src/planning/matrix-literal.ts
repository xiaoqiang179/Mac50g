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

export const sizePattern = /(\d+|[一二三四五六七八九十])\s*(?:[×x*乘]\s*(\d+|[一二三四五六七八九十])|行\s*(\d+|[一二三四五六七八九十])\s*列|阶)/i;
const digit = (s: string) => /^\d+$/.test(s) ? Number(s) : '零一二三四五六七八九十'.indexOf(s);

export function dimensions(match: RegExpExecArray) {
  return { rows: digit(match[1]), cols: digit(match[2] ?? match[3] ?? match[1]) };
}

export function sizeReply(text: string) {
  const value = text.trim().replace(/[。！!.]+$/, '').replace(/^(?:就用|用|要|选|设为|来个)\s*/, '')
    .replace(/\s*(?:的(?:矩阵|方阵)?|矩阵|方阵)$/, '');
  const match = sizePattern.exec(value);
  if (match && match[0] === value) return dimensions(match);
  if (/^(?:\d+|[一二三四五六七八九十])$/.test(value)) return { rows: digit(value), cols: digit(value) };
}
