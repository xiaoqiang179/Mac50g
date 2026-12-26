import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAbortError, throwIfAborted } from './abort.js';
import { assembleHandbook, embeddingModel, emptyHandbook, type HandbookContext, type OriginalResult } from './handbook-content.js';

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

interface Reader {
  queryOriginal(options: ReturnType<typeof handbookPaths> & {
    query: string; signal?: AbortSignal; top: number; mode: 'auto';
  }): Promise<OriginalResult>;
  readOriginalImage(mediaDir: string, imageId: string, maxBytes: number): Uint8Array;
}

export async function loadHandbook(query: string, signal?: AbortSignal): Promise<HandbookContext> {
  throwIfAborted(signal);
  const paths = handbookPaths();
  if (!existsSync(paths.dbPath)) return emptyHandbook(['db_missing']);
  try {
    // Load lazily so the assistant can start on older runtimes without node:sqlite.
    const reader: Reader = await import(new URL('original-query.mjs', knowledge).href);
    throwIfAborted(signal);
    const report = await reader.queryOriginal({ ...paths, query, signal, mode: 'auto', top: 5 });
    throwIfAborted(signal);
    return assembleHandbook(report, (id, remaining) =>
      reader.readOriginalImage(paths.mediaDir, id, remaining), signal);
  } catch (error) {
    throwIfAborted(signal);
    if (isAbortError(error)) throw error;
    const code = (error as NodeJS.ErrnoException)?.code;
    // Record actionable categories. Raw errors may expose home paths, SQL,
    // or Python details to the web UI or model.
    if (code === 'db_missing' || code === 'db_incompatible' || code === 'vector_unavailable') return emptyHandbook([code]);
    return emptyHandbook(['runtime_unavailable']);
  }
}
