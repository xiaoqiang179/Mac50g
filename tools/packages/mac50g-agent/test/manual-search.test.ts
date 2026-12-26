import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import init, { type Database } from 'sql.js';
import { searchManual } from '../src/manual-search.js';

const digest = 'a'.repeat(64);
const vector = new Uint8Array(4096);
new DataView(vector.buffer).setFloat32(0, 1, true);

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'mac50g-search-'));
  const knowledge = join(root, 'knowledge-base');
  const summary = join(knowledge, 'hp50g.sqlite');
  const pdf = join(knowledge, 'local', 'manuals.sqlite');
  const skills = join(root, 'skills');
  const saved = { OLLAMA_HOST: process.env.OLLAMA_HOST, MAC50G_PDF_KNOWLEDGE_DB: process.env.MAC50G_PDF_KNOWLEDGE_DB };
  t.after(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(root, { recursive: true, force: true });
  });
  delete process.env.MAC50G_PDF_KNOWLEDGE_DB;
  process.env.OLLAMA_HOST = 'offline.invalid';
  await mkdir(join(knowledge, 'local'), { recursive: true });
  const SQL = await init();
  async function save(path: string, populate: (db: Database) => void) {
    const db = new SQL.Database();
    try {
      populate(db);
      await writeFile(path, db.export());
    } finally {
      db.close();
    }
  }
  const query = (text: string, operation = false, signal?: AbortSignal) => searchManual(text, skills, operation, signal);
  return { knowledge, summary, pdf, save, query };
}

function summaryDB(db: Database) {
  db.exec(`
    CREATE TABLE index_metadata(model_digest);
    CREATE TABLE documents(id, source_path);
    CREATE TABLE chunks(document_id, start_line, text, embedding);
    INSERT INTO documents VALUES(1, 'summary.md');`);
  db.run('INSERT INTO index_metadata VALUES(?)', [digest]);
  db.run('INSERT INTO chunks VALUES(1, 15, ?, ?)', ['切换到 ALG 模式', vector]);
}

function pdfDB(db: Database) {
  db.exec(`
    CREATE TABLE pdf_settings(key, value);
    CREATE TABLE pdf_documents(id, filename);
    CREATE TABLE pdf_pages(document_id, page_number, printed_page, pdf_text, text_indexed);
    CREATE TABLE pdf_chunks(document_id, page_number, kind, content, embedding);
    INSERT INTO pdf_documents VALUES(1, 'guide.pdf');
    INSERT INTO pdf_pages VALUES(1, 1, '3-190', '', 1), (1, 2, '3-191', '', 1), (1, 3, 'I-20', '', 1);`);
  db.run("INSERT INTO pdf_settings VALUES('embedding_digest', ?)", [digest]);
  db.run("INSERT INTO pdf_chunks VALUES(1, 1, 'visual', ?, ?)", ['Choose ALG', vector]);
}

test('Merge chapter and page sources read-only without build scripts and keep external databases separate', async t => {
  const { summary, pdf, save, query, knowledge } = await fixture(t);
  await assert.rejects(query('ALG'), /HP 50g manual database not found/);
  await save(summary, summaryDB);
  await save(pdf, pdfDB);
  const before = await readFile(summary);
  assert.deepEqual(await query('ALG'), {
    mode: 'keyword',
    results: [
      { source: 'summary.md', page: null, printed_page: null, start_line: 15, kind: 'summary', text: '切换到 ALG 模式' },
      { source: 'guide.pdf', page: 1, printed_page: '3-190', start_line: null, kind: 'visual', text: 'Choose ALG' },
    ],
  });
  assert.deepEqual(await readFile(summary), before);
  assert.deepEqual((await readdir(knowledge)).sort(), ['hp50g.sqlite', 'local']);
  process.env.MAC50G_PDF_KNOWLEDGE_DB = summary;
  assert.equal((await query('ALG')).results.length, 1);
  const replacement = join(knowledge, 'new.sqlite');
  await save(replacement, db => {
    summaryDB(db);
    db.exec("UPDATE chunks SET text = 'ALG 替换后的版本'");
  });
  await rename(replacement, summary);
  assert.equal((await query('ALG')).results[0].text, 'ALG 替换后的版本');
  await assert.rejects(query('ALG', false, AbortSignal.abort()), { name: 'AbortError' });
});

