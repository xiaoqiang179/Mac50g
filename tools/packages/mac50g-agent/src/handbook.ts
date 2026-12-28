import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentAbortError, isAbortError, throwIfAborted } from './abort.js';
import { assembleHandbook, embeddingModel, emptyHandbook, handbookLimits,
  type HandbookContext, type OriginalResult } from './handbook-content.js';

// Match the release layout. Only the app supplies query code. Never load it
// from web fields or manual data directories.
const knowledge = new URL('../../../../ai-assistant/knowledge-base/', import.meta.url);
const local = fileURLToPath(new URL('local/', knowledge));

export function handbookPaths(env = process.env, home = homedir()) {
  const support = join(home, 'Library/Application Support/com.sunyongqiang.Mac50g/ai-assistant');
  const database = 'handbooks-original/HP50g-original.sqlite';
  const user = join(support, database);
  const dbPath = resolve(env.MAC50G_ORIGINAL_DB?.trim() || (existsSync(user) ? user : join(local, database)));
  const python = join(support, '.query-venv/bin/python');
  return {
    dbPath,
    mediaDir: resolve(env.MAC50G_ORIGINAL_MEDIA?.trim() || join(dirname(dbPath), 'media')),
    model: embeddingModel,
    modelDir: resolve(env.MAC50G_EMBED_MODEL?.trim() || join(home, 'Models/Qwen3-VL-Embedding-2B-8bit')),
    python: env.MAC50G_EMBED_PYTHON?.trim() || (existsSync(python) ? python : join(local, '.query-venv/bin/python')),
    script: fileURLToPath(new URL('query-embedding.py', knowledge)),
  };
}

interface Exploration {
  checkCurrent(): void;
  editions: ReadonlyMap<string, string>;
  reference?: { block: string; bookId: string; startPage: number; endPage: number;
    adjacent?: 'previous' | 'next'; page?: number };
}

type Query = ReturnType<typeof handbookPaths> & {
  query?: string; signal?: AbortSignal; top: number; mode: 'auto' | 'text'; exploration?: Exploration;
};

interface Reader {
  queryOriginal(options: Query): Promise<OriginalResult>;
  readOriginalImage(mediaDir: string, imageId: string, maxBytes: number): Uint8Array;
}

async function readHandbook(options: Query, budget = handbookLimits) {
  const { dbPath, mediaDir, signal, exploration } = options;
  const check = exploration?.checkCurrent ?? (() => throwIfAborted(signal));
  check();
  if (!existsSync(dbPath)) return { context: emptyHandbook(['db_missing']), hits: [] };
  try {
    // Load lazily so the assistant can start on older runtimes without node:sqlite.
    const reader: Reader = await import(new URL('original-query.mjs', knowledge).href);
    check();
    const report = await reader.queryOriginal(options);
    check();
    const context = assembleHandbook(report, (id, remaining) =>
      reader.readOriginalImage(mediaDir, id, remaining), signal, budget, exploration?.reference?.page);
    return { context, hits: report.results };
  } catch (error) {
    check();
    if (isAbortError(error)) throw error;
    const code = (error as NodeJS.ErrnoException)?.code;
    // Record actionable categories. Raw errors may expose home paths, SQL,
    // or Python details to the web UI or model.
    const issue = code === 'db_missing' || code === 'db_incompatible' || code === 'vector_unavailable'
      ? code : 'runtime_unavailable';
    return { context: emptyHandbook([issue]), hits: [] };
  }
}

export async function loadHandbook(query: string, signal?: AbortSignal): Promise<HandbookContext> {
  throwIfAborted(signal);
  const { context } = await readHandbook({ ...handbookPaths(), query, signal, mode: 'auto', top: 5 });
  throwIfAborted(signal);
  return context;
}

export type HandbookRequest = { query: string; mode?: 'text' } | { block: string; adjacent: 'previous' | 'next' }
  | { block: string; page: number };

export interface HandbookReference {
  id: string;
  bookId: string;
  pdf: string;
  edition: string;
  startPage: number;
  endPage: number;
  regionPages: number[];
}

/** One task shares a single source registry and allowance before and after selecting a calculator. */
export function createHandbookLookup({ mode = 'auto', signal, isCurrent }: {
  mode?: 'auto' | 'text'; signal?: AbortSignal; isCurrent?: () => boolean;
} = {}) {
  let paths: ReturnType<typeof handbookPaths> | undefined;
  const editions = new Map<string, string>();
  const known = new Map<string, HandbookReference>();
  let budget = { ...handbookLimits };
  let generation = 0;

  return async (request: HandbookRequest): Promise<HandbookContext & { references: HandbookReference[] }> => {
    const current = ++generation;
    function checkCurrent() {
      throwIfAborted(signal);
      if (current !== generation || isCurrent?.() === false) throw new AgentAbortError('Stale manual lookup.');
    }
    checkCurrent();
    const exploration: Exploration = { checkCurrent, editions };
    let query: string | undefined;
    if ('query' in request) {
      if (Object.keys(request).some(k => k !== 'query' && k !== 'mode') ||
          request.mode !== undefined && request.mode !== 'text' || typeof request.query !== 'string' || !request.query.trim())
        throw new TypeError('Supply a nonempty manual query.');
      query = request.query;
    } else {
      const source = known.get(request.block);
      if (!source || Object.keys(request).length !== 2) throw new TypeError('Unknown manual reference.');
      const { bookId, id: block, startPage, endPage } = source;
      if ('page' in request && Number.isSafeInteger(request.page) && request.page >= startPage && request.page <= endPage) {
        exploration.reference = { block, bookId, startPage, endPage, page: request.page };
      } else if ('adjacent' in request && (request.adjacent === 'next' || request.adjacent === 'previous')) {
        exploration.reference = { block, bookId, startPage, endPage, adjacent: request.adjacent };
      } else throw new TypeError('Choose a cited physical page or an adjacent passage.');
    }

    // Focus follow-ups on fewer complete passages so another
    // command, failed experiment or page request can still fit within this task's allowance.
    const top = known.size ? 2 : 5;
    const search = 'query' in request ? request.mode ?? mode : mode;
    const { context, hits } = await readHandbook({ ...(paths ??= handbookPaths()), query, signal, top, mode: search, exploration }, budget);
    // A late reply must neither authorize a reference nor consume the new task's allowance.
    checkCurrent();
    const { summary } = context;
    const references: HandbookReference[] = [];
    for (const block of summary.blocks) {
      const hit = hits.find(hit => hit.id === block.id);
      if (!hit?.edition) return { ...emptyHandbook(['db_incompatible']), references: [] };
      const regionPages = hit.images.filter(image => image.kind === 'region').map(image => image.page);
      references.push({ ...block, bookId: hit.bookId, edition: hit.edition, regionPages: [...new Set(regionPages)] });
    }
    for (const ref of references) {
      editions.set(ref.bookId, ref.edition);
      known.set(ref.id, { ...ref });
    }
    budget = {
      textBytes: budget.textBytes - summary.textBytes,
      imageBytes: budget.imageBytes - summary.imageBytes,
      figures: budget.figures - summary.figures.filter(figure => !figure.issue).length,
    };
    return { ...context, references };
  };
}
