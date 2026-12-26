// Use only host-supplied resources. Never infer a file from a query or use the viewer’s default database.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { decode, rankHits, textHits, vectorHits } from './handbook-search.ts';

export const embeddingModel = 'Qwen3-VL-Embedding-2B-8bit (MLX)';

function failure(code, message) {
  return Object.assign(new Error(message), { code });
}

// The CLI and assistant share an encoding protocol. Pass the query on stdin to keep it out of process arguments.
export async function encodeQuery(query, { python, script, modelDir, signal }) {
  signal?.throwIfAborted();
  // The local encoder needs no provider credentials, control socket or inherited Python import path.
  const { PATH, HOME, TMPDIR, LANG, LC_ALL } = process.env;
  const bytes = await new Promise((accept, reject) => {
    const child = execFile(python, [script], {
      env: { PATH, HOME, TMPDIR, LANG, LC_ALL, MAC50G_EMBED_MODEL: modelDir, PYTHONDONTWRITEBYTECODE: '1' },
      encoding: 'buffer', timeout: 30000, killSignal: 'SIGKILL', signal,
    }, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.toString().trim().split('\n').at(-1) || error.message));
      else accept(stdout);
    });
    child.stdin.on('error', reject);
    child.stdin.end(query);
  });
  signal?.throwIfAborted();
  return decode(bytes);
}

// Original-text search requires original_text. Legacy tools may request a descriptions-only database.
export function blockStatement(db, original) {
  return db.prepare(
    'SELECT ' + (original ? 'b.original_text AS original, ' : '') +
    'b.kind, b.command_name AS command, b.title_zh AS titleZh, b.title_en AS titleEn, ' +
    'b.body_zh AS bodyZh, b.body_en AS bodyEn, b.chapter, b.book AS bookId, d.name AS book, d.pdf, ' +
    'b.start_page AS startPage, b.end_page AS endPage ' +
    'FROM blocks b JOIN documents d ON d.book=b.book WHERE b.id=?'
  );
}

async function openOriginal(dbPath) {
  if (!dbPath || !statSync(dbPath, { throwIfNoEntry: false })?.isFile())
    throw failure('db_missing', 'Original manual database not found');
  // Older Node releases may load SQLite without row iteration. Never load the entire index as a fallback.
  const sqlite = await import('node:sqlite').catch(() => null);
  if (typeof sqlite?.StatementSync?.prototype.iterate !== 'function')
    throw failure('runtime_unavailable', 'Node.js must support read-only SQLite and row iteration');
  return new sqlite.DatabaseSync(dbPath, { readOnly: true });
}

const kinds = new Map([['嵌入插图', 'figure'], ['矢量插图', 'figure'], ['行内符号', 'inline'], ['原文版面', 'region']]);
const sha256Pattern = /^[0-9a-f]{64}$/;

function originalStatements(db, model, exploration) {
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF');
  const metadata = db.prepare('SELECT value FROM metadata WHERE key=?');
  const format = metadata.get('format')?.value;
  if (format !== 'original-v1' || model !== embeddingModel || metadata.get('embedding_model')?.value !== model)
    throw failure('db_incompatible', 'Original manual schema or embedding model version mismatch');
  // Verify both indexes before starting MLX. Read image metadata first and load bytes only within the budget.
  db.prepare('SELECT id,lang,embedding FROM block_languages LIMIT 0');
  db.prepare('SELECT block_id,lang,embedding FROM topics LIMIT 0');
  db.prepare('SELECT id,content,visual_note FROM search LIMIT 0');
  const block = blockStatement(db, true);
  // Navigation needs the PDF edition, even when two versions use the same block IDs.
  const document = exploration && db.prepare('SELECT sha256 FROM documents WHERE book=?');
  const links = db.prepare(
    'SELECT x.image_id AS imageId,x.page,x.ordinal,x.link_basis AS basis,i.mime,i.width,i.height,length(i.data) AS bytes ' +
    'FROM block_images x LEFT JOIN images i ON i.id=x.image_id WHERE x.block_id=? ORDER BY x.ordinal'
  );
  function hydrate(hit) {
    const row = block.get(hit.id);
    if (!row?.original?.trim() || !row.book || !row.pdf || !(row.startPage >= 1 && row.endPage >= row.startPage))
      throw failure('db_incompatible', 'Matched block has no original text or citation');
    if (document) {
      row.edition = document.get(row.bookId)?.sha256;
      if (!sha256Pattern.test(row.edition) || (exploration.editions.has(row.bookId) &&
          row.edition !== exploration.editions.get(row.bookId)))
        throw failure('db_incompatible', 'Missing or changed manual edition');
    }
    const images = links.all(hit.id).map(({ basis, mime, ...image }) => {
      const kind = kinds.get(basis);
      if (!kind || !sha256Pattern.test(image.imageId) || image.page < row.startPage || image.page > row.endPage)
        throw failure('db_incompatible', 'Invalid image link for an original manual block');
      // Preserve the source passage and the missing attachment ID without trusting an unindexed file.
      if (exploration && mime === null && image.bytes === null) return { ...image, kind, bytes: 0 };
      if (mime !== 'image/png' || !(image.bytes > 0))
        throw failure('db_incompatible', 'Invalid image metadata for an original manual block');
      return { ...image, kind };
    });
    return { ...hit, ...row, images };
  }
  return { format, hydrate };
}