test('Search an in-memory copy when built-in SQLite lacks row iteration', async t => {
  const { summary, save, query } = await fixture(t);
  await save(summary, summaryDB);
  const builtin = process.getBuiltinModule;
  if (builtin) {
    t.mock.method(process, 'getBuiltinModule', (name: string) =>
      name === 'node:sqlite' ? { StatementSync: class {} } : builtin(name));
  }
  assert.equal((await query('ALG')).results[0].source, 'summary.md');
});

test('CLI search shares the default assistant query and honors explicit databases without creating missing files', async t => {
  const { summary, pdf, save, query, knowledge } = await fixture(t);
  await save(summary, summaryDB);
  await save(pdf, pdfDB);
  const script = fileURLToPath(new URL('../../../../ai-assistant/knowledge-base/search.mjs', import.meta.url));
  const run = (...args: string[]) => spawnSync(process.execPath, [script, '--search=ALG', '--operation', ...args], {
    encoding: 'utf8', env: { ...process.env, PATH: '', MAC50G_SKILLS_DIR: join(knowledge, '../skills') },
  });
  const combined = run();
  assert.equal(combined.status, 0, combined.stderr);
  assert.deepEqual(JSON.parse(combined.stdout), await query('ALG', true));
  const single = run('--db', pdf);
  assert.equal(single.status, 0, single.stderr);
  assert.deepEqual(JSON.parse(single.stdout).results.map((r: { source: string }) => r.source), ['guide.pdf']);
  const missing = run('--db', join(knowledge, 'missing.sqlite'));
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /HP 50g manual database not found/);
  assert.deepEqual((await readdir(knowledge)).sort(), ['hp50g.sqlite', 'local']);
});

test('Embed once per query, rank compatible libraries by similarity, and use keywords for a mismatched digest', async t => {
  const { summary, pdf, save, query } = await fixture(t);
  await save(summary, summaryDB);
  await save(pdf, pdfDB);
  const http = t.mock.method(globalThis, 'fetch', async (url: URL) => Response.json(
    url.pathname === '/api/tags'
      ? { models: [{ name: 'qwen3-embedding:0.6b', digest }] }
      : { embeddings: [[1, ...Array(1023).fill(0)]] }));
  process.env.OLLAMA_HOST = '127.0.0.1:11434';
  const hybrid = await query('unrelated');
  assert.equal(hybrid.mode, 'hybrid');
  assert.deepEqual(hybrid.results.map(r => r.source), ['summary.md', 'guide.pdf']);
  assert.equal(http.mock.callCount(), 2);
  await save(pdf, db => {
    pdfDB(db);
    db.exec("UPDATE pdf_settings SET value = 'other'");
  });
  assert.deepEqual((await query('unrelated')).results.map(r => r.source), ['summary.md']);
  assert.equal((await query('ALG')).results.length, 2);
});

test('Offline database search keeps three procedures and accepts superscripts and full-width characters', async t => {
  const { summary, query } = await fixture(t);
  await copyFile(new URL('../../../../ai-assistant/knowledge-base/hp50g.sqlite', import.meta.url), summary);
  for (const [question, chapter, step] of [
    ['用 HP 50g 实际画正弦曲线 y=sin(X)', 'hp50g-ch12-', 'ALG 绘制正弦曲线'],
    ['用 HP 50g 求 X^2 的导数', 'hp50g-ch13-', 'ALG 用 DERVX'],
    ['用 HP 50g 解方程 X^2-4=0', 'hp50g-ch06-', 'ALG 用 SOLVEVX'],
  ]) {
    const result = await query(question, true);
    assert.equal(result.mode, 'keyword');
    assert.ok(result.results.slice(0, 3).some(r => r.source.includes(chapter) && r.text.includes(step)));
  }
  assert.deepEqual(await query('解方程 Ｘ²−4=0', true), await query('解方程 X^2-4=0', true));
});

