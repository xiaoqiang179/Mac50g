#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { decode, rankHits, textHits, vectorHits } from './handbook-search.ts';
import { imageHits } from './image-search.ts';

const local = join(import.meta.dirname, 'local');
export const defaultDb = join(local, 'handbooks-fresh/HP50g-fresh.sqlite');
const usage = [
  '用法  node tools/ai-assistant/knowledge-base/query.mjs "查询内容" [选项]',
  '  --query 文本                     也可直接传入查询词、命令或知识块编号',
  '  --mode hybrid|text|vector        默认融合关键词和本机向量，可单独查看任一路',
  '  -k, --top 数量                   默认前 5 条',
  '  --full                           展开双语正文、图注、图片路径和阅读页链接',
  '  --json                           输出含完整正文和各路排名的 JSON',
  '  --db 文件                        指定双语手册 SQLite 文件',
  '  -h, --help                       显示帮助',
].join('\n');

// 只在本机进程里短暂复用相同查询的向量，切换展示数量或检索方式无需重载模型。
const recent = new Map();
async function encode(query, db, signal) {
  const model = db.prepare("SELECT value FROM metadata WHERE key='embedding_model'").get()?.value;
  if (model !== 'Qwen3-VL-Embedding-2B-8bit (MLX)') throw new Error('索引向量模型不兼容');
  if (recent.has(query)) return recent.get(query);
  const python = join(local, '.query-venv/bin/python');
  const executable = process.env.MAC50G_EMBED_PYTHON || (existsSync(python) ? python : 'python3');
  const bytes = await new Promise((accept, reject) => {
    const child = execFile(executable, [join(import.meta.dirname, 'query-embedding.py')],
      { encoding: 'buffer', timeout: 30000, killSignal: 'SIGKILL', signal }, (error, stdout, stderr) => {
        if (error) reject(new Error(stderr.toString().trim().split('\n').at(-1) || error.message));
        else accept(stdout);
      });
    child.stdin.on('error', reject);
    child.stdin.end(query);
  });
  const vector = decode(bytes);
  if (recent.size >= 16) recent.delete(recent.keys().next().value);
  recent.set(query, vector);
  return vector;
}

export async function search(db, query, mode, top, signal) {
  const columns = db.prepare('PRAGMA table_info(blocks)').all().map(row => row.name);
  if (!columns.includes('body_en') || !columns.includes('body_zh'))
    throw new Error('需要 handbooks-fresh 双语手册库');

  const text = mode === 'vector' ? [] : textHits(db, query);
  let vectors = [], imageResults = [], fallback = null;
  if (mode !== 'text') {
    try {
      const vector = await encode(query, db, signal);
      vectors = vectorHits(db, vector);
      imageResults = imageHits(db, vector, top);
    } catch (error) {
      // 用户取消和向量专查都不能悄悄改查关键词。
      signal?.throwIfAborted();
      if (mode === 'vector') throw error;
      vectors = [];
      fallback = signal ? '本地向量检索不可用，已使用关键词。请检查 MLX 环境和模型。' : error.message;
    }
  }

  // 原文库保留独立的检索描述。旧版 source_excerpt 只有部分命令有值，不能当作完整原文。
  const original = columns.includes('original_text') ? 'b.original_text AS original, ' : '';
  const block = db.prepare(
    'SELECT ' + original +
    'b.kind, b.command_name AS command, b.title_zh AS titleZh, b.title_en AS titleEn, ' +
    'b.body_zh AS bodyZh, b.body_en AS bodyEn, b.chapter, b.book AS bookId, d.name AS book, d.pdf, ' +
    'b.start_page AS startPage, b.end_page AS endPage ' +
    'FROM blocks b JOIN documents d ON d.book=b.book WHERE b.id=?'
  );
  // 同页可能有多个命令，仅沿用建库时已归属当前块的图注，补回页码与语种。
  const notes = db.prepare(
    'SELECT p.page, p.visual_note AS zh, p.visual_note_en AS en FROM pages p JOIN search s ON s.id=? ' +
    "WHERE p.book=? AND p.page BETWEEN ? AND ? AND p.visual_note<>'' AND instr(s.visual_note,p.visual_note)>0 " +
    'ORDER BY p.page'
  );
  // 跨页按块内顺序排列。页内图号每页从头计数，不能用返回值的 ordinal 排序。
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
  console.log('查询  %s  ·  %s  ·  显示 %d 条', report.query, report.mode, report.results.length);
  const fields = { id: '编号', command: '命令', title: '标题', body: '正文', figure: '图注', fts: '分词' };
  for (const hit of report.results) {
    const { rank, id, text, vector, startPage, endPage } = hit;
    const pages = startPage === endPage ? startPage : startPage + '–' + endPage;
    const reason = [];
    if (text) reason.push('关键词 #' + text.rank + ' ' + fields[text.field]);
    if (vector) reason.push('向量 #' + vector.rank + ' ' + vector.language + ' ' + vector.score.toFixed(4));
    console.log('\n%d. %s  %s / %s', rank, id, hit.titleEn, hit.titleZh);
    console.log('   %s · %s PDF %s · %s', hit.kind, hit.book, pages, reason.join(' · '));
    if (full) {
      console.log('   %s\n   %s', hit.bodyEn, hit.bodyZh);
      if (hit.original) console.log('   手册原文\n%s', hit.original);
      for (const note of hit.figureNotes) console.log('   PDF %d 图注  %s\n   %s', note.page, note.en, note.zh);
      for (const image of hit.images) console.log('   PDF %d  %s', image.page, image.path);
      console.log('   ' + hit.reader);
    } else {
      const body = /\p{Script=Han}/u.test(report.query) ? hit.bodyZh : hit.bodyEn;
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
  if (!['hybrid', 'text', 'vector'].includes(values.mode)) throw new Error('--mode 仅支持 hybrid、text 或 vector');
  const top = Number(values.top);
  if (!Number.isSafeInteger(top) || top < 1) throw new Error('--top 需要正整数');
  const file = resolve(values.db);
  if (!existsSync(file)) throw new Error('找不到本地双语手册库 ' + file);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const report = await search(db, query, values.mode, top);
    report.db = file;
    for (const hit of report.results) {
      hit.reader = pathToFileURL(join(dirname(file), 'index.html')).href + '#' + hit.id;
      for (const image of hit.images) image.path = join(dirname(file), 'media', image.imageId + '.png');
    }
    if (report.fallback) console.error('向量不可用，已退回关键词检索。' + report.fallback);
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