function navigate(db, hydrate, { block, bookId, startPage, endPage, adjacent }) {
  const anchor = hydrate({ id: block });
  if (anchor.bookId !== bookId || anchor.startPage !== startPage || anchor.endPage !== endPage)
    throw failure('db_incompatible', 'Manual block changed documents or pages');
  if (!adjacent) return [anchor];
  // A physical page may interleave paragraphs, commands and menu entries with unrelated IDs.
  const direction = adjacent === 'next' ? 'lead' : 'lag';
  const neighbor = db.prepare(`
    SELECT neighbor FROM (
      SELECT b.id, ${direction}(b.id) OVER (ORDER BY b.start_page,r.y0,b.id) AS neighbor
      FROM blocks b JOIN original_regions r ON r.block_id=b.id AND r.page=b.start_page
      WHERE b.book=?
    ) WHERE id=?
  `).get(bookId, block);
  return neighbor?.neighbor ? [hydrate({ id: neighbor.neighbor })] : [];
}

async function semanticHits(db, query, options) {
  const { signal, python, script, modelDir } = options;
  // Offline regression can reuse individual encodings from the same model. Never accept client vectors in production.
  if (!options.vector && !(python && script && modelDir)) throw failure('vector_unavailable', 'Local embedding environment is not configured');
  const vector = options.vector ?? await encodeQuery(query, options);
  signal?.throwIfAborted();
  options.exploration?.checkCurrent();
  if (!(vector instanceof Float32Array) || vector.length !== 2048 ||
      !vector.every(Number.isFinite) || !vector.some(v => v !== 0))
    throw failure('vector_unavailable', 'Invalid query vector');
  const hits = vectorHits(db, vector);
  if (!hits.length) throw failure('vector_unavailable', 'No usable embeddings in the original manual index');
  return hits;
}

export async function queryOriginal(options) {
  const { dbPath, mediaDir, model, query, mode = 'auto', top = 5, signal, exploration } = options;
  const check = () => {
    signal?.throwIfAborted();
    exploration?.checkCurrent();
  };
  check();
  if (!mediaDir || (!exploration?.reference && !query?.trim()) || !Number.isSafeInteger(top) ||
      top < 1 || !['auto', 'vector', 'text'].includes(mode))
    throw new TypeError('Supply a media directory, a query, a valid search mode and a positive integer result count');
  let db;
  try {
    db = await openOriginal(dbPath);
    check();
    const { format, hydrate } = originalStatements(db, model, exploration);
    if (exploration?.reference) {
      const results = navigate(db, hydrate, exploration.reference);
      check();
      return { format, model, mode: 'reference', fallback: null, results };
    }
    let vectors = [], fallback = null;
    if (mode !== 'text') {
      try {
        vectors = await semanticHits(db, query, options);
      } catch {
        // Cancellation must not start a second search. Vector-only evaluations cannot substitute keyword results.
        check();
        if (mode === 'vector') throw failure('vector_unavailable', 'Local vector search is unavailable');
        fallback = 'vector_unavailable';
      }
    }
    check();
    const text = vectors.length ? [] : textHits(db, query);
    const results = rankHits(text, vectors, top).map(hydrate);
    check();
    return { format, model, mode: vectors.length ? 'vector' : 'text', fallback, results };
  } catch (error) {
    check();
    if (['runtime_unavailable', 'db_missing', 'db_incompatible', 'vector_unavailable'].includes(error.code)) throw error;
    throw failure('db_incompatible', 'Cannot read the original manual database or index');
  } finally {
    db?.close();
  }
}

const pngMagic = Buffer.from('89504e470d0a1a0a', 'hex');

export function readOriginalImage(mediaDir, imageId, maxBytes) {
  if (!mediaDir || typeof imageId !== 'string' || !sha256Pattern.test(imageId))
    throw failure('image_invalid', 'Invalid manual image ID');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw failure('image_budget', 'Insufficient image budget');
  let fd;
  try {
    // Accept only content-addressed files in the current media directory. Reject symlinks and verify size and data on one descriptor.
    fd = openSync(join(mediaDir, imageId + '.png'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size < pngMagic.length) throw failure('image_invalid', 'Unexpected manual image format');
    if (stat.size > maxBytes) throw failure('image_budget', 'Insufficient image budget');
    const bytes = Buffer.alloc(stat.size);
    if (readSync(fd, bytes) !== stat.size || !bytes.subarray(0, pngMagic.length).equals(pngMagic) ||
        createHash('sha256').update(bytes).digest('hex') !== imageId)
      throw failure('image_invalid', 'Manual image does not match the index');
    return bytes;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') throw failure('image_missing', 'Manual image is missing');
    if (error.code === 'image_budget' || error.code === 'image_invalid') throw error;
    throw failure('image_invalid', 'Manual image is unavailable');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
