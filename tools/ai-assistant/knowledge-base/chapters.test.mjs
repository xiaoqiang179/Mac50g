import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chapterPairs, searchChapters } from './chapters.mjs';
import { readSections } from './sections.mjs';

const here = path => fileURLToPath(new URL(path, import.meta.url));
const pairs = await chapterPairs();

test('each indexed source and section has a matching English companion and index link', t => {
  const db = new DatabaseSync(here('./hp50g.sqlite'), { readOnly: true });
  t.after(() => db.close());
  const sources = db.prepare('SELECT source_path, sha256 FROM documents ORDER BY source_path').all();
  const guide = readFileSync(here('../skills/hp50g-user-guide.md'), 'utf8');
  assert.equal(sources.length, 29);
  assert.deepEqual([...new Set(pairs.map(pair => 'tools/ai-assistant/skills/' + pair.name))],
    sources.map(source => source.source_path));
  for (const { source_path, sha256 } of sources) {
    const name = source_path.split('/').at(-1);
    const bytes = readFileSync(here('../skills/' + name));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, source_path);
    assert.doesNotMatch(readFileSync(here('../skills/en/' + name), 'utf8'), /\p{Script=Han}/u, name);
    assert.ok(guide.includes(`](en/${name})`) && guide.includes(`](${name})`), name);
  }
  const chunks = db.prepare(`SELECT source_path, section, start_line, end_line, text
    FROM chunks JOIN documents ON documents.id = chunks.document_id
    ORDER BY source_path, start_line`).all();
  assert.equal(pairs.length, chunks.length);
  for (const [i, { name, original, english }] of pairs.entries()) {
    const row = chunks[i];
    assert.equal(row.source_path, 'tools/ai-assistant/skills/' + name);
    assert.deepEqual(original, {
      section: row.section, text: row.text, startLine: row.start_line, endLine: row.end_line,
    }, name);
    assert.deepEqual([english.startLine, english.endLine], [row.start_line, row.end_line]);
  }
});

test('look up a phrase in either language without querying the model or database', () => {
  const hits = searchChapters(pairs, ' Random   MATRIX ', '11');
  assert.equal(hits.length, 1);
  assert.match(hits[0].text, /RANM/);
  assert.doesNotMatch(hits[0].text, /\p{Script=Han}/u);
  assert.equal(hits[0].source.replace('/en/', '/'), hits[0].indexed_source);
  assert.deepEqual(searchChapters(pairs, '随机矩阵', '11'), hits);
  const result = execFileSync(process.execPath, [here('./chapters.mjs'), '--search=随机矩阵', '--chapter=11'],
    { cwd: tmpdir(), encoding: 'utf8' });
  assert.deepEqual(JSON.parse(result), hits);
  assert.deepEqual(searchChapters(pairs, '.*[ab]'), []);
  assert.throws(() => searchChapters(pairs, '  '), /Usage/);
  for (const chapter of ['0', '00', '-1', '1.3', '30', '../']) {
    assert.throws(() => searchChapters(pairs, 'RANM', chapter), /Usage|Unknown chapter/);
  }
});

test('a missing translation or an unequal section range cannot silently redirect a reader', async t => {
  const root = mkdtempSync(join(tmpdir(), 'mac50g-chapters-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const name = 'hp50g-ch01-sample.md';
  mkdirSync(join(root, 'en'));
  writeFileSync(join(root, name), '# Source\n\nA\n');
  await assert.rejects(chapterPairs(root), /file names/);
  writeFileSync(join(root, 'en', name), '# English\nB\n');
  await assert.rejects(chapterPairs(root), /align/);
  writeFileSync(join(root, 'en', name), '# English\n\nB\n');
  assert.equal((await chapterPairs(root)).length, 1);
});

test('the shared parser skips metadata and nested headings inside examples', () => {
  const sections = readSections('---\n# Meta\n---\n# Title\n## Parent\n### First\n~~~\n## Example\n~~~\n');
  assert.deepEqual(sections, [{
    section: 'Parent / First', text: '### First\n~~~\n## Example\n~~~', startLine: 6, endLine: 9,
  }]);
});
