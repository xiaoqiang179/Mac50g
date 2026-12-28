import { z } from 'zod';
import { abortable, isAbortError, throwIfAborted } from './abort.js';
import { emptyHandbook, handbookLimits, type HandbookContext } from './handbook-content.js';
import { traceHandbook } from './handbook-trace.js';
import { status } from './language.js';
import type { ContentPart, MCPToolInfo, ToolCall } from './providers/provider.js';
import { observeTool } from './run-steps.js';
import type { AssistantParams } from './assistant.js';

const manual = z.strictObject({
  query: z.string().trim().min(1).max(300).optional(),
  mode: z.literal('text').optional().describe('Optional keyword search for a command name or exact term. Only with query.'),
  block: z.string().min(1).max(128).optional(),
  adjacent: z.enum(['previous', 'next']).optional(),
  page: z.int().min(1).max(9999).optional(),
}).transform((p, ctx) => {
  if (p.query && !p.block && !p.adjacent && !p.page) return { query: p.query, ...(p.mode && { mode: p.mode }) };
  if (!p.query && !p.mode && p.block && p.adjacent && !p.page) return { block: p.block, adjacent: p.adjacent };
  if (!p.query && !p.mode && p.block && !p.adjacent && p.page) return { block: p.block, page: p.page };
  ctx.addIssue({ code: 'custom', message: 'Choose one lookup' });
  return z.NEVER;
});

const queryOnly = z.strictObject({ query: z.string().trim().min(1).max(300) });
const description = 'Consult the HP 50g manuals when useful. Supply one concise query and wait for the result before any other call. ' +
  'This reads reference material only and does not select or control a calculator.';
const navigation = ' Add mode "text" for keywords. Alternatively, use a returned block ID with adjacent ' +
  'for a neighbor or with page for a physical page image.';

export class StaleLookup extends Error {
  constructor() { super('Stale manual lookup.'); }
}

export interface ManualResult {
  context?: HandbookContext;
  error?: { code: string };
  query?: string;
  content: string | ContentPart[];
  stalled?: boolean;
}

// One allowance and reference registry follow the task across device selection and restores.
export class ManualTool {
  private repeats = new Map<string, number>();
  private failures = 0;
  private sources = new Map<string, HandbookContext['summary']['blocks'][number]>();

  private remaining = { ...handbookLimits };
  private exhausted = false;
  private readonly tool: MCPToolInfo;

  constructor(private readonly params: AssistantParams) {
    const rich = !!params.sandboxLookup;
    const { $schema, ...inputSchema } = z.toJSONSchema(rich ? manual : queryOnly, { io: 'input' });
    this.tool = { name: 'search_manual', inputSchema, description: description + (rich ? navigation : '') };
  }

  citations() { return [...this.sources.values()]; }

  get available() {
    return !this.exhausted && (this.params.sandboxLookup || this.params.lookupHandbook) ? this.tool : undefined;
  }

  async run(call: ToolCall, iteration: number, current: () => boolean,
      record: (outcome: ManualResult) => void): Promise<ManualResult> {
    const { signal, sandboxLookup, lookupHandbook, log, language } = this.params;
    const step = { phase: 'agent' as const, iteration, toolCallId: call.id };
    const parsed = (sandboxLookup ? manual : queryOnly).safeParse(call.arguments);
    const reject = (code: string, hint: string) => ({
      error: { code }, content: JSON.stringify({ status: 'rejected', error: { code, inputSent: false }, inputSent: false, hint }),
      stalled: !!this.params.sequenceTrial && ++this.failures >= 3,
    });
    let result!: ManualResult;
    // Attach the scoped observation while the matching tool event is still open.
    const publish = (outcome: ManualResult) => {
      if (!current()) throw new StaleLookup();
      result = outcome;
      record(result);
      return result.context?.summary ?? { status: 'rejected', error: result.error };
    };
    await observeTool(this.params, step, { id: call.id, name: call.name, args: parsed.data ?? {} }, async () => {
      if (!parsed.success) {
        return publish(reject('invalidLookup', this.tool.description!));
      }
      const request = parsed.data;
      const query = 'query' in request ? request.query : JSON.stringify(request);
      this.params.onEvent?.(status('manual', language));
      throwIfAborted(signal);
      let context: HandbookContext;
      try {
        if (sandboxLookup) context = await abortable(sandboxLookup(request), signal);
        else if ('query' in request && lookupHandbook) context = await abortable(lookupHandbook(request.query, signal), signal);
        else throw new TypeError();
      } catch (error) {
        throwIfAborted(signal);
        if (isAbortError(error)) throw error;
        if (error instanceof TypeError) {
          return publish(reject('invalidReference', 'Use a block ID and page returned in this task, or search by query.'));
        }
        // Never send local database paths, query exceptions or transport details to the provider.
        context = emptyHandbook(['runtime_unavailable']);
      }
      throwIfAborted(signal);
      if (!current()) throw new StaleLookup();
      if (this.params.options?.vision === false) {
        context = { ...context, parts: context.parts.filter(part => part.type === 'text') };
      }
      // Injected text-only readers may not account for earlier queries.
      const { textBytes, imageBytes, figures } = context.summary;
      const count = figures.filter(f => !f.issue).length;
      const budget = this.remaining;
      if (textBytes > budget.textBytes || imageBytes > budget.imageBytes || count > budget.figures) {
        context = emptyHandbook(['text_budget']);
      } else {
        budget.textBytes -= textBytes;
        budget.imageBytes -= imageBytes;
        budget.figures -= count;
      }
      const { summary, parts } = context;
      const { issues } = summary;
      const references = 'references' in context ? context.references : summary.blocks;
      traceHandbook(log, context, query, step);
      for (const ref of summary.blocks) this.sources.set(ref.id, ref);
      const signature = JSON.stringify([request, references, issues]);
      const visits = (this.repeats.get(signature) ?? 0) + 1;
      this.repeats.set(signature, visits);
      this.failures = 0;
      this.exhausted = !budget.textBytes || (!summary.blocks.length && issues.includes('text_budget'));
      const notice = this.exhausted ? 'No remaining manual context. Use earlier sources or report the gap.' : undefined;
      const header = JSON.stringify({ references, issues, notice }) + '\n';
      return publish({ query, context, content: [{ type: 'text', text: header }, ...parts],
        stalled: !!this.params.sequenceTrial && visits >= 3 });
    });
    return result;
  }
}
