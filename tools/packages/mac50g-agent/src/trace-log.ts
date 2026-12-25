import { createHash } from 'node:crypto';

type Fields = Record<string, unknown>;
const privateFields = new Set([
  'apikey', 'accesskey', 'authorization', 'proxyauthorization', 'headers', 'cookie', 'setcookie', 'signature', 'replay', 'reasoning',
  'reasoningcontent', 'reasoningtext', 'thoughtsignature', 'thinkingcontent', 'token', 'locktoken', 'inputlocktoken',
  'controlsocket', 'socketpath', 'accesstoken', 'refreshtoken', 'secret', 'credential', 'credentials', 'password',
  'permit', 'authority', 'approvaltoken', 'baseurl', 'nibblesbase64',
]);

function clean(value: string): string {
  // 认证头可能有方案名和多段凭据，Cookie 还可包含多组键值，不能仅遮盖第一个词。
  return value.replace(/\b(?:bearer\s+|sk-)[a-zA-Z0-9._~+/=-]+/gi, '[…]')
    .replace(/(?<![a-z0-9])(?:(?:proxy[ _-]?)?authorization|(?:set[ _-]?)?cookie|reasoning[ _-]?(?:content|text)|thinking[ _-]?content)[\\"']*[ \t]*[:=][^\r\n]+/gi, '[…]')
    .replace(/(?<![a-z0-9])(?:api[ _-]?key|access[ _-]?key|password|(?:(?:(?:input[ _-]?)?lock|access|approval|refresh)[ _-]?)?token|signature|secret|credentials?)[\\"']*[ \t]*[:=][ \t]*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;&}\]]+)/gi, '[…]')
    .replace(/https?:\/\/[^\s/]+@[^\s]+/gi, '[…]');
}

// 仅在单次运行中复用附件，原文与图片跟随首次引用的行落盘。缺行时读端可定位缺失的编号。
export class TraceEncoder {
  private sequence = 0;
  private request?: number;
  private calls = new Map<string, Array<{ eventId: number; phase: unknown; iteration: unknown; name: unknown }>>();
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
    const visit = (value: unknown, depth = 0, allowAttachments = true): unknown => {
      if (depth > 64) return '[…]';
      if (typeof value === 'string') {
        if (allowAttachments && value.startsWith('data:image/png;base64,')) return attach(value.slice(22), true);
        // 工具参数、回执和错误内容都可能是 JSON 字符串。只引用整串，否则读端无法还原内层的值和类型。
        let text: string;
        if (/^\s*[\[{]/.test(value) && value.includes('"')) {
          try {
            const parsed: unknown = JSON.parse(value);
            const redacted = JSON.stringify(visit(parsed, depth + 1, false));
            text = JSON.stringify(parsed) === redacted ? value : redacted;
          } catch { text = clean(value); }
        } else text = clean(value);
        return allowAttachments && compact && text.length >= 512 ? attach(text, false) : text;
      }
      if (Array.isArray(value)) return value.map(item => visit(item, depth + 1, allowAttachments));
      if (value === null || typeof value !== 'object') return value;
      const object = value as Fields;
      if (typeof object.type === 'string' && ['thinking', 'redacted_thinking', 'reasoning'].includes(object.type)) {
        return { type: object.type, omitted: true };
      }
      const copy: Fields = Object.create(null);
      for (const [key, item] of Object.entries(object)) {
        const name = key.toLowerCase().replace(/[^a-z]/g, '');
        if (privateFields.has(name) || (key === 'thinking' && typeof item === 'string')) continue;
        if (allowAttachments && key === 'data' && typeof item === 'string' &&
            (object.type === 'image' || (object.type === 'base64' && object.media_type === 'image/png'))) {
          copy[key] = attach(item, true);
        } else copy[key] = visit(item, depth + 1, allowAttachments);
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
    if (type === 'tool_start' && typeof row.id === 'string') {
      const { phase, iteration, name } = row;
      this.calls.set(row.id, [...this.calls.get(row.id) ?? [], { eventId, phase, iteration, name }]);
    }
    const id = row.toolCallId ?? row.id;
    if (type !== 'tool_start' && typeof id === 'string' && this.calls.has(id)) {
      // 工具编号由模型分配。同号请求重叠且没有足够信息时保留独立事件，不能交叉认领。
      const calls = this.calls.get(id)!;
      const matches = calls.filter(call =>
        (row.phase == null || call.phase == null || call.phase === row.phase) &&
        (row.iteration == null || call.iteration == null || call.iteration === row.iteration) &&
        (type !== 'tool_result' || call.name === row.name));
      if (matches.length !== 1) return 1;
      if (type === 'tool_result') {
        calls.splice(calls.indexOf(matches[0]!), 1);
        if (!calls.length) this.calls.delete(id);
      }
      return matches[0]!.eventId;
    }
    if (type.startsWith('model_') && type !== 'model_request') return this.request;
    return 1;
  }
}
