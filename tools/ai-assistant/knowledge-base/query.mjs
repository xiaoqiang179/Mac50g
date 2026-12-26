#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { blockStatement, encodeQuery, embeddingModel } from './original-query.mjs';
import { rankHits, textHits, vectorHits } from './handbook-search.ts';
import { imageHits } from './image-search.ts';
import { labels } from './viewer/locale.js';

const local = join(import.meta.dirname, 'local');
export const defaultDb = join(local, 'handbooks-fresh/HP50g-fresh.sqlite');
const usage = [
  'Usage: node tools/ai-assistant/knowledge-base/query.mjs "query" [options]',
  '  --query TEXT                 Supply a query, command or block ID instead of a positional argument',
  '  --mode hybrid|text|vector    Combine keywords and local vectors (default) or inspect either alone',
  '  -k, --top N                  Number of results (default 5)',
  '  --full                       Include bilingual text, captions, image paths and reader links',
  '  --json                       Print complete passages and per-method rankings as JSON',
  '  --db FILE                    Select a bilingual manual SQLite database',
  '  -h, --help                   Show this help',
].join('\n');

// Briefly cache query vectors in this process to avoid reloading the model when the result count or mode changes.
const recent = new Map();
async function encode(query, db, signal) {
  const model = db.prepare("SELECT value FROM metadata WHERE key='embedding_model'").get()?.value;
  if (model !== embeddingModel) throw new Error('Incompatible embedding model for this index');
  if (recent.has(query)) return recent.get(query);
  const python = join(local, '.query-venv/bin/python');
  const executable = process.env.MAC50G_EMBED_PYTHON || (existsSync(python) ? python : 'python3');
  const vector = await encodeQuery(query, {
    python: executable, script: join(import.meta.dirname, 'query-embedding.py'),
    modelDir: process.env.MAC50G_EMBED_MODEL, signal,
  });
  if (recent.size >= 16) recent.delete(recent.keys().next().value);
  recent.set(query, vector);
  return vector;
}

export async function search(db, query, mode, top, signal) {
  const columns = db.prepare('PRAGMA table_info(blocks)').all().map(row => row.name);
  if (!columns.includes('body_en') || !columns.includes('body_zh'))
    throw new Error('Expected a handbooks-fresh bilingual manual database');

  const text = mode === 'vector' ? [] : textHits(db, query);
  let vectors = [], imageResults = [], fallback = null;
  if (mode !== 'text') {
    try {
      const vector = await encode(query, db, signal);
      vectors = vectorHits(db, vector);
      imageResults = imageHits(db, vector, top);
    } catch (error) {
      // Cancellation and vector-only requests must never fall back to keyword search.
      signal?.throwIfAborted();
      // The server localizes public error codes. Keep encoder diagnostics on the CLI.
      if (mode === 'vector') {
        if (!signal) throw error;
        throw Object.assign(new Error('Local vector search failed', { cause: error }), { code: 'vector_failed' });
      }
      vectors = [];
      fallback = signal ? 'vector_fallback' : error.message;
    }
  }

  // Original-text indexes keep descriptions separately. The legacy source_excerpt is partial and covers only some commands.
  const block = blockStatement(db, columns.includes('original_text'));
  // A page can contain several commands. Add page and language metadata only to captions assigned to this block at build time.
  const notes = db.prepare(
    'SELECT p.page, p.visual_note AS zh, p.visual_note_en AS en FROM pages p JOIN search s ON s.id=? ' +
    "WHERE p.book=? AND p.page BETWEEN ? AND ? AND p.visual_note<>'' AND instr(s.visual_note,p.visual_note)>0 " +
    'ORDER BY p.page'
  );
  // Keep block order across page breaks. Figure ordinals restart on each page.
  const figures = db.prepare(
    "SELECT page, page_ordinal AS ordinal, image_id AS imageId FROM block_images " +
    "WHERE block_id=? AND link_basis<>'行内符号' ORDER BY block_images.ordinal"
  );
  const results = rankHits(text, vectors, top).map(hit => {
    const row = block.get(hit.id);
    const figureNotes = notes.all(hit.id, row.bookId, row.startPage, row.endPage);
    return { ...hit, ...row, figureNotes, images: figures.all(hit.id) };
  });
  return { query, mode: fallback ? 'text' : mode, fallback, textMatches: text.length, results, imageResults };
}

function printHits(report, full) {
  console.log('Query  %s  ·  %s  ·  Results shown: %d', report.query, report.mode, report.results.length);
  const { books, kinds, fields } = labels.en;
  const chinese = /\p{Script=Han}/u.test(report.query);
  for (const hit of report.results) {
    const { rank, id, text, vector, startPage, endPage } = hit;
    const pages = startPage === endPage ? startPage : startPage + '–' + endPage;
    const reason = [];
    if (text) reason.push('keyword #' + text.rank + ' ' + fields[text.field]);
    if (vector) reason.push('vector #' + vector.rank + ' ' + vector.language + ' ' + vector.score.toFixed(4));
    const title = full ? hit.titleEn + ' / ' + hit.titleZh : chinese ? hit.titleZh : hit.titleEn;
    console.log('\n%d. %s  %s', rank, id, title);
    console.log('   %s · %s PDF %s · %s', kinds[hit.kind] ?? hit.kind, books[hit.bookId] ?? hit.book, pages, reason.join(' · '));
    if (full) {
      console.log('   %s\n   %s', hit.bodyEn, hit.bodyZh);
      if (hit.original) console.log('   Original text\n%s', hit.original);
      for (const note of hit.figureNotes) console.log('   PDF page %d caption  %s\n   %s', note.page, note.en, note.zh);
      for (const image of hit.images) console.log('   PDF %d  %s', image.page, image.path);
      console.log('   ' + hit.reader);
    } else {
      const body = chinese ? hit.bodyZh : hit.bodyEn;
      console.log('   ' + (body.length > 160 ? body.slice(0, 160) + '…' : body));
    }
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      query: { type: 'string' }, db: { type: 'string', default: defaultDb },
      mode: { type: 'string', default: 'hybrid' }, top: { type: 'string', short: 'k', default: '5' },
      json: { type: 'boolean' }, full: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return console.log(usage);
  const query = (values.query ?? positionals.join(' ')).trim();
  if (!query || (values.query !== undefined && positionals.length)) throw new Error(usage);
  if (!['hybrid', 'text', 'vector'].includes(values.mode)) throw new Error('--mode must be hybrid, text or vector');
  const top = Number(values.top);
  if (!Number.isSafeInteger(top) || top < 1) throw new Error('--top requires a positive integer');
  const file = resolve(values.db);
  if (!existsSync(file)) throw new Error('Local bilingual manual database not found: ' + file);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const report = await search(db, query, values.mode, top);
    report.db = file;
    for (const hit of report.results) {
      hit.reader = pathToFileURL(join(dirname(file), 'index.html')).href + '#' + hit.id;
      for (const image of hit.images) image.path = join(dirname(file), 'media', image.imageId + '.png');
    }
    if (report.fallback) console.error('Vector search unavailable. Using keyword search. ' + report.fallback);
    if (values.json) console.log(JSON.stringify(report, null, 2));
    else printHits(report, values.full);
  } finally {
    db.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
