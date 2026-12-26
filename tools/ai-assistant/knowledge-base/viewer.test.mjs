import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { viewerHandler } from './serve.mjs';
import { contentLanguages, labels, viewerSettings } from './viewer/locale.js';

test('Default to English and preserve explicit queries, modes, result counts and language choices in links', () => {
  const read = input => viewerSettings(new URLSearchParams(input));
  const defaults = { lang: 'en', body: 'en', q: 'random matrix', mode: 'hybrid', top: '10' };
  assert.deepEqual(read(''), defaults);
  assert.deepEqual(read('lang=unknown&body=unknown&q=%20&mode=unknown&top=51&db=other'), defaults);
  assert.deepEqual(read('lang=zh-CN'), { ...defaults, lang: 'zh', body: 'zh', q: '随机矩阵' });
  const oldLink = { q: 'R→C + 栈 & A#1', mode: 'text', top: '3' };
  assert.deepEqual(read(oldLink), { ...defaults, ...oldLink });
  for (const lang of ['en', 'zh']) {
    for (const body of ['en', 'zh', 'both']) {
      const link = { ...oldLink, lang, body };
      assert.deepEqual(read(new URLSearchParams(link).toString()), link);
      const languages = contentLanguages(lang, body);
      assert.deepEqual(languages, body === 'both' ? [lang, lang === 'en' ? 'zh' : 'en'] : [body]);
    }
  }
});

// Exercise the real request handler without a listening port, local manuals or a model.
function viewer(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE documents(book,name,pdf);
    CREATE TABLE blocks(id,kind,command_name,title_zh,title_en,body_zh,body_en,chapter,book,
      start_page,end_page,original_text);
    CREATE TABLE pages(book,page,visual_note,visual_note_en);
    CREATE TABLE search(id,visual_note);
    CREATE TABLE block_images(block_id,page,page_ordinal,image_id,link_basis,ordinal);
    CREATE TABLE images(id,mime,data);
    INSERT INTO documents VALUES('a','高级参考手册','reference.pdf');
    INSERT INTO blocks VALUES('C491','命令','RANM','随机矩阵','Random matrix','中文描述','English description',
      'Chapter','a',311,311,'  Original RANM text.');
    INSERT INTO search VALUES('C491','图注');
    INSERT INTO pages VALUES('a',311,'图注','Caption');
  `);
  const handle = viewerHandler(db, 5077);
  return async (url, headers = {}, method = 'GET') => {
    const response = Object.assign(new EventEmitter(), {
      setHeader() {},
      writeHead(status) { this.status = status; },
      end(data) { this.body = String(data); },
    });
    await handle({ method, url, headers: { host: '127.0.0.1:5077', ...headers } }, response);
    return { status: response.status, body: response.body };
  };
}

test('Every static control, accessible label and search message has an English and Chinese rendering', async t => {
  const request = viewer(t);
  const { body: html } = await request('/');
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>HP 50g · Manual search<\/title>/);
  assert.equal((await request('/locale.js')).status, 200);
  for (const [, key] of html.matchAll(/data-(?:label|aria)="(\w+)"/g)) {
    for (const copy of Object.values(labels)) assert.equal(typeof copy[key], 'string', key);
  }
  for (const group of [null, 'books', 'kinds', 'fields', 'errors']) {
    const en = group ? labels.en[group] : labels.en;
    const zh = group ? labels.zh[group] : labels.zh;
    assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort());
    for (const value of Object.values(en)) {
      if (typeof value === 'string') assert.doesNotMatch(value, /\p{Script=Han}/u);
    }
  }
});

test('Changing display languages and passing a database path cannot alter keyword hits or source data', async t => {
  const request = viewer(t);
  const path = '/api/search?mode=text&q=C491&top=1';
  const en = await request(path);
  assert.equal(en.status, 200);
  assert.deepEqual(await request(path + '&lang=zh&body=both&db=/missing.sqlite'), en);
  const { results: [hit] } = JSON.parse(en.body);
  assert.deepEqual([hit.id, hit.kind, hit.book, hit.bodyZh, hit.bodyEn, hit.original],
    ['C491', '命令', '高级参考手册', '中文描述', 'English description', '  Original RANM text.']);
  assert.equal(labels.en.kinds[hit.kind], 'Command');
  assert.equal(labels.en.books[hit.bookId], "Advanced User's Reference");
  assert.deepEqual(hit.figureNotes, [{ page: 311, zh: '图注', en: 'Caption' }]);
});

test('Localize validated errors while enforcing fixed paths, GET and same-origin loopback access', async t => {
  const request = viewer(t);
  for (const [path, status, code, headers, method] of [
    ['/api/search?mode=text', 400, 'invalid_query'],
    ['/api/search?q=x&mode=other', 400, 'invalid_mode'],
    ['/api/search?mode=text&q=x&top=0', 400, 'invalid_top'],
    ['/api/search?mode=text&q=x&top=51', 400, 'invalid_top'],
    ['/api/search?mode=text&q=x', 500, 'search_failed'], // The fixture deliberately omits full-text search.
    ['/../serve.mjs?', 404, 'not_found'],
    ['/image/other?', 404, 'not_found'],
    ['/locale.js?', 403, 'local_only', { host: 'other:5077' }],
    ['/api/search?mode=text&q=C491', 403, 'local_only', { origin: 'http://other' }],
    ['/?', 405, 'get_only', {}, 'POST'],
  ]) {
    for (const lang of ['en', 'zh']) {
      const result = await request(path + (lang === 'zh' ? '&lang=zh' : ''), headers, method);
      assert.equal(result.status, status, path);
      assert.deepEqual(JSON.parse(result.body), { code, error: labels[lang].errors[code] });
    }
  }
});
