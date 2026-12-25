import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { decode, rankHits, textHits, vectorHits } from './handbook-search.ts';
import { imageHits } from './image-search.ts';
import { defaultDb, search } from './query.mjs';

// 不依赖本地手册或模型，分别验证双语排序、候选合并和图片归属。
function unit(index) {
  const vector = new Float32Array(2048);
  vector[index] = 1;
  return vector;
}

test('先在同语种内比较段落和标题，再合并相同编号', t => {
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

test('同一原图多页复用只计一次，行内字形和无向量裁图不参与图像排名', t => {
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

const local = { skip: !existsSync(defaultDb) && '未安装本机双语库' };

test('原文库按编号返回完整原文，双语索引独立保留', async t => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  // 用不含原文词的索引，防止把短描述误当成原文，或把同页其他段落拼入正文。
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

test('双语词、符号方向、同名命令和页级图注', local, t => {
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

test('按块取配图，保留跨页、图号及双语说明', local, async t => {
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
