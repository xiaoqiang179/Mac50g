import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { defaultDb } from '../ai-assistant/knowledge-base/query.mjs';

const modes = ['text', 'vector', 'hybrid'];
const lines = file => readFileSync(file, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
const fixture = name => lines(new URL(name + '.jsonl', import.meta.url));
const unique = items => new Set(items).size === items.length;
const requireValid = (ok, message) => { if (!ok) throw new Error(message); };

// 外层是可替代方案，内层是必须同时返回的全部证据。排名取最先凑齐的一组。
export function completeRank(ids, alternatives) {
  let best = Infinity;
  for (const group of alternatives) {
    if (!group.length) throw new Error('证据组合不能为空');
    const positions = group.map(id => ids.indexOf(id) + 1);
    if (positions.every(Boolean)) best = Math.min(best, Math.max(...positions));
  }
  return Number.isFinite(best) ? best : null;
}

export function metrics(ranks) {
  const count = k => ranks.filter(r => r != null && r > 0 && r <= k).length;
  const sum = ranks.reduce((n, r) => n + (r && r <= 10 ? 1 / r : 0), 0);
  return { n: ranks.length, hit1: count(1), hit3: count(3), hit5: count(5), hit10: count(10),
    mrr10: ranks.length ? Number((sum / ranks.length).toFixed(4)) : null };
}

function latency(values) {
  requireValid(values.every(v => Number.isFinite(v) && v >= 0), '耗时数据无效');
  values.sort((a, b) => a - b);
  const at = p => values[Math.ceil(values.length * p) - 1];
  return { p50: at(0.5), p95: at(0.95) };
}

const groups = ['界面图示', '操作说明', '命令查询', '原理与参数'];
function summarize(rows) {
  const summary = { cases: rows.length, answerable: rows.filter(r => r.blocks.length).length };
  for (const mode of modes) {
    summary[mode] = {
      page: metrics(rows.map(r => r[mode].page)),
      evidence: metrics(rows.map(r => r[mode].evidence)),
      attached: metrics(rows.filter(r => r.images).map(r => r[mode].attached)),
    };
  }
  return summary;
}

function evaluate(file, questions, targets, labels, index) {
  const rows = lines(file);
  requireValid(rows.length === 48 && unique(rows.map(r => r.id)), '须包含 48 道不重复的实测题');
  const results = targets.map(({ id, target }, i) => {
    const row = rows[i], label = labels[i];
    requireValid(row.id === id && questions[i].id === id && label.id === id &&
      row.query === questions[i].query && row.digest === index.digest, '题目、顺序或索引版本不一致 ' + id);
    const book = target.manual.toLowerCase();
    const onPage = key => {
      const b = index.blocks.get(key);
      return b && b.book === book && b.start_page <= target.page && b.end_page >= target.page;
    };
    requireValid(label.blocks.flat().every(onPage), '证据块不在指定手册页 ' + id);
    const group = groups[Math.floor(i / 12)];
    const item = { ...label, query: row.query, target, group, ms: row.ms };
    if (i < 12) {
      requireValid(label.images.flat().every(key => index.refs.get(key)?.has(book + target.page)), '证据图页码不符 ' + id);
      requireValid(row.images.length === 10 && unique(row.images) && row.images.every(key => index.refs.has(key)), '图像候选无效 ' + id);
      item.imageRank = completeRank(row.images, label.images);
      item.imageIds = row.images;
    }
    for (const mode of modes) {
      const ids = row.ranks[mode];
      requireValid((mode === 'text' ? ids.length <= 10 : ids.length === 10) &&
        unique(ids) && ids.every(key => index.blocks.has(key)), '候选块无效 ' + id);
      // 范围命中只表示可沿块的出处找页，不能代替块内是否有答案的标注。
      const page = ids.findIndex(onPage) + 1 || null;
      const evidence = completeRank(ids, label.blocks);
      const hit = { ids, page, evidence };
      if (label.images) {
        // 附图按前 K 个知识块统计，不把 K 块的所有附图当成 K 张独立图片。
        const seen = [];
        hit.attached = ids.findIndex(key => {
          seen.push(...(index.attached.get(key) ?? []));
          return completeRank(seen, label.images) !== null;
        }) + 1 || null;
      }
      item[mode] = hit;
    }
    return item;
  });
  return {
    overall: summarize(results),
    groups: Object.fromEntries(groups.map(group => [group, summarize(results.filter(r => r.group === group))])),
    images: metrics(results.filter(r => r.images).map(r => r.imageRank)),
    ms: Object.fromEntries([...modes, 'repeat'].map(m => [m, latency(results.map(r => r.ms[m]))])),
    results,
  };
}

export function scoreHandbooks(zh, en, values) {
  // 不同分块可能沿用同一编号，重建库必须绑定本版的证据表，禁止误用旧标注。
  requireValid(!!values.db === !!values.labels, '--db 和 --labels 须同时提供');
  const targets = fixture('manual-retrieval');
  const labels = values.labels ? lines(values.labels) : fixture('handbook-evidence');
  const file = values.db ?? defaultDb;
  const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
  requireValid(labels.length === targets.length && (!values.labels || labels.every(r => r.digest === digest)),
    '证据表缺题或与索引版本不一致');
  const db = new DatabaseSync(file, { readOnly: true });
  const blocks = new Map(db.prepare('SELECT id,book,start_page,end_page FROM blocks').all().map(b => [b.id, b]));
  const refs = new Map(), attached = new Map();
  for (const r of db.prepare("SELECT block_id,image_id,page FROM block_images WHERE link_basis <> '行内符号'").iterate()) {
    if (!attached.has(r.block_id)) attached.set(r.block_id, []);
    attached.get(r.block_id).push(r.image_id);
    if (!refs.has(r.image_id)) refs.set(r.image_id, new Set());
    refs.get(r.image_id).add(blocks.get(r.block_id).book + r.page);
  }
  db.close();
  const index = { digest, blocks, refs, attached };
  const report = { digest, zh: evaluate(zh, targets, targets, labels, index) };
  if (en) report.en = evaluate(en, fixture('handbook-en'), targets, labels, index);
  return report;
}

function main() {
  const { values, positionals: [zh, en] } = parseArgs({
    allowPositionals: true, options: {
      html: { type: 'string' }, db: { type: 'string' }, labels: { type: 'string' },
    },
  });
  if (!zh) throw new Error('用法  node tools/evals/handbook-score.mjs 中文实测.jsonl [英文实测.jsonl]');
  const report = scoreHandbooks(zh, en, values);
  if (values.html) {
    const template = readFileSync(new URL('./handbook-report.html', import.meta.url), 'utf8');
    // 题目可能包含任意公式，不能让尖括号或替换标记改变 HTML 结构。
    const data = JSON.stringify(report).replaceAll('<', '\\u003c');
    writeFileSync(values.html, template.replace('REPORT_DATA', () => data));
  }
  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
