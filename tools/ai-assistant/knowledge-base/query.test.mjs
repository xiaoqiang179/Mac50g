import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { decode, rankHits, textHits, vectorHits } from './handbook-search.ts';
import { imageHits } from './image-search.ts';
import { defaultDb, search } from './query.mjs';
import { embeddingModel, queryOriginal, readOriginalImage } from './original-query.mjs';

// Exercise bilingual ranking, candidate merging and image links without local manuals or models.
function unit(index) {
  const vector = new Float32Array(2048);
  vector[index] = 1;
  return vector;
}

test('compare passages and titles within each language before merging identical IDs', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec('CREATE TABLE block_languages(id,lang,embedding); CREATE TABLE topics(block_id,lang,embedding)');
  const add = db.prepare('INSERT INTO block_languages VALUES(?,?,?)');
  add.run('C001', 'en', unit(1));
  add.run('C001', 'zh', unit(2));
  add.run('M001', 'en', unit(0));
  db.prepare('INSERT INTO topics VALUES(?,?,?)').run('C001', 'zh', unit(0));
  const hits = vectorHits(db, unit(0));
  assert.deepEqual(hits.map(h => [h.id, h.language, h.score]), [['M001', 'en', 1], ['C001', 'zh', 0.6]]);
  const [first] = rankHits([{ id: 'C001', field: 'command', priority: 8 }], hits, 1);
  assert.equal(first.id, 'C001');
  assert.equal(first.vector.rank, 2);
  assert.equal(first.text.rank, 1);
  assert.throws(() => decode(unit(1).slice(1)), /2048/);
});

test('count a reused image once and exclude inline glyphs and crops without embeddings from image ranking', t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec("CREATE TABLE images(id,width,height,embedding); CREATE TABLE blocks(id,book,title_zh,title_en);" +
    "CREATE TABLE block_images(block_id,image_id,page,page_ordinal,link_basis);" +
    "INSERT INTO blocks VALUES('G001','u','示例','Example');" +
    "INSERT INTO block_images VALUES('G001','a',6,2,'图文归属'),('G001','a',5,1,'图文归属')," +
    "('G001','b',6,3,'行内符号'),('G001','c',6,0,'命令原文')");
  const add = db.prepare('INSERT INTO images VALUES(?,10,20,?)');
  add.run('a', unit(0));
  add.run('b', unit(0));
  add.run('c', null);
  const hits = imageHits(db, unit(0), 10);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].score, 1);
  assert.deepEqual(hits[0].refs.map(r => r.page), [5, 6]);
});

const local = { skip: !existsSync(defaultDb) && 'Local bilingual database is not installed' };

test('Use English CLI labels and keep bilingual source fields available through --full and --json', local, () => {
  const run = (...args) => execFileSync(process.execPath,
    [join(import.meta.dirname, 'query.mjs'), '--mode', 'text', '--top', '1', ...args], { encoding: 'utf8' });
  const brief = run('random matrix');
  assert.match(brief, /C491[\s\S]*Command · Advanced User's Reference PDF 311/);
  assert.doesNotMatch(brief, /\p{Script=Han}/u);
  const { results: [hit] } = JSON.parse(run('C491', '--json'));
  assert.equal(hit.kind, '命令');
  assert.equal(hit.book, '高级参考手册');
  assert.ok(run('随机矩阵').includes(hit.titleZh));
  const full = run('C491', '--full');
  for (const field of ['titleZh', 'titleEn', 'bodyZh', 'bodyEn']) assert.ok(full.includes(hit[field]), field);
});

test('return complete original text by ID and keep the bilingual index separate', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  // Use disjoint terms so a short description or neighboring paragraph cannot pass as the original passage.
  db.exec(`
    CREATE TABLE documents(book,name,pdf);
    CREATE TABLE blocks(id,kind,command_name,title_zh,title_en,body_zh,body_en,chapter,book,
      start_page,end_page,original_text);
    CREATE TABLE pages(book,page,visual_note,visual_note_en);
    CREATE TABLE search(id,visual_note);
    CREATE TABLE block_images(block_id,page,page_ordinal,image_id,link_basis,ordinal);
    INSERT INTO documents VALUES('a','参考手册','reference.pdf');
    INSERT INTO blocks VALUES('A1001','专题',NULL,'主题','Topic','关键词','Index','Chapter','a',
      10,11,'First paragraph.' || char(10) || 'Second paragraph.');
    INSERT INTO block_images VALUES('A1001',11,0,'b','原文版面',2),('A1001',10,0,'a','原文版面',1);
  `);
  const { results: [hit] } = await search(db, 'a1001', 'text', 1);
  assert.equal(hit.original, 'First paragraph.\nSecond paragraph.');
  assert.equal(hit.bodyZh, '关键词');
  assert.equal(hit.bodyEn, 'Index');
  assert.deepEqual(hit.images.map(i => i.page), [10, 11]);
});

