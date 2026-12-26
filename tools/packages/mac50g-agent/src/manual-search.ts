import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { throwIfAborted } from './abort.js';
import { compatibleDigest, DIMENSIONS, manualEmbedding } from './manual-embedding.js';
import { manualIndex, normalizeCommand, normalizeText, type ManualIndex, type ManualPassage } from './manual-index.js';

export interface ManualSearchResult {
  mode: 'hybrid' | 'keyword';
  results: ManualPassage[];
}

// Keep the original Chinese and English weights for ranking alone. They
// cannot determine intent or authorize actions.
const stopWords = new Set('a an and can do how i in is my on the to what 如何 怎么 怎样 請問 请问 可以 一下 说明 手册'.split(' '));
const synonyms = [
  [/记忆电池|記憶電池|备用电池|備用電池|备份电池|備份電池|后备电池|backup batter|memory batter/,
    ['backup battery', 'backup batteries', 'memory backup', '备用电池', '备份电池'], 6],
  [/电池|電池|batter/, ['battery', 'batteries', '电池', '電池'], 2],
  [/更换|更換|换电池|換電池|replace|install/, ['replace', 'install', '更换', '更換'], 2],
] as const;
const headings = [
  [/绘图|繪圖|画.{0,8}(?:图|曲线)|畫.{0,8}(?:圖|曲線)|(?<![\p{L}\p{N}_])(?:plot|graph)(?![\p{L}\p{N}_])/u,
    ['绘制函数', '绘图', 'plot-function', 'plot setup', 'plot window', '@draw']],
  [/求导|求導|导数|導數|微分|derivative|differentiat|dervx/, ['导数', 'derivative', 'deriv', 'dervx']],
  [/解.{0,8}方程|求根|方程组|方程組|solve|polynomial root/u,
    ['符号求解', '解方程', 'solve equation', 'solvevx', 'zeros', 'numerical solver']],
] as const;

function termsFor(query: string) {
  const terms = new Map<string, number>();
  for (const term of query.match(/[a-z][a-z0-9_]+|(?<![\p{L}\p{N}_])\d+[a-z][a-z0-9]*/gu) ?? []) {
    if (!stopWords.has(term)) terms.set(term, 1);
  }
  for (const [pattern, words, weight] of synonyms) {
    if (pattern.test(query)) for (const word of words) terms.set(word, weight);
  }
  for (const phrase of query.match(/[\u3400-\u9fff]{2,}/g) ?? []) {
    for (let i = 1; i < phrase.length; i++) {
      const term = phrase.slice(i - 1, i + 1);
      if (!stopWords.has(term) && !terms.has(term)) terms.set(term, 1);
    }
  }
  return terms;
}

const commonWords = new Set('and or not if then else for do while next to in as is at by get put from of the all'.split(' '));
const commandAliases = [
  [/随机(?:\s*\d+\s*[x×*乘]\s*\d+\s*(?:阶|的)?\s*|.{0,6})矩[阵陣]|random matrix/u, 'ranm'],
  [/矩[阵陣].{0,8}(?:的秩|求秩)|求秩|矩[阵陣]秩/u, 'rank'],
] as const;

// Distinguish menu paths, standalone commands, and operators. Prefer longer matches such as →LIST and STO+.
function commandPassages(commands: ManualIndex['commands'], original: string): ManualPassage[] {
  const query = normalizeCommand(original.replace(/(?<![\p{L}\p{N}_])menu\s+path(?![\p{L}\p{N}_])/gu, ' ')).trim();
  const positions = new Map<string, number>();
  for (const name of commands.keys()) {
    if (!name || commonWords.has(name) && name !== query && !original.includes(name.toUpperCase())) continue;
    const adjacent = /[\p{L}\p{N}]/u.test(name) ? /[a-z0-9_]/ : /\S/;
    for (let i = query.indexOf(name); i >= 0; i = query.indexOf(name, i + 1)) {
      if (!adjacent.test(query[i - 1] ?? '') && !adjacent.test(query[i + name.length] ?? '')) {
        positions.set(name, i);
        break;
      }
    }
  }
  for (const [pattern, name] of commandAliases) {
    const match = pattern.exec(query);
    if (match && commands.has(name) && !positions.has(name)) positions.set(name, match.index);
  }
  const results: ManualPassage[] = [];
  let end = 0;
  for (const [name, start] of [...positions].sort(([a, i], [b, j]) => i - j || b.length - a.length)) {
    if (start < end) continue;
    end = query.startsWith(name, start) ? start + name.length : start;
    const entries = commands.get(name)!;
    const definitions = entries.filter(e => e.kind === 'command');
    const menus = entries.filter(e => e.kind === 'menu');
    for (const row of definitions.length ? definitions : menus) {
      const { source, page, kind, printed_page, end_printed_page } = row;
      let text = row.text;
      if (kind === 'command') for (const menu of menus) {
        text += '\n\nCommand Menu-Path Table (' + menu.printed_page + ', PDF ' + menu.page + '):\n' + menu.text;
      }
      results.push({ source, page, kind, start_line: null, text,
        printed_page: printed_page === end_printed_page ? printed_page : printed_page + '–' + end_printed_page });
      if (results.length === 4) return results;
    }
  }
  return results;
}

