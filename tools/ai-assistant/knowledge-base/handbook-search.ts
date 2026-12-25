import type { DatabaseSync } from 'node:sqlite';
import { endianness } from 'node:os';

type Match = 'id' | 'command' | 'title' | 'body' | 'figure' | 'fts';
type TextHit = { id: string; field: Match; priority: number; bm25: number | null; titleTerms: string[] };
type VectorHit = {
  id: string; language: 'zh' | 'en'; score: number; bodyScore: number; titleScore: number | null;
};

// 两本手册和附录中的减号、增量符及 π 使用了不同字形。只归一检索键，展示保留原名。
const fold = (s: string) => s.normalize('NFKC').replace(/[–−]/g, '-').replace(/∆/g, 'Δ')
  .replace(/[пП]/g, 'π').replace(/«\s*»/g, '«»').toUpperCase();
const commandKey = (s: string) => fold(s).replace(/->/g, '→').replace(/×/g, '*').replace(/÷/g, '/');
const menuWord = /菜单|按键|键位|路径|\b(?:keys?|menus?|path)\b/i;
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });

function terms(query: string): string[] {
  const words = new Set<string>();
  let lastHan = '';
  for (const { segment, isWordLike } of segmenter.segment(query)) {
    // 分词边界可能切开一个词，孤立单字与上一字组成双字再查子串索引。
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
  // 保留命令两端的箭头和运算符。混合查询只把独立命令片段提升到精确层，
  // 避免把英语问句中的普通单词也当成命令。菜单提示词单独查询时仍可作命令。
  const menu = menuWord.test(query);
  const normalized = query.normalize('NFKC');
  const parts = normalized.split(/[\s\p{Script=Han}、,.:]+/u).filter(s => s && !menuWord.test(s));
  const names = new Set([query]);
  for (const part of parts) {
    // 句尾标点和菜单路径中的独立箭头不应遮住正文；命令本身也可能带问号。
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
    // 用户输入只作字面量，FTS 运算符和引号不能改变查询语法。
    const match = tokens.map(w => '"' + w.replaceAll('"', '""') + '"').join(' OR ');
    const sql = 'SELECT id, bm25(search,0,8,1,0.5,1) AS score FROM search WHERE search MATCH ?';
    for (const row of db.prepare(sql).iterate(match)) scores.set(String(row.id), Number(row.score));
  }
  const word = /^[A-Z0-9]+$/.test(q) ? new RegExp('\\b' + q + '\\b') : null;
  const contains = (s: string) => word ? word.test(s) : s.includes(q);
  const keys = tokens.map(fold);
  // 限定词也参与排序。只输入命令或菜单路径时才把命令匹配置顶。
  const direct = menu || keys.every(k => [...commands].some(c => c !== whole && c.includes(k)));
  const hits: TextHit[] = [];
  // FTS 的合成标题以斜杠拼接两种语言。按原列匹配以免除号命中整库，
  // 同时补足中文子串索引仅保留八字以内片段的限制。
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
    // 多个概念并列时，短标题完整出现在问句里比正文偶然提及更有区分度。
    if (field === 'fts' && titleTerms.length) {
      priority = Math.max(...topics.map(t => {
        if (t.length >= 3 && q.includes(t)) return 1.5;
        // 中文补出的双字可能相互重叠。同一段标题只计一次，保留多词同时命中的优势。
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
  // 符号会被 FTS 拆掉，单独的菜单提示词还会召回整张附录。
  // 只有命令和菜单提示时保留字面匹配，带其他主题的长查询仍参与全文检索。
  const menuOnly = menu && parts.length === 1 && keys.every(k => menuWord.test(k) || fold(parts[0]).includes(k));
  const literal = hits.some(h => h.field === 'command') &&
    (menuOnly || (/[^\p{L}\p{N}]/u.test(query) && names.size === 1));
  const ordered = hits.filter(h => !literal || h.field !== 'fts').sort((a, b) =>
    b.priority - a.priority || b.titleTerms.length - a.titleTerms.length ||
    (a.bm25 ?? 0) - (b.bm25 ?? 0) || a.id.localeCompare(b.id));
  // 长查询可能包含多个目标。精确匹配保持原序，部分匹配中先展示覆盖新词的标题。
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
    throw new Error('需要 2048 维小端 Float32 向量');
  const data = bytes.byteOffset % 4 ? Uint8Array.from(bytes) : bytes;
  return new Float32Array(data.buffer, data.byteOffset, 2048);
}

export function cosine(query: Float32Array, value: unknown): number {
  const v = decode(value);
  let score = 0;
  for (let i = 0; i < v.length; i++) score += v[i] * query[i];
  if (!Number.isFinite(score)) throw new Error('检索向量中存在无效数值');
  return score;
}

export function vectorHits(db: DatabaseSync, query: Float32Array): VectorHit[] {
  const hits = new Map<string, VectorHit>();
  const rows = db.prepare(
    'SELECT b.id,b.lang,b.embedding,t.embedding AS topic FROM block_languages b ' +
    'LEFT JOIN topics t ON t.block_id=b.id AND t.lang=b.lang'
  );
  // 复现双语库 metadata.topic_retrieval 的口径。只能在同一语种内加权，再按块取较高分。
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
  // 两路得分量纲不同，按倒数名次融合。精确编号与命令保留在最前，同名块按 ID 区分。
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
