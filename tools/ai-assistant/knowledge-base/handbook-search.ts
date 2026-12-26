import type { DatabaseSync } from 'node:sqlite';
import { endianness } from 'node:os';

type Match = 'id' | 'command' | 'title' | 'body' | 'figure' | 'fts';
type TextHit = { id: string; field: Match; priority: number; bm25: number | null; titleTerms: string[] };
type VectorHit = {
  id: string; language: 'zh' | 'en'; score: number; bodyScore: number; titleScore: number | null;
};

// Normalize variant minus, delta and pi glyphs only in search keys. Keep the original spelling for display.
const fold = (s: string) => s.normalize('NFKC').replace(/[–−]/g, '-').replace(/∆/g, 'Δ')
  .replace(/[пП]/g, 'π').replace(/«\s*»/g, '«»').toUpperCase();
const commandKey = (s: string) => fold(s).replace(/->/g, '→').replace(/×/g, '*').replace(/÷/g, '/');
const menuWord = /菜单|按键|键位|路径|\b(?:keys?|menus?|path)\b/i;
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });

function terms(query: string): string[] {
  const words = new Set<string>();
  let lastHan = '';
  for (const { segment, isWordLike } of segmenter.segment(query)) {
    // Tokenization may split a word. Combine an isolated character with its predecessor for the substring index.
    const single = /^\p{Script=Han}$/u.test(segment);
    if (single && lastHan) words.add(lastHan + segment);
    lastHan = /\p{Script=Han}$/u.test(segment) ? segment.slice(-1) : '';
    if (!isWordLike || /^(the|of|to|in|a|an|how|do|i|and|or|for|with|一个|如何|怎么)$/i.test(segment)) continue;
    if (segment.length > 1 || segment === query) words.add(segment);
  }
  return [...words].slice(0, 64);
}

export function textHits(db: DatabaseSync, query: string): TextHit[] {
  query = query.trim();
  if (!query) return [];
  const q = fold(query);
  if (/^[A-Z]\d{3,}$/.test(q) && db.prepare('SELECT 1 FROM blocks WHERE id=?').get(q)) {
    return [{ id: q, field: 'id', priority: 10, bm25: null, titleTerms: [] }];
  }
  // Keep command arrows and operators. Promote only isolated commands to exact matches in a mixed query
  // so ordinary English words stay in context. A standalone menu hint can still name a command.
  const menu = menuWord.test(query);
  const normalized = query.normalize('NFKC');
  const parts = normalized.split(/[\s\p{Script=Han}、,.:]+/u).filter(s => s && !menuWord.test(s));
  const names = new Set([query]);
  for (const part of parts) {
    // Ignore trailing punctuation and standalone path arrows without dropping a question mark that belongs to a command.
    if (normalized.endsWith(part) && /^[!?]+$/.test(part)) continue;
    if (parts.length > 1 && !/[\p{L}\p{N}]/u.test(part)) continue;
    if (parts.length > 1 && /^[a-z]+$/i.test(part) && !/^[A-Z]{2,}$/.test(part)) continue;
    names.add(part);
    if (normalized.endsWith(part)) names.add(part.replace(/[?!]+$/, ''));
  }
  const commands = new Set([...names].map(commandKey));
  const whole = commandKey(query);
  const tokens = terms(query);
  const scores = new Map<string, number>();
  if (tokens.length) {
    // Treat user input literally so quotes and FTS operators cannot change the query syntax.
    const match = tokens.map(w => '"' + w.replaceAll('"', '""') + '"').join(' OR ');
    const sql = 'SELECT id, bm25(search,0,8,1,0.5,1) AS score FROM search WHERE search MATCH ?';
    for (const row of db.prepare(sql).iterate(match)) scores.set(String(row.id), Number(row.score));
  }
  const word = /^[A-Z0-9]+$/.test(q) ? new RegExp('\\b' + q + '\\b') : null;
  const contains = (s: string) => word ? word.test(s) : s.includes(q);
  const keys = tokens.map(fold);
  // Keep qualifiers in the ranking. Prioritize commands only for bare commands or menu paths.
  const direct = menu || keys.every(k => [...commands].some(c => c !== whole && c.includes(k)));
  const hits: TextHit[] = [];
  // Search the original title fields to avoid matching the slash between languages in every synthetic FTS title.
  // This also covers Chinese substrings longer than the eight-character index limit.
  const rows = db.prepare(
    'SELECT s.id,b.command_name,b.kind,b.title_zh,b.title_en,s.content,s.visual_note FROM search s JOIN blocks b ON b.id=s.id'
  );
  for (const row of rows.iterate()) {
    const id = String(row.id);
    const name = String(row.command_name ?? '');
    const titles = [fold(String(row.title_zh)), fold(String(row.title_en))];
    const title = titles.join('\n');
    const bm25 = scores.get(id) ?? null;
    let priority = 0;
    let field: Match = 'fts';
    const command = name && commandKey(name);
    const topics = titles.map(t => t.split(' · ').at(-1)!);
    if (name && (command === whole || (direct && commands.has(command)))) {
      const pathFirst = menu && command !== whole;
      priority = ((row.kind === '路径') === pathFirst ? 8 : 6) + Number(names.has(name));
      field = 'command';
    } else if (contains(title)) {
      priority = topics.includes(q) ? 5 : 4 + 1 / Math.min(...topics.map(t => t.length));
      field = 'title';
    } else if (contains(fold(String(row.content)))) {
      priority = 3;
      field = 'body';
    } else if (contains(fold(String(row.visual_note ?? '')))) {
      priority = 2;
      field = 'figure';
    } else if (bm25 === null) {
      continue;
    }
    const titleTerms = tokens.filter((_, i) => title.includes(keys[i]));
    // In a query with several concepts, a complete short title is stronger evidence than an incidental body match.
    if (field === 'fts' && titleTerms.length) {
      priority = Math.max(...topics.map(t => {
        if (t.length >= 3 && q.includes(t)) return 1.5;
        // Count overlapping Chinese bigrams once per title span while rewarding matches on distinct terms.
        let rest = t, count = 0, length = 0;
        for (const key of keys) {
          if (!rest.includes(key)) continue;
          rest = rest.replace(key, '\n');
          count++;
          length += key.length;
        }
        return count ? Math.min(1.4, length / t.length + 0.35 * (count - 1)) : 0;
      }));
    }
    hits.push({ id, field, priority, bm25, titleTerms });
  }
  // FTS drops symbols and a bare menu hint can match an entire appendix. Use literal matches for commands
  // with only menu hints. Longer queries with other topics still use full-text search.
  const menuOnly = menu && parts.length === 1 && keys.every(k => menuWord.test(k) || fold(parts[0]).includes(k));
  const literal = hits.some(h => h.field === 'command') &&
    (menuOnly || (/[^\p{L}\p{N}]/u.test(query) && names.size === 1));
  const ordered = hits.filter(h => !literal || h.field !== 'fts').sort((a, b) =>
    b.priority - a.priority || b.titleTerms.length - a.titleTerms.length ||
    (a.bm25 ?? 0) - (b.bm25 ?? 0) || a.id.localeCompare(b.id));
  // Keep exact hits in order. Among partial hits, favor titles that cover additional terms.
  if (tokens.length < 3) return ordered;
  const seen = new Set<string>();
  const first: TextHit[] = [], rest: TextHit[] = [];
  for (const hit of ordered) {
    const novel = hit.titleTerms.some(t => !seen.has(t));
    (hit.field !== 'fts' || novel ? first : rest).push(hit);
    hit.titleTerms.forEach(t => seen.add(t));
  }
  return first.concat(rest);
}

