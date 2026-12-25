import { z } from 'zod';
import { parseDisplayHeader } from '../calculator-state.js';
import type { SequenceReply } from './result.js';

const frame = z.object({
  available: z.literal(true), width: z.literal(131), height: z.literal(80),
  pixelsBase64: z.string().length(13976), pngBase64: z.string().max(128 * 1024),
});
const layout = z.object({
  text: z.string(), mainRegionUnrecognizedRatio: z.number().min(0).max(1),
  elements: z.array(z.object({
    text: z.string(), key: z.string().optional(), selected: z.boolean().nullable(),
    x: z.int().optional(), y: z.int().optional(), height: z.int().optional(),
  })),
});

export interface SequenceDisplay {
  pixels: Buffer;
  lcd: NonNullable<SequenceReply['lcd']>;
  display: SequenceReply['result']['display'];
  main: boolean;
  verifiedEntry?: boolean;
}

export function readSequenceDisplay(value: unknown, expectedInput?: string): SequenceDisplay | null {
  const parsed = frame.safeParse(value);
  if (!parsed.success) return null;
  // 同一次宿主采样的像素用于稳定性和图形打印核对，PNG 单独交付，不从 OCR 重新绘制。
  const { pixelsBase64, pngBase64 } = parsed.data;
  const pixels = Buffer.from(pixelsBase64, 'base64');
  const png = Buffer.from(pngBase64, 'base64');
  if (pixels.length !== 131 * 80 || pixels.toString('base64') !== pixelsBase64 || pixels.some(p => p > 1) ||
      !pngBase64.startsWith('iVBORw0KGgoAAAANSUhEU') || png.toString('base64') !== pngBase64 ||
      png.length < 57 || png.subarray(-12).toString('hex') !== '0000000049454e44ae426082') return null;
  const result: SequenceDisplay = {
    pixels, lcd: { type: 'image', mediaType: 'image/png', data: pngBase64 }, display: null, main: false,
  };
  const recognized = layout.safeParse(value);
  if (!recognized.success) return result;
  const { text, elements, mainRegionUnrecognizedRatio } = recognized.data;
  const menu = elements.filter(e => e.key !== undefined);
  const softkeys = Array<string>(6).fill('');
  let body = text;
  if (menu.length) {
    if (menu.length !== 6 || menu.some((e, i) => e.key !== 'soft' + (i + 1))) return result;
    menu.forEach((e, i) => { softkeys[i] = e.text; });
    const suffix = softkeys.map((label, i) => 'F' + (i + 1) + ': ' + label).join(' | ');
    if (text !== suffix && !text.endsWith('\n' + suffix)) return result;
    body = text.slice(0, -suffix.length - 1);
  } else if (/(?:^|\n)F1: /.test(text)) return result;
  // 原始识字区分空位和未识别的标签。只转换前者，不能把后面的键往前挪。
  result.display = { text: body, softkeys: softkeys.map(s => s === '[空]' ? '' : s) };
  // 弹窗、输入行和编辑器可能保留部分状态栏甚至原栈行。只在能确认 RPN 主屏时使用对象。
  const header = parseDisplayHeader(body);
  const draft = elements.some(e => !e.key && e.x === 0 && e.y === 64 && e.height === 8 && !/^1:/.test(e.text));
  const dialog = softkeys.some(s => /^(?:CANCL|CANCEL|OK|YES|NO)$/.test(s));
  const stackLayout = header.mode === 'RPN' && !!header.angle && !!header.base &&
    /^\{[^}\n]+\}/m.test(body) && /^1:/m.test(body) && !/\bPRG\b|\bError\s*:/i.test(body) &&
    !dialog && menu.length === 6 &&
    !elements.some(e => e.selected === true) && mainRegionUnrecognizedRatio < 0.5;
  result.main = stackLayout && !draft && !body.includes('◄');
  if (expectedInput && stackLayout) {
    // 只有本段键序在当前步留下的单行草稿才可读栈，不能拿它给新序列作起点。
    const line = elements.filter(e => !e.key && e.y === 64 && e.height === 8);
    // ROM 的光标会闪烁，隐藏时仍须看见紧跟 1: 的完整回显，不能省略任意字符。
    const rows = body.split('\n');
    const echo = rows.at(-1);
    result.verifiedEntry = line.length === 1 && line[0].x === 0 && line[0].text === echo &&
      /^1:/.test(rows.at(-2) ?? '') && !rows.slice(0, -1).some(row => row.includes('◄')) &&
      (echo === expectedInput || echo === expectedInput + '◄');
  }
  return result;
}
