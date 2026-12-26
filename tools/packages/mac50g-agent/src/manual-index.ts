import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { throwIfAborted } from './abort.js';

export interface ManualPassage {
  source: string;
  page: number | null;
  printed_page: string | null;
  start_line: number | null;
  kind: string;
  text: string;
}

interface CommandEntry extends ManualPassage {
  name: string;
  end_printed_page: string | null;
}

export interface ManualIndex {
  digest?: string;
  commands: Map<string, CommandEntry[]>;
  chunks: { passage: ManualPassage; normalized: string; embedding?: Uint8Array }[];
}

export function normalizeCommand(value: string) {
  return value.normalize('NFKC').replace(/[−–]/g, '-').toLowerCase();
}

export function normalizeText(value: string) {
  return normalizeCommand(value.replaceAll('²', '^2').replaceAll('³', '^3')).trim();
}

// Run only the fixed queries below. Older Node versions lack built-in SQLite.
// Query a read-only copy in memory to avoid bundle lock files and per-architecture native extensions.
async function openManual(path: string) {
  const sqlite = process.getBuiltinModule?.('node:sqlite');
  // Node 22.12 can load the experimental module but lacks the row iterator, iterate.
  if (typeof sqlite?.StatementSync?.prototype.iterate === 'function') {
    const db = new sqlite.DatabaseSync(path, { readOnly: true });
    return {
      rows: (sql: string) => db.prepare(sql).iterate(),
      close: () => db.close(),
    };
  }
  const { default: init } = await import('sql.js');
  const SQL = await init();
  const db = new SQL.Database(await readFile(path));
  return {
    *rows(sql: string) {
      const statement = db.prepare(sql);
      try {
        while (statement.step()) yield statement.getAsObject();
      } finally {
        statement.free();
      }
    },
    close: () => db.close(),
  };
}

// Match the offline text_chunks code-point limits and sentence splits so
// pages without vectors remain searchable.
function* pageChunks(text: string) {
  const limit = 2400;
  let pending = '';
  for (const paragraph of text.trim().split(/\n\s*\n/)) {
    let chars = Array.from(paragraph.trim());
    while (chars.length > limit) {
      let cut = chars.lastIndexOf('\n', limit);
      if (cut < limit / 2) cut = chars.lastIndexOf(' ', limit);
      if (cut < limit / 2) cut = limit;
      if (pending) yield pending;
      pending = '';
      yield chars.slice(0, cut).join('').trimEnd();
      chars = Array.from(chars.slice(cut).join('').trimStart());
    }
    if (!chars.length) continue;
    if (pending && Array.from(pending).length + chars.length + 2 > limit) {
      yield pending;
      pending = '';
    }
    pending += (pending ? '\n\n' : '') + chars.join('');
  }
  if (pending) yield pending;
}

const commandsSQL = `
  SELECT d.filename AS source, e.page_number AS page, p.printed_page,
         last.printed_page AS end_printed_page, NULL AS start_line, e.kind, e.name, e.content AS text
    FROM pdf_command_entries e JOIN pdf_documents d ON e.document_id = d.id
    JOIN pdf_pages p ON p.document_id = e.document_id AND p.page_number = e.page_number
    JOIN pdf_pages last ON last.document_id = e.document_id AND last.page_number = e.end_page
   ORDER BY e.ordinal`;
const summarySQL = `
  SELECT source_path AS source, NULL AS page, NULL AS printed_page, start_line,
         'summary' AS kind, text, embedding FROM chunks JOIN documents ON document_id = documents.id`;
const pdfSQL = `
  SELECT filename AS source, page_number AS page, printed_page, NULL AS start_line, kind,
         content AS text, embedding FROM pdf_chunks
    JOIN pdf_pages USING (document_id, page_number) JOIN pdf_documents ON document_id = pdf_documents.id`;
const unindexedSQL = `
  SELECT filename AS source, page_number AS page, printed_page, NULL AS start_line, 'text' AS kind,
         pdf_text AS text FROM pdf_pages JOIN pdf_documents ON document_id = id WHERE text_indexed = 0`;

async function loadIndex(path: string, signal?: AbortSignal): Promise<ManualIndex> {
  const db = await openManual(path);
  const rows = <T>(sql: string) => db.rows(sql) as Iterable<T>;
  try {
    const tables = new Set([...rows<{ name: string }>("SELECT name FROM sqlite_schema WHERE type='table'")].map(t => t.name));
    const pdf = tables.has('pdf_chunks');
    const [meta] = rows<{ digest: string }>(pdf
      ? "SELECT value AS digest FROM pdf_settings WHERE key='embedding_digest'"
      : 'SELECT model_digest AS digest FROM index_metadata');
    const index: ManualIndex = { digest: meta?.digest, chunks: [], commands: new Map() };
    if (pdf && tables.has('pdf_command_entries')) {
      for (const entry of rows<CommandEntry>(commandsSQL)) {
        const name = normalizeCommand(entry.name);
        const entries = index.commands.get(name) ?? [];
        entries.push(entry);
        index.commands.set(name, entries);
      }
    }
    for (const { embedding, ...passage } of rows<ManualPassage & { embedding: Uint8Array }>(pdf ? pdfSQL : summarySQL)) {
      index.chunks.push({ passage, normalized: normalizeText(passage.text), embedding });
      if (index.chunks.length % 256 === 0) {
        await setImmediate();
        throwIfAborted(signal);
      }
    }
    if (pdf) {
      for (const page of rows<ManualPassage>(unindexedSQL)) {
        for (const text of pageChunks(page.text)) {
          index.chunks.push({ passage: { ...page, text }, normalized: normalizeText(text) });
        }
      }
    }
    return index;
  } finally {
    db.close();
  }
}

// Cache only the two current read-only snapshots. Close files before embedding. Reload on rebuilds,
// replacements, or switches.
const cache = new Map<string, { version: string; index: ManualIndex }>();

export async function manualIndex(path: string, signal?: AbortSignal) {
  throwIfAborted(signal);
  const file = await stat(path, { bigint: true });
  const version = [file.dev, file.ino, file.size, file.mtimeNs, file.ctimeNs].join('/');
  const cached = cache.get(path);
  const wal = existsSync(path + '-wal');
  if (!wal && cached?.version === version) return cached.index;
  const index = await loadIndex(path, signal);
  throwIfAborted(signal);
  if (!wal) {
    cache.set(path, { version, index });
    if (cache.size > 2) cache.delete(cache.keys().next().value!);
  }
  return index;
}
