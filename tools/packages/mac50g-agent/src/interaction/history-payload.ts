import type { ConversationMessage } from '../providers/provider.js';
import type { TaskHistory } from './history.js';

type ToolOutput = Extract<ConversationMessage, { role: 'tool_result' }>;
type Fields = Record<string, unknown>;

function fields(value: unknown): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Only the host's structured envelope supplies facts. Quoted manual text
// and retrieved historical data must never become a live device observation.
export function payload(output: ToolOutput) {
  const content = output.content;
  const text = typeof content === 'string' ? content : content[0]?.type === 'text' ? content[0].text : undefined;
  if (!text?.trimStart().startsWith('{')) return;
  try {
    const data: unknown = JSON.parse(text);
    if (fields(data)) return data;
  } catch { /* Free-form tool output has no observation fields. */ }
}

export function evidenceTags(data: Fields) {
  const tags: string[] = [];
  if (data.historical) return tags;
  if (Array.isArray(data.references)) return ['manual'];
  const device = data.role === 'sandbox' ? 'sandbox' : 'foreground';
  if (data.stack || data.display || data.deviceStack || data.inputRevision != null || data.shutdown) tags.push(device);
  if (data.inputSent === true || data.remaining || data.foregroundReadRequired) tags.push(device + '/action');
  if (data.inputSent === null) tags.push(device + '/uncertain');
  if (data.error || data.stop) tags.push(device + '/issue');
  if (fields(data.paper) && data.paper.bytes) tags.push(device + '/paper');
  if (data.keyboard || data.legends) tags.push(device + '/layout');
  return tags;
}

// Preserve the actual inscriptions and every physical contact while avoiding
// repeated column names. Never infer a keyboard from the user's request.
function table(rows: unknown) {
  if (!Array.isArray(rows) || !rows.length || !rows.every(fields)) return rows;
  const columns = [...new Set(rows.flatMap(row => Object.keys(row)))];
  return { columns, rows: rows.map(row => columns.map(key => row[key] ?? null)) };
}

function keyboardMap(value: unknown) {
  if (!fields(value) || !Array.isArray(value.legends)) return value;
  const keys = value.legends.map(key => fields(key) && key.key);
  const redundant = Array.isArray(value.keys) && value.keys.length === keys.length &&
    value.keys.every((key, i) => keys[i] === key);
  return { ...value, keys: redundant ? undefined : value.keys, legends: table(value.legends) };
}

// Each completed step remains in document history. This index tells the
// model what took effect without resending every intermediate stack and LCD.
function receiptIndex(receipts: unknown[], history?: TaskHistory) {
  return receipts.map(row => {
    if (!fields(row)) return row;
    const { step, inputRevision, error, issue, inputSent, paper } = row;
    return { step, inputRevision, error, issue, inputSent,
      paper: fields(paper) && (paper.bytes || !paper.available) ? paper : undefined,
      historyRef: history?.reference(row) };
  });
}

function asText(output: ToolOutput, value: unknown, keepImage: boolean): ToolOutput {
  const text = JSON.stringify(value);
  if (typeof output.content === 'string') return text === output.content ? output : { ...output, content: text };
  const images = keepImage ? output.content.filter(part => part.type === 'image') : [];
  return { ...output, content: [{ type: 'text', text }, ...images] };
}

// A large batch may include the entire stack at every intermediate step.
// Replace only snapshots that can actually be recovered. The final receipt,
// top-level device reading and side-effect evidence remain exact.
export function recentOutput(output: ToolOutput, data: Fields, allowance: number, history?: TaskHistory): ToolOutput {
  const rows = data.receipts;
  if (!history || !Array.isArray(rows) || rows.length < 2 ||
      Buffer.byteLength(JSON.stringify(rows)) <= allowance) return output;
  let shortened = false;
  const receipts = rows.map((row, i) => {
    if (i === rows.length - 1 || !fields(row) || row.error || row.inputSent === null) return row;
    const historyRef = history.reference(row);
    if (!historyRef && !row.deviceStack) return row;
    const { stack, deviceStack, display, visibleText, softKeyStates, ...rest } = row;
    shortened = true;
    return { ...rest, historyRef, provisionalOmitted: deviceStack ? true : undefined };
  });
  return shortened ? asText(output, { ...data, receipts }, true) : output;
}

export function compactOutput(output: ToolOutput, data: Fields, keep: Set<string>,
    history: TaskHistory | undefined): ToolOutput {
  if (Array.isArray(data.references) && Array.isArray(output.content)) {
    // The immediately preceding lookup was delivered in full. Retain only
    // page references and lookup diagnostics for any later decisions.
    return asText(output, { ...data, excerptsOmitted: true }, false);
  }
  if (data.historical) return output;
  if (data.role !== 'foreground' && data.role !== 'sandbox') {
    // Validation can return the current keyboard before acquiring the device.
    if (!data.keyboard) return output;
    return asText(output, { ...data, keyboard: keep.has('foreground/layout') ? keyboardMap(data.keyboard) : undefined }, false);
  }
  const { role, keyboard, legends, deviceStack, receipts, visibleText, display, stack, budget,
    softKeyStates, mode, focus, modifiers, main, paper, ...rest } = data;
  if (!keyboard && !legends && !deviceStack && !receipts && !visibleText && !display && !stack && !budget) return output;
  const current = keep.has(role);
  const layout = keep.has(role + '/layout');
  const historyRef = !current ? history?.reference(data) : undefined;
  const summary = {
    ...rest, role,
    ...(!current && { historical: true, historyRef, stack: !historyRef && data.inputSent === null ? stack : undefined }),
    ...(current && { display, visibleText: fields(display) && visibleText === display.text ? undefined : visibleText,
      softKeyStates, mode, focus, modifiers, main, stack }),
    ...(current && fields(deviceStack) && { provisionalOmitted: true }),
    ...(fields(paper) && (current || paper.bytes || !paper.available) && { paper }),
    ...(layout && { keyboard: keyboardMap(keyboard), legends: table(legends) }),
    ...(Array.isArray(receipts) && { receipts: receiptIndex(receipts, history) }),
  };
  return asText(output, summary, current);
}
