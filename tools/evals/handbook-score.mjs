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

// Each alternative requires every member. Use the first rank that completes any group.
export function completeRank(ids, alternatives) {
  let best = Infinity;
  for (const group of alternatives) {
    if (!group.length) throw new Error('Evidence groups cannot be empty');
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
  requireValid(values.every(v => Number.isFinite(v) && v >= 0), 'Invalid timing data');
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
  requireValid(rows.length === 48 && unique(rows.map(r => r.id)), 'Expected 48 distinct measured queries');
  const results = targets.map(({ id, target }, i) => {
    const row = rows[i], label = labels[i];
    requireValid(row.id === id && questions[i].id === id && label.id === id &&
      row.query === questions[i].query && row.digest === index.digest, 'Question, order or index version mismatch for ' + id);
    const book = target.manual.toLowerCase();
    const onPage = key => {
      const b = index.blocks.get(key);
      return b && b.book === book && b.start_page <= target.page && b.end_page >= target.page;
    };
    requireValid(label.blocks.flat().every(onPage), 'Evidence block outside the target manual page for ' + id);
    const group = groups[Math.floor(i / 12)];
    const item = { ...label, query: row.query, target, group, ms: row.ms };
    if (i < 12) {
      requireValid(label.images.flat().every(key => index.refs.get(key)?.has(book + target.page)), 'Evidence image page mismatch for ' + id);
      requireValid(row.images.length === 10 && unique(row.images) && row.images.every(key => index.refs.has(key)), 'Invalid image candidates for ' + id);
      item.imageRank = completeRank(row.images, label.images);
      item.imageIds = row.images;
    }
    for (const mode of modes) {
      const ids = row.ranks[mode];
      requireValid((mode === 'text' ? ids.length <= 10 : ids.length === 10) &&
        unique(ids) && ids.every(key => index.blocks.has(key)), 'Invalid block candidates for ' + id);
      // A page hit establishes provenance only. Independent annotations determine whether the block answers the question.
      const page = ids.findIndex(onPage) + 1 || null;
      const evidence = completeRank(ids, label.blocks);
      const hit = { ids, page, evidence };
      if (label.images) {
        // Count all images attached to the first K blocks. K limits the number of blocks.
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
  // Rebuilt indexes can reuse IDs for different blocks. Require evidence labels tied to the exact database.
  requireValid(!!values.db === !!values.labels, 'Provide --db and --labels together');
  const targets = fixture('manual-retrieval');
  const labels = values.labels ? lines(values.labels) : fixture('handbook-evidence');
  const file = values.db ?? defaultDb;
  const digest = createHash('sha256').update(readFileSync(file)).digest('hex');
  requireValid(labels.length === targets.length && (!values.labels || labels.every(r => r.digest === digest)),
    'Evidence labels are incomplete or do not match the index version');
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
  if (!zh) throw new Error('Usage: node tools/evals/handbook-score.mjs zh.jsonl [en.jsonl]');
  const report = scoreHandbooks(zh, en, values);
  if (values.html) {
    const template = readFileSync(new URL('./handbook-report.html', import.meta.url), 'utf8');
    // Formulas can contain angle brackets or replacement patterns. Keep them from changing the HTML.
    const data = JSON.stringify(report).replaceAll('<', '\\u003c');
    writeFileSync(values.html, template.replace('REPORT_DATA', () => data));
  }
  console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