test('distinguish bilingual terms, symbol direction, duplicate command names and page captions', local, t => {
  const db = new DatabaseSync(defaultDb, { readOnly: true });
  t.after(() => db.close());
  for (const [query, id] of Object.entries({
    '随机矩阵': 'C491', 'random matrix': 'C491', '复制栈顶': 'C162', 'duplicate the top of the stack': 'C162',
    '矩阵的行列式': 'C130', 'matrix determinant': 'C130', '打印栈顶': 'C452', 'print the top of the stack': 'C452',
    '→LIST': 'C337', 'LIST→': 'C336', '√ 菜单': 'M758', 'QR menu': 'M493', 'qr menu': 'M754',
    'MSLV 迭代': 'G165', 'MSLV iteration': 'G165', '求解常系数线性微分方程': 'C323',
  })) assert.equal(textHits(db, query)[0]?.id, id, query);
  assert.deepEqual(textHits(db, 'NEXT').slice(0, 2).map(h => h.id).sort(), ['C394', 'C395']);
  assert.equal(textHits(db, 'DET(B33)=−246')[0].field, 'figure');
  assert.deepEqual(textHits(db, 'nonexistentxyzfoo'), []);
  assert.ok(textHits(db, '/').length < db.prepare('SELECT count(*) AS n FROM blocks').get().n);
});

test('preserve page breaks, figure numbers and bilingual captions on linked block images', local, async t => {
  const db = new DatabaseSync(defaultDb, { readOnly: true });
  t.after(() => db.close());
  for (const [query, pages] of [['C452', [295, 296]], ['G165', [245, 245, 245, 245, 245, 246]], ['G218', [312]]]) {
    const { results } = await search(db, query, 'text', 5);
    assert.equal(results.length, 1);
    const hit = results[0];
    assert.equal(hit.original, undefined);
    assert.ok(hit.bodyZh && hit.bodyEn && hit.figureNotes.length);
    assert.ok(hit.figureNotes.every(n => n.zh && n.en && n.page >= hit.startPage && n.page <= hit.endPage));
    assert.deepEqual(hit.images.map(i => i.page), pages);
    for (const image of hit.images) {
      const png = db.prepare('SELECT data FROM images WHERE id=?').get(image.imageId).data;
      assert.equal(Buffer.from(png).toString('hex', 0, 4), '89504e47');
    }
  }
});

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64');
const imageId = createHash('sha256').update(png).digest('hex');

