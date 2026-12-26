import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { embeddingModel, handbookLimits } from '../src/handbook-content.js';
import { createHandbookLookup } from '../src/handbook.js';

const sqlite = await import('node:sqlite').catch(() => undefined);
const supported = { skip: !sqlite?.StatementSync?.prototype.iterate && 'Requires SQLite row iteration' };
const edition = 'a'.repeat(64);
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64');
const image = createHash('sha256').update(png).digest('hex');
const missing = 'b'.repeat(64);

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'mac50g-lookup-'));
  const dbPath = join(dir, 'original.sqlite');
  const db = new sqlite!.DatabaseSync(dbPath);
  const saved = { MAC50G_ORIGINAL_DB: process.env.MAC50G_ORIGINAL_DB, MAC50G_ORIGINAL_MEDIA: process.env.MAC50G_ORIGINAL_MEDIA };
  t.after(() => {
    db.close();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  });
  process.env.MAC50G_ORIGINAL_DB = dbPath;
  process.env.MAC50G_ORIGINAL_MEDIA = dir;
  // Physical order deliberately differs from ID and insertion order. Another book shares page 9.
  db.exec(`
    CREATE TABLE metadata(key,value);
    INSERT INTO metadata VALUES ('format','original-v1'),('embedding_model','${embeddingModel}');
    CREATE TABLE documents(book,name,pdf,sha256);
    INSERT INTO documents VALUES ('a','Reference','/private/ref.pdf','${edition}'),('u','Guide','guide.pdf','${missing}');
    CREATE TABLE blocks(id,kind,command_name,title_zh,title_en,body_zh,body_en,chapter,book,start_page,end_page,original_text);
    INSERT INTO blocks(id,book,start_page,end_page,original_text) VALUES
      ('A001','a',9,10,'Second passage.'), ('C003','a',9,9,'First passage.'), ('G001','u',9,9,'Other book.');
    CREATE TABLE original_regions(block_id,page,y0);
    INSERT INTO original_regions VALUES ('A001',9,120), ('A001',10,0), ('C003',9,0), ('G001',9,60);
    CREATE TABLE search(id,content,visual_note);
    CREATE TABLE block_languages(id,lang,embedding);
    CREATE TABLE topics(block_id,lang,embedding);
    CREATE TABLE block_images(block_id,page,ordinal,image_id,link_basis);
    INSERT INTO block_images VALUES ('A001',9,1,'${image}','原文版面'), ('A001',10,2,'${missing}','嵌入插图');
    CREATE TABLE images(id,mime,width,height,data);
  `);
  const add = db.prepare("INSERT INTO images VALUES(?,'image/png',1,1,?)");
  for (const id of [image, missing]) add.run(id, png);
  writeFileSync(join(dir, image + '.png'), png);
  return db;
}

test('Follow a second lookup to one page region and navigate within the same PDF edition', supported, async t => {
  const db = fixture(t);
  const lookup = createHandbookLookup({ mode: 'text' });
  const first = await lookup({ query: 'C003' });
  assert.deepEqual(first.summary.hits, ['C003']);
  const second = await lookup({ query: 'A001' });
  assert.deepEqual(second.references, [{
    id: 'A001', bookId: 'a', pdf: 'ref.pdf', edition, startPage: 9, endPage: 10, regionPages: [9],
  }]);
  assert.deepEqual(second.parts.map(p => p.type), ['text']);
  assert.match(JSON.stringify(second.parts), /ref.pdf PDF 9–10.*Second passage/);
  assert.deepEqual(second.summary.figures, [{ imageId: missing, blocks: ['A001'], issue: 'image_missing' }]);
  assert.doesNotMatch(JSON.stringify(second), /private/);

  const page = await lookup({ block: 'A001', page: 9 });
  assert.equal(page.summary.mode, 'reference');
  assert.equal(page.summary.imageBytes, png.length);
  assert.deepEqual(page.parts.at(-1), { type: 'image', mediaType: 'image/png', data: png.toString('base64') });
  assert.match(JSON.stringify(page.parts), /page region · A001 PDF 9/);
  assert.deepEqual((await lookup({ block: 'A001', page: 10 })).summary.issues, ['image_missing']);
  assert.deepEqual((await lookup({ block: 'A001', adjacent: 'previous' })).summary.hits, ['C003']);
  assert.deepEqual((await lookup({ block: 'C003', adjacent: 'next' })).summary.hits, ['A001']);
  assert.deepEqual((await lookup({ block: 'A001', adjacent: 'next' })).summary.issues, ['no_hits']);
  db.prepare('DELETE FROM images WHERE id=?').run(image);
  const unindexed = await lookup({ block: 'A001', page: 9 });
  assert.deepEqual(unindexed.summary.figures, [{ imageId: image, blocks: ['A001'], issue: 'image_missing' }]);
  assert.equal(unindexed.summary.imageBytes, 0);
  db.prepare("UPDATE documents SET sha256=? WHERE book='a'").run('c'.repeat(64));
  for (const result of [await lookup({ block: 'A001', page: 9 }), await lookup({ query: 'C003' })]) {
    assert.deepEqual(result.summary.issues, ['db_incompatible']);
    assert.deepEqual(result.parts, []);
    assert.deepEqual(result.references, []);
  }
});

test('Share figure and text limits across requests without leaking references to another task', supported, async t => {
  const db = fixture(t);
  const lookup = createHandbookLookup({ mode: 'text' });
  const initial = await lookup({ query: 'A001' });
  const region = { block: 'A001', page: 9 };
  const other = createHandbookLookup({ mode: 'text' });
  await assert.rejects(other(region), TypeError);
  await assert.rejects(lookup({ block: 'A001', page: 8 }), TypeError);
  for (let i = 0; i < handbookLimits.figures; i++) {
    const page = await lookup(region);
    assert.equal(page.summary.imageBytes, png.length);
    assert.equal(page.selection?.budget.imageBytes, handbookLimits.imageBytes - i * png.length);
  }
  assert.deepEqual((await lookup(region)).summary.issues, ['image_budget']);
  assert.deepEqual(initial.selection?.budget, handbookLimits);
  db.exec("UPDATE blocks SET original_text=hex(zeroblob(14000)) WHERE id='C003'");
  assert.equal((await lookup({ query: 'C003' })).summary.blocks.length, 1);
  const over = await lookup({ query: 'C003' });
  assert.deepEqual(over.summary.issues, ['text_budget']);
  assert.deepEqual(over.references, []);
  assert.deepEqual(over.parts, []);
  assert.equal((await other({ query: 'C003' })).summary.blocks.length, 1);
});

test('Discard canceled, stale and superseded lookups before recording references or charging bytes', supported, async t => {
  fixture(t);
  const controller = new AbortController();
  let current = true;
  const lookup = createHandbookLookup({ mode: 'text', signal: controller.signal, isCurrent: () => current });
  const stale = lookup({ query: 'A001' });
  current = false;
  await assert.rejects(stale, { name: 'AbortError' });
  current = true;
  const superseded = lookup({ query: 'A001' });
  const latest = lookup({ query: 'C003' });
  await assert.rejects(superseded, { name: 'AbortError' });
  assert.deepEqual((await latest).selection?.budget, handbookLimits);
  await assert.rejects(lookup({ block: 'A001', page: 9 }), TypeError);
  const canceled = lookup({ query: 'A001' });
  controller.abort();
  await assert.rejects(canceled, { name: 'AbortError' });
  await assert.rejects(lookup({ query: 'C003' }), { name: 'AbortError' });
});