test('An equals sign immediately after a power still matches the manual heading for that expression', async t => {
  const { summary, save, query } = await fixture(t);
  await save(summary, db => {
    summaryDB(db);
    db.exec(`
      INSERT INTO chunks VALUES(1, 20, '# 解方程 Y^2 = 0', NULL);
      INSERT INTO chunks VALUES(1, 30, '# 解方程 X^2 - 4 = 0', NULL);`);
  });
  const result = await query('解方程 X²=4', true);
  assert.deepEqual(result.results.map(row => row.start_line), [30, 20]);
});

test('Prefer cross-page command details and menu paths while disambiguating longer names and ordinary English', async t => {
  const { pdf, save, query } = await fixture(t);
  await save(pdf, db => {
    pdfDB(db);
    db.exec(`
      CREATE TABLE pdf_command_entries(document_id, ordinal, kind, name, page_number, end_page, content);
      INSERT INTO pdf_command_entries VALUES
        (1, 1, 'command', 'RANK', 1, 2, 'RANK description'),
        (1, 2, 'menu', 'RANK', 3, 3, 'MATRICES OPER NXT'),
        (1, 3, 'command', 'RANM', 2, 2, 'RANM description'),
        (1, 4, 'command', 'LIST', 2, 2, 'LIST'),
        (1, 5, 'command', '→LIST', 2, 2, '→LIST'),
        (1, 6, 'command', 'MENU', 2, 2, 'MENU'),
        (1, 7, 'command', 'PATH', 2, 2, 'PATH'),
        (1, 8, 'menu', 'MENUONLY', 3, 3, 'menu key'),
        (1, 9, 'command', 'NEXT', 2, 2, 'Loop'),
        (1, 10, 'command', 'NEXT', 2, 2, 'Step');`);
  });
  for (const text of ['计算随机矩阵求秩', '生成随机 10 x 10 矩阵并计算其 rank', '生成随机 100×100 的矩阵并求秩']) {
    const { results } = await query(text, true);
    assert.equal(results[0].text, 'RANM description');
    assert.equal(results[1].printed_page, '3-190–3-191');
    assert.match(results[1].text, /RANK description\n\nCommand Menu-Path Table \(I-20, PDF 3\):\nMATRICES OPER NXT/);
  }
  const commands = async (text: string) => (await query(text)).results.filter(r => r.kind === 'command').map(r => r.text);
  assert.deepEqual(await commands('RANM random matrix command menu path MTH MATRICES'), ['RANM description']);
  assert.deepEqual(await commands('menu 参数'), ['MENU']);
  assert.deepEqual(await commands('path'), ['PATH']);
  assert.deepEqual(await commands('MENU PATH'), ['MENU', 'PATH']);
  assert.deepEqual(await commands('→LIST'), ['→LIST']);
  assert.deepEqual(await commands('NEXT'), ['Loop', 'Step']);
  assert.equal((await query('MENUONLY')).results[0].kind, 'menu');
});

test('Search unindexed pages by paragraph, find English material in Chinese, and weight and trim by Unicode code point', async t => {
  const { pdf, save, query } = await fixture(t);
  await save(pdf, db => {
    pdfDB(db);
    db.run("UPDATE pdf_pages SET text_indexed=0, pdf_text=? WHERE page_number=1", ['😀'.repeat(144) + ' lexicalword']);
    db.exec(`
      UPDATE pdf_pages SET text_indexed=0, pdf_text='lexicalword. Main batteries are size AAA.' WHERE page_number=2;
      UPDATE pdf_pages SET text_indexed=0, pdf_text='To install the backup battery use a CR2032.' WHERE page_number=3;`);
    db.run("INSERT INTO pdf_chunks VALUES(1, 2, 'text', ?, NULL)", ['ZEBRA ' + '😀'.repeat(2800)]);
  });
  assert.equal((await query('lexicalword')).results[0].page, 1);
  assert.ok((await query('如何更换记忆电池？')).results[0].text.includes('CR2032'));
  assert.equal(Array.from((await query('ZEBRA')).results[0].text).length, 2800);
});
