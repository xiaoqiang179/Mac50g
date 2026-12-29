import { z } from 'zod';
import { parseDisplayHeader } from '../calculator-state.js';
import { focus as observedFocus, screenKind } from '../sandbox/input.js';
import type { SequenceReply } from './result.js';

const frame = z.object({
  available: z.literal(true), width: z.literal(131), height: z.literal(80),
  pixelsBase64: z.string().length(13976), pngBase64: z.string().max(128 * 1024),
});
const layout = z.object({
  text: z.string(), mainRegionUnrecognizedRatio: z.number().min(0).max(1),
  kind: screenKind.optional(), visibleText: z.string().optional(), focus: observedFocus.optional(),
  softKeyStates: z.array(z.string()).length(6).optional(),
  elements: z.array(z.object({
    text: z.string(), key: z.string().optional(), selected: z.boolean().nullable(),
    x: z.int().optional(), y: z.int().optional(), width: z.int().optional(), height: z.int().optional(),
  })),
});

export interface SequenceDisplay {
  kind?: z.infer<typeof screenKind>;
  visibleText?: string;
  softKeyStates?: string[];
  focus?: { text: string; x: number; y: number; width: number; height: number };
  pixels: Buffer;
  lcd: NonNullable<SequenceReply['lcd']>;
  display: SequenceReply['result']['display'];
  main: boolean;
  verifiedEntry?: boolean;
}

// ROM 2.15 shows one-shot and locked user keys beside the directory. Both can
// run an assigned object even when Shift and ALPHA are clear.
export function hasUserKeyboard(text: string): boolean {
  const row = text.split('\n', 2)[1] ?? '';
  const flags = row.slice(row.indexOf('}') + 1);
  // The guide spells the one-shot flag 1USR. The 2.15 LCD renders 1US.
  return /(?:^|\s)(?:1USR?|USR)(?:\s|$)/.test(flags);
}

export function readSequenceDisplay(value: unknown, expectedInput?: string): SequenceDisplay | null {
  const parsed = frame.safeParse(value);
  if (!parsed.success) return null;
  // Use one host sample for stability and graphics checks. Deliver the PNG
  // separately without redrawing it from OCR.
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
  result.kind = recognized.data.kind;
  result.visibleText = recognized.data.visibleText;
  result.softKeyStates = recognized.data.softKeyStates;
  result.focus = recognized.data.focus;
  const focus = elements.find(e => e.selected && !e.key);
  if (!result.kind && focus && focus.x !== undefined && focus.y !== undefined && focus.width && focus.height) {
    result.focus = { text: focus.text, x: focus.x, y: focus.y, width: focus.width, height: focus.height };
  }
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
  // Convert only blank slots. Preserve unrecognized labels and the position of every subsequent key.
  result.display = { text: body, softkeys: softkeys.map(s => s === '[空]' ? '' : s) };
  // Dialogs, input lines, and editors can leave parts of the header or old stack visible. Require a
  // verified RPN main screen.
  const header = parseDisplayHeader(body);
  const draft = elements.some(e => !e.key && e.x === 0 && e.y === 64 && e.height === 8 && !/^1:/.test(e.text));
  // A native panel observation already accounts for focus, overlays and
  // wrapped levels. Do not infer the active panel from a menu caption.
  if (result.kind && !expectedInput) {
    result.main = result.kind === 'mainStack' && !result.focus && !hasUserKeyboard(body) &&
      header.mode === 'RPN' && menu.length === 6;
    return result;
  }
  // Legacy recordings lack native panel geometry.
  const dialog = softkeys.some(s => /^(?:CANCL|CANCEL|OK|YES|NO)$/.test(s));
  const stackLayout = header.mode === 'RPN' && !!header.angle && !!header.base &&
    /^\{[^}\n]+\}/m.test(body) && /^1:/m.test(body) && !/\bPRG\b|\bError\s*:/i.test(body) &&
    !hasUserKeyboard(body) && !dialog && menu.length === 6 &&
    !elements.some(e => e.selected === true) && mainRegionUnrecognizedRatio < 0.5;
  result.main = stackLayout && !draft && !body.includes('◄') && (!result.kind || result.kind === 'mainStack');
  if (expectedInput && stackLayout) {
    // Read the stack only with a single-line draft left by this sequence at this
    // step. Never start a new sequence from it.
    const line = elements.filter(e => !e.key && e.y === 64 && e.height === 8);
    // The ROM cursor blinks. Even when hidden, the entire echo must appear
    // immediately after 1: with no omitted characters.
    const rows = body.split('\n');
    const echo = rows.at(-1);
    result.verifiedEntry = line.length === 1 && line[0].x === 0 && line[0].text === echo &&
      /^1:/.test(rows.at(-2) ?? '') && !rows.slice(0, -1).some(row => row.includes('◄')) &&
      (echo === expectedInput || echo === expectedInput + '◄');
  }
  return result;
}
