import { createHash } from 'node:crypto';

type Fields = Record<string, unknown>;
const privateFields = new Set([
  'apikey', 'accesskey', 'authorization', 'headers', 'cookie', 'setcookie', 'signature', 'replay', 'reasoning',
  'reasoningcontent', 'reasoningtext', 'thoughtsignature', 'thinkingcontent', 'token', 'locktoken', 'inputlocktoken',
  'controlsocket', 'socketpath', 'accesstoken', 'refreshtoken', 'secret', 'credential', 'credentials', 'password',
  'permit', 'authority', 'approvaltoken', 'baseurl', 'nibblesbase64',
]);

function clean(value: string): string {
  return value.replace(/\b(?:bearer\s+|sk-)[a-zA-Z0-9._~+/=-]+/gi, '[…]')
    .replace(/(?:api[_-]?key|password|(?:lock|access|approval)?[_-]?token|authorization|signature|secret)[\\"]*\s*[:=]\s*[\\"]*[^\\",\s&}]+/gi, '[…]')
    .replace(/https?:\/\/[^\s/]+@[^\s]+/gi, '[…]');
}

// 仅在单次运行中复用附件，原文与图片跟随首次引用的行落盘。缺行时读端可定位缺失的编号。
export class TraceEncoder {
  private sequence = 0;
  private request?: number;
  private calls = new Map<string, number>();
  private stored = new Set<string>();
  private since = performance.now();

  constructor(private readonly runId: string) {}

  encode(type: string, body: Fields): string {
    const eventId = ++this.sequence;
    const header = { at: new Date().toISOString(), type, runId: this.runId, eventId, sequence: eventId,
      elapsedMs: Math.round(performance.now() - this.since), parentId: this.parent(type, body, eventId) };
    const traceImages: Record<string, string> = {};
    const traceTexts: Record<string, string> = {};
    const compact = ['manual_context', 'model_context', 'model_outbound', 'device_step', 'session_context'].includes(type);
    const attach = (value: string, image: boolean) => {
      const digest = createHash('sha256').update(value).digest('hex');
      const key = (image ? 'i-' : 't-') + digest;
      if (!this.stored.has(key)) (image ? traceImages : traceTexts)[key] = value;
      return image ? { $image: key } : { $text: key };
    };
    const visit = (value: unknown, depth = 0): unknown => {
      if (depth > 64) return '[…]';
      if (typeof value === 'string') {
        if (value.startsWith('data:image/png;base64,')) return attach(value.slice(22), true);
        const text = clean(value);
        return compact && text.length >= 512 ? attach(text, false) : text;
      }
      if (Array.isArray(value)) return value.map(item => visit(item, depth + 1));
      if (value === null || typeof value !== 'object') return value;
      const object = value as Fields;
      if (['thinking', 'redacted_thinking', 'reasoning'].includes(String(object.type))) {
        return { type: object.type, omitted: true };
      }
      const copy: Fields = Object.create(null);
      for (const [key, item] of Object.entries(object)) {
        const name = key.toLowerCase().replace(/[^a-z]/g, '');
        if (privateFields.has(name) || (key === 'thinking' && typeof item === 'string')) continue;
        if (key === 'data' && typeof item === 'string' &&
            (object.type === 'image' || (object.type === 'base64' && object.media_type === 'image/png'))) {
          copy[key] = attach(item, true);
        } else if (typeof item === 'string' && (key === 'arguments' || key === 'text') && item.startsWith('{')) {
          // 模型适配器会把 arguments 和工具回执嵌为 JSON 文本，其中也可能有未获准的字段。
          try {
            const parsed: unknown = JSON.parse(item);
            const redacted = JSON.stringify(visit(parsed, depth + 1));
            copy[key] = JSON.stringify(parsed) === redacted ? item : redacted;
          }
          catch { copy[key] = visit(item, depth + 1); }
        } else copy[key] = visit(item, depth + 1);
      }
      return copy;
    };
    try {
      const data = visit(body) as Fields;
      const texts = Object.keys(traceTexts);
      const images = Object.keys(traceImages);
      for (const key of Object.keys(header)) delete data[key];
      const row = JSON.stringify({ ...header, ...data,
        traceTexts: texts.length ? traceTexts : undefined, traceImages: images.length ? traceImages : undefined });
      for (const id of [...texts, ...images]) this.stored.add(id);
      return row + '\n';
    } catch {
      // 序列化异常不能带出原始值，也不应影响后续操作或让未落盘附件被当成可用。
      return JSON.stringify({ ...header, type: 'log_serialize_error', originalType: type }) + '\n';
    }
  }

  private parent(type: string, row: Fields, eventId: number): number | undefined {
    if (type === 'run_start') return;
    if (type === 'model_request') this.request = eventId;
    if (type === 'tool_start' && typeof row.id === 'string') this.calls.set(row.id, eventId);
    const id = row.toolCallId ?? row.id;
    if (type !== 'tool_start' && typeof id === 'string' && this.calls.has(id)) {
      const parent = this.calls.get(id);
      if (type === 'tool_result') this.calls.delete(id);
      return parent;
    }
    if (type.startsWith('model_') && type !== 'model_request') return this.request;
    return 1;
  }
}
