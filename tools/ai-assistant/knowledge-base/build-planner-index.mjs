// 先执行 pnpm --dir tools --filter @mac50g/agent... build，再传入新的 SQLite 路径。
// 这个离线导出仅供核查，不修改 hp50g.sqlite，不调用嵌入模型或在线服务。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { catalog, indexCatalog } from '../../packages/mac50g-agent/dist/src/planning/catalog.js';

const output = process.argv[2];
if (!output) throw new Error('请指定新的 SQLite 输出路径');

function records(path) {
  const text = readFileSync(new URL('../../evals/' + path, import.meta.url), 'utf8');
  return new Map(text.trim().split(/\r?\n/).map(line => {
    const row = JSON.parse(line);
    return [row.id, row];
  }));
}

const paths = records('paths.jsonl');
const frames = records('rom/frames.jsonl');
for (const { evidence } of catalog) {
  const segments = paths.get(evidence)?.turns.flatMap(turn => turn.segments);
  assert.ok(segments?.length, '缺少操作路径 ' + evidence);
  assert.equal(frames.get(evidence)?.frames.length, segments.length + 1, '缺少读回记录 ' + evidence);
}

writeFileSync(output, '', { flag: 'wx' });
const db = new DatabaseSync(output);
try {
  db.exec('BEGIN');
  indexCatalog(db);
  // 手册中的命令名仅作候选，单独存放来源位置，不能借此升级为可执行规则。
  db.exec('CREATE TABLE candidates(command TEXT, chapter TEXT, line INTEGER)');
  const insert = db.prepare('INSERT INTO candidates VALUES (?, ?, ?)');
  const skills = new URL('../skills/', import.meta.url);
  for (const chapter of readdirSync(skills).sort().filter(file => file.endsWith('.md'))) {
    const lines = readFileSync(new URL(chapter, skills), 'utf8').split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      const names = Array.from(line.matchAll(/`([A-Z][A-Z0-9]{1,23})`/g), match => match[1]);
      for (const name of new Set(names)) insert.run(name, chapter, index + 1);
    }
  }
  db.exec('COMMIT');
  console.log('核实规则', catalog.length, '手册候选', db.prepare('SELECT count(DISTINCT command) n FROM candidates').get().n);
} finally {
  db.close();
}