function similarity(vector?: Float32Array, bytes?: Uint8Array) {
  if (!vector || bytes?.byteLength !== DIMENSIONS * 4) return 0;
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let score = 0;
  for (let i = 0; i < DIMENSIONS; i++) score += vector[i] * data.getFloat32(i * 4, true);
  return Number.isFinite(score) ? score : 0;
}

async function rank(
  index: ManualIndex, original: string, query: string, operation: boolean, vector?: Float32Array, signal?: AbortSignal,
) {
  const results = commandPassages(index.commands, original);
  if (results.length === 4) return results;
  const terms = termsFor(query);
  const anchors = operation ? headings.flatMap(([pattern, words]) => pattern.test(query) ? [...words] : []) : [];
  const math = query.replace(/\s+/g, '').match(/[a-z]+(?:\([a-z0-9,+*/^-]{1,30}\)|\^\d+(?:[+-]\d+(?:=\d+)?)?)/g) ?? [];
  const ranked: { score: number; passage: ManualPassage }[] = [];
  for (const [i, { normalized: text, embedding, passage }] of index.chunks.entries()) {
    if (i % 256 === 0) {
      await setImmediate();
      throwIfAborted(signal);
    }
    let lexical = 0;
    for (const [term, weight] of terms) {
      const start = text.indexOf(term);
      if (start < 0) continue;
      // The old index weights the first 200 Unicode code points. JS string indexes count UTF-16 code units.
      const end = start + term.length;
      const nearStart = end <= 200 || (end <= 400 && Array.from(text.slice(0, end)).length <= 200);
      lexical += weight * (nearStart ? 1.25 : 1);
    }
    const count = anchors.filter(term => text.includes(term)).length;
    const cosine = similarity(vector, embedding);
    if (!lexical && !count && cosine < 0.45) continue;
    let score = lexical + 18 * cosine + 6 * count;
    if (count) {
      if (passage.kind === 'text' || passage.kind === 'summary') score += 3;
      if (/实操示例|基本步骤|press_keys|read_display|to plot|step by step|press the/.test(text)) score += 5;
      const title = text.split('\n', 1)[0];
      if (title.includes('实操示例')) score += 12;
      if (title.startsWith('#') && math.some(term => title.replace(/\s+/g, '').includes(term))) score += 18;
    }
    ranked.push({ score, passage });
  }
  const seen = new Set<string>();
  for (const { passage } of ranked.sort((a, b) => b.score - a.score)) {
    const key = JSON.stringify([passage.source, passage.page ?? passage.start_line, passage.kind]);
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ ...passage, text: Array.from(passage.text).slice(0, 2800).join('') });
    if (results.length === 4) break;
  }
  return results;
}

function knowledgeBaseDirectory(skillsDirectory?: string): string {
  const legacyDirectory = skillsDirectory ?? process.env.MAC50G_SKILLS_DIR?.trim();
  if (legacyDirectory) return resolve(legacyDirectory, '../knowledge-base');
  let current = process.cwd();
  while (true) {
    const directory = join(current, 'tools', 'ai-assistant', 'knowledge-base');
    if (existsSync(join(current, '.git')) && existsSync(directory)) return directory;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return fileURLToPath(new URL('../../../../ai-assistant/knowledge-base/', import.meta.url));
}

type ManualFiles = [string] | [string, string];

export async function searchManual(
  query: string, skillsDirectory?: string, operation = false, signal?: AbortSignal,
): Promise<ManualSearchResult> {
  throwIfAborted(signal);
  const directory = knowledgeBaseDirectory(skillsDirectory);
  const pdf = resolve(directory, 'local/manuals.sqlite');
  const summary = resolve(directory, 'hp50g.sqlite');
  const database = resolve(process.env.MAC50G_PDF_KNOWLEDGE_DB?.trim() || (existsSync(pdf) ? pdf : summary));
  const paths: ManualFiles = database !== summary && existsSync(summary) ? [summary, database] : [database];
  return searchManualFiles(query, paths, operation, signal);
}

export async function searchManualFiles(
  query: string, paths: ManualFiles, operation = false, signal?: AbortSignal,
): Promise<ManualSearchResult> {
  throwIfAborted(signal);
  if (paths.some(path => !existsSync(path))) throw new Error('HP 50g manual database not found');
  const indexes = await Promise.all(paths.map(path => manualIndex(path, signal)));
  const original = query.slice(0, 4000);
  const normalized = normalizeText(original);
  const digests = indexes.flatMap(index => index.digest ? [index.digest] : []);
  const embedding = await manualEmbedding(normalized, digests, signal);
  const results = [];
  for (const index of indexes) {
    const vector = embedding && index.digest && compatibleDigest(index.digest, embedding.digest) ? embedding.vector : undefined;
    const passages = await rank(index, original, normalized, operation, vector, signal);
    results.push(...passages.slice(0, indexes.length === 1 ? 4 : 3));
  }
  throwIfAborted(signal);
  return { mode: embedding ? 'hybrid' : 'keyword', results };
}