function originalFixture(t, extra = '') {
  const mediaDir = mkdtempSync(join(tmpdir(), 'mac50g-original-'));
  t.after(() => rmSync(mediaDir, { recursive: true, force: true }));
  const dbPath = join(mediaDir, 'manual.sqlite');
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE metadata(key,value);
      INSERT INTO metadata VALUES ('format','original-v1'),('embedding_model','${embeddingModel}');
      CREATE TABLE documents(book,name,pdf);
      CREATE TABLE blocks(id,kind,command_name,title_zh,title_en,body_zh,body_en,chapter,book,
        start_page,end_page,original_text);
      CREATE VIRTUAL TABLE search USING fts5(id UNINDEXED,title,content,visual_note,cjk);
      CREATE TABLE block_languages(id,lang,embedding);
      CREATE TABLE topics(block_id,lang,embedding);
      CREATE TABLE block_images(block_id,page,ordinal,image_id,link_basis);
      CREATE TABLE images(id,mime,width,height,data);
      INSERT INTO documents VALUES('a','参考手册','reference.pdf');
      INSERT INTO blocks VALUES('A001','专题',NULL,'标题','Title','关键词','Index','Chapter','a',
        10,11,'First paragraph.' || char(10) || 'Second paragraph.'),
        ('A002','命令','DEPTH','深度','Depth','栈','Stack','Chapter','a',12,12,'Another paragraph.');
      INSERT INTO search VALUES ('A001','Title','Index','',''), ('A002','Depth','Stack','','');
      INSERT INTO block_images VALUES('A001',11,4,'${imageId}','矢量插图'),('A001',10,1,'${imageId}','原文版面'),
        ('A001',10,3,'${imageId}','嵌入插图'),('A001',10,2,'${imageId}','行内符号');
    `);
    db.prepare('INSERT INTO images VALUES(?,?,?,?,?)').run(imageId, 'image/png', 1, 1, png);
    const add = db.prepare('INSERT INTO block_languages VALUES(?,?,?)');
    add.run('A001', 'zh', unit(0));
    add.run('A002', 'en', unit(1));
    if (extra) db.exec(extra);
  } finally {
    db.close();
  }
  return { dbPath, mediaDir, model: embeddingModel, query: 'DEPTH' };
}

test('prioritize vectors without exact command matches and separate citations, images and bilingual descriptions', async t => {
  const options = originalFixture(t);
  const before = readFileSync(options.dbPath);
  const result = await queryOriginal({ ...options, vector: unit(0), top: 1 });
  assert.equal(result.format, 'original-v1');
  assert.equal(result.model, embeddingModel);
  assert.equal(result.mode, 'vector');
  assert.equal(result.fallback, null);
  assert.equal(result.results.length, 1);
  const [hit] = result.results;
  assert.equal(hit.id, 'A001');
  assert.equal(hit.original, 'First paragraph.\nSecond paragraph.');
  assert.deepEqual([hit.bodyZh, hit.bodyEn, hit.book, hit.pdf, hit.startPage, hit.endPage],
    ['关键词', 'Index', '参考手册', 'reference.pdf', 10, 11]);
  assert.deepEqual(hit.images.map(i => [i.ordinal, i.kind, i.page, i.bytes]), [
    [1, 'region', 10, png.length], [2, 'inline', 10, png.length],
    [3, 'figure', 10, png.length], [4, 'figure', 11, png.length],
  ]);
  assert.ok(hit.images.every(image => image.imageId === imageId && !('data' in image)));
  assert.deepEqual(readFileSync(options.dbPath), before);
});

test('reject missing or obsolete databases, mismatched models and indexes without original text', async t => {
  const options = originalFixture(t);
  const dbPath = join(options.mediaDir, 'missing.sqlite');
  await assert.rejects(queryOriginal({ ...options, dbPath }), { code: 'db_missing' });
  assert.equal(existsSync(dbPath), false);
  await assert.rejects(queryOriginal({ ...options, model: 'other' }), { code: 'db_incompatible' });
  for (const sql of [
    "UPDATE metadata SET value='fresh' WHERE key='format'",
    "UPDATE metadata SET value='other' WHERE key='embedding_model'",
    'ALTER TABLE blocks DROP COLUMN original_text',
    "UPDATE blocks SET original_text=''",
  ]) {
    await assert.rejects(queryOriginal({ ...originalFixture(t, sql), vector: unit(0) }), { code: 'db_incompatible' });
  }
});

test('fail vector-only requests, report assistant fallback and distinguish explicit text search', async t => {
  const options = originalFixture(t);
  for (const vector of [undefined, unit(0).slice(1), new Float32Array(2048), unit(0).fill(NaN)]) {
    const report = await queryOriginal({ ...options, vector });
    assert.equal(report.mode, 'text');
    assert.equal(report.fallback, 'vector_unavailable');
    assert.equal(report.results[0].id, 'A002');
    await assert.rejects(queryOriginal({ ...options, mode: 'vector', vector }), { code: 'vector_unavailable' });
  }
  const text = await queryOriginal({ ...options, mode: 'text' });
  assert.equal(text.mode, 'text');
  assert.equal(text.fallback, null);
});

test('preserve the abort reason before or during encoding without starting fallback search', async t => {
  const options = originalFixture(t);
  const reason = new Error('已中止');
  await assert.rejects(queryOriginal({ ...options, vector: unit(0), signal: AbortSignal.abort(reason) }),
    error => error === reason);
  const script = join(options.mediaDir, 'wait.mjs');
  writeFileSync(script, 'setTimeout(() => {}, 30000)');
  const signal = AbortSignal.timeout(100);
  await assert.rejects(queryOriginal({ ...options, script, modelDir: options.mediaDir, python: process.execPath, signal }),
    error => error === signal.reason);
});

test('verify external image budget, location and content and reject invalid names and symlinks', t => {
  const { mediaDir } = originalFixture(t);
  const file = join(mediaDir, imageId + '.png');
  const read = () => readOriginalImage(mediaDir, imageId, png.length);
  assert.throws(read, { code: 'image_missing' });
  assert.throws(() => readOriginalImage(mediaDir, '../' + imageId, png.length), { code: 'image_invalid' });
  writeFileSync(file, png);
  assert.deepEqual(read(), png);
  assert.throws(() => readOriginalImage(mediaDir, imageId, png.length - 1), { code: 'image_budget' });
  writeFileSync(file, Buffer.from(png).fill(1, 10, 11));
  assert.throws(read, { code: 'image_invalid' });
  const other = originalFixture(t);
  const link = join(other.mediaDir, imageId + '.png');
  writeFileSync(join(mediaDir, 'outside.png'), png);
  symlinkSync(join(mediaDir, 'outside.png'), link);
  assert.throws(() => readOriginalImage(other.mediaDir, imageId, png.length), { code: 'image_invalid' });
});

test('pass queries only on stdin, use the selected model and isolate the encoder from host controls', async t => {
  const options = originalFixture(t);
  const script = join(options.mediaDir, 'encode.mjs');
  const marker = 'MAC50G_QUERY_TEST_PRIVATE';
  const previous = process.env[marker];
  process.env[marker] = 'local-only';
  t.after(() => {
    if (previous === undefined) delete process.env[marker];
    else process.env[marker] = previous;
  });
  // Simulate the binary protocol with local Node and keep model weights out of this unit test.
  writeFileSync(script, `
    import { readFileSync } from 'node:fs';
    import { dirname } from 'node:path';
    if (process.argv.length !== 2 || readFileSync(0, 'utf8') !== 'DEPTH' ||
        process.env.MAC50G_EMBED_MODEL !== dirname(process.argv[1]) ||
        process.env.MAC50G_QUERY_TEST_PRIVATE || process.env.MAC50G_CONTROL_SOCKET) process.exit(1);
    const bytes = Buffer.alloc(8192);
    bytes.writeFloatLE(1, 0);
    process.stdout.write(bytes);
  `);
  const data = await queryOriginal({ ...options, script, modelDir: options.mediaDir, python: process.execPath });
  assert.equal(data.mode, 'vector');
  assert.equal(data.results[0].id, 'A001');
});