export function decode(bytes: unknown): Float32Array {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== 2048 * 4 || endianness() !== 'LE')
    throw new Error('Expected a 2048-dimensional little-endian Float32 vector');
  const data = bytes.byteOffset % 4 ? Uint8Array.from(bytes) : bytes;
  return new Float32Array(data.buffer, data.byteOffset, 2048);
}

export function cosine(query: Float32Array, value: unknown): number {
  const v = decode(value);
  let score = 0;
  for (let i = 0; i < v.length; i++) score += v[i] * query[i];
  if (!Number.isFinite(score)) throw new Error('Search vector contains a non-finite value');
  return score;
}

export function vectorHits(db: DatabaseSync, query: Float32Array): VectorHit[] {
  const hits = new Map<string, VectorHit>();
  const rows = db.prepare(
    'SELECT b.id,b.lang,b.embedding,t.embedding AS topic FROM block_languages b ' +
    'LEFT JOIN topics t ON t.block_id=b.id AND t.lang=b.lang'
  );
  // Match metadata.topic_retrieval by weighting within each language, then taking the higher score for each block.
  for (const row of rows.iterate()) {
    const id = String(row.id);
    const language = row.lang === 'zh' ? 'zh' : 'en';
    const bodyScore = cosine(query, row.embedding);
    const titleScore = row.topic === null ? null : cosine(query, row.topic);
    const score = titleScore === null ? bodyScore : Math.max(bodyScore, 0.4 * bodyScore + 0.6 * titleScore);
    if (score > (hits.get(id)?.score ?? -Infinity)) {
      hits.set(id, { id, language, score, bodyScore, titleScore });
    }
  }
  return [...hits.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

function ranked<T extends { id: string }>(hits: T[]) {
  return new Map(hits.map((hit, i) => [hit.id, { ...hit, rank: i + 1 }]));
}

export function rankHits(text: TextHit[], vectors: VectorHit[], top: number) {
  const lexical = ranked(text);
  const semantic = ranked(vectors);
  // Fuse unlike score scales by reciprocal rank. Keep exact IDs and commands first and distinguish namesakes by ID.
  const weight = (rank?: number) => rank ? 1 / (10 + rank) : 0;
  const candidates = [...new Set([...lexical.keys(), ...semantic.keys()])].map(id => {
    const text = lexical.get(id) ?? null;
    const vector = semantic.get(id) ?? null;
    const exact = text?.field === 'id' || text?.field === 'command' ? text.priority : 0;
    const score = weight(text?.rank) + weight(vector?.rank);
    return { id, exact, score, text, vector };
  });
  return candidates.sort((a, b) => b.exact - a.exact || b.score - a.score)
    .slice(0, top).map(({ id, text, vector }, i) => ({ id, rank: i + 1, text, vector }));
}
