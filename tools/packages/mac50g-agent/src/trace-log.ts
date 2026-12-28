import { createHash } from 'node:crypto';

type Fields = Record<string, unknown>;
const privateFields = new Set([
  'apikey', 'accesskey', 'authorization', 'proxyauthorization', 'headers', 'cookie', 'setcookie', 'signature', 'replay', 'reasoning',
  'reasoningcontent', 'reasoningtext', 'thoughtsignature', 'thinkingcontent', 'token', 'locktoken', 'inputlocktoken',
  'encryptedcontent', 'reasoningencryptedcontent', 'itemid', 'previousresponseid',
  'controlsocket', 'socketpath', 'accesstoken', 'refreshtoken', 'secret', 'credential', 'credentials', 'password',
  'permit', 'authority', 'approvaltoken', 'baseurl', 'nibblesbase64',
]);

// Only the request setting is public. Responses replay items can carry both plaintext and ciphertext.
export function reasoningSettings(value: unknown) {
  const effort = (value as Fields | null)?.effort;
  return typeof effort === 'string' && ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(effort)
    ? { effort } : undefined;
}

export function isPrivateBlock(type: unknown): boolean {
  return typeof type === 'string' && ['thinking', 'redacted_thinking', 'reasoning', 'reasoning_text',
    'summary_text', 'item_reference', 'compaction'].includes(type);
}

export function isPrivateField(key: string, value: unknown): boolean {
  const name = key.toLowerCase().replace(/[^a-z]/g, '');
  return privateFields.has(name) || (name === 'thinking' && typeof value === 'string');
}

function clean(value: string): string {
  // Redact entire authentication headers and cookies. Credentials can
  // span several words or key-value pairs.
  return value.replace(/\b(?:bearer\s+|sk-)[a-zA-Z0-9._~+/=-]+/gi, '[…]')
    .replace(/(?<![a-z0-9])(?:(?:proxy[ _-]?)?authorization|(?:set[ _-]?)?cookie|reasoning[ _-]?(?:content|text)|(?:reasoning[ _-]?)?encrypted[ _-]?content|thinking[ _-]?content)[\\"']*[ \t]*[:=][^\r\n]+/gi, '[…]')
    .replace(/(?<![a-z0-9])(?:api[ _-]?key|access[ _-]?key|password|(?:(?:(?:input[ _-]?)?lock|access|approval|refresh)[ _-]?)?token|signature|secret|credentials?)[\\"']*[ \t]*[:=][ \t]*(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;&}\]]+)/gi, '[…]')
    .replace(/https?:\/\/[^\s/]+@[^\s]+/gi, '[…]');
}

// Keep the run list readable from file ends. Index a bounded set of redacted event terms without guessing
// commands from requests.
class TraceIndex {
  private modelCalls = 0;
  private recoveries = 0;
  private transportRetries = 0;
  private corrections = 0;
  private terms = new Set<string>();

  observe(type: string, data: Fields) {
    const add = (word: unknown) => {
      if (this.terms.size < 64 && typeof word === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(word)) {
        this.terms.add(word);
      }
    };
    if (type === 'model_request') {
      this.modelCalls++;
      if (data.recovery === true) this.recoveries++;
    }
    if (type === 'model_error' && data.blocked === 'budget') {
      // Match evaluation accounting. Keep budget refusals as events and
      // exclude them from transmitted requests.
      this.modelCalls = Math.max(0, this.modelCalls - 1);
      if (data.recovery === true) this.recoveries = Math.max(0, this.recoveries - 1);
      add('budget');
    } else if (type === 'model_response' || type === 'model_error') {
      const retries = (data.modelMetrics as Fields | undefined)?.transportRetries;
      if (typeof retries === 'number' && Number.isSafeInteger(retries) && retries > 0) this.transportRetries += retries;
      const calls = (data.response as Fields | undefined)?.calls;
      if (Array.isArray(calls)) for (const call of calls) {
        add(call?.name);
        const steps = call?.arguments?.steps;
        if (Array.isArray(steps)) for (const step of steps) add(step?.cmd);
      }
    }
    if (type === 'agent_decision' && data.status === 'retry') this.corrections++;
    if (type === 'tool_start') add(data.name);
    add((data.error as Fields | undefined)?.code);
    add(((data.result as Fields | undefined)?.error as Fields | undefined)?.code);
  }

  summary() {
    const { modelCalls, recoveries, transportRetries, corrections, terms } = this;
    return { modelCalls, recoveries, transportRetries, corrections, terms: [...terms] };
  }
}

// Reuse attachments within one run only. Write text and images with their first
// reference so readers can identify missing IDs.
export class TraceEncoder {
  private sequence = 0;
  private request?: number;
  private calls = new Map<string, Array<{ eventId: number; phase: unknown; iteration: unknown; name: unknown }>>();
  private stored = new Set<string>();
  private index = new TraceIndex();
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
        // Arguments, receipts, and errors can contain JSON strings. Reference each string as a whole to
        // preserve nested types and values.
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
      if (isPrivateBlock(object.type)) {
        return { type: object.type, omitted: true };
      }
      const copy: Fields = Object.create(null);
      for (const [key, item] of Object.entries(object)) {
        if (isPrivateField(key, item)) continue;
        if (allowAttachments && key === 'data' && typeof item === 'string' &&
            (object.type === 'image' || (object.type === 'base64' && object.media_type === 'image/png'))) {
          copy[key] = attach(item, true);
        } else copy[key] = visit(item, depth + 1, allowAttachments);
      }
      return copy;
    };
    try {
      const data = visit(body) as Fields;
      if (type === 'model_outbound' && (Array.isArray(body.input) || typeof body.input === 'string')) {
        data.reasoning = reasoningSettings(body.reasoning);
      }
      const texts = Object.keys(traceTexts);
      const images = Object.keys(traceImages);
      for (const key of Object.keys(header)) delete data[key];
      this.index.observe(type, data);
      if (type === 'run_end') data.traceIndex = this.index.summary();
      const row = JSON.stringify({ ...header, ...data,
        traceTexts: texts.length ? traceTexts : undefined, traceImages: images.length ? traceImages : undefined });
      for (const id of [...texts, ...images]) this.stored.add(id);
      return row + '\n';
    } catch {
      // A serialization failure must never leak raw values, disrupt later work, or mark unwritten
      // attachments as available.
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
      // Models assign tool IDs. Keep overlapping calls with the same ID separate unless there is enough
      // evidence to pair them.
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
