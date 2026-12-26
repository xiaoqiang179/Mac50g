// Read completed review sheets. Never contact a model, load a device, or rewrite a score.
import { existsSync, readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { load, planFor, suiteSpec, summary } from './score.mjs'

const guard = (ok, message) => { if (!ok) throw Error(message) }
const key = row => row.id + '#' + row.rep

// Generated batches keep the provider and device outside the scoring form.
// Standalone forms can attest only to the conditions their reviewer recorded.
function batch(file, plan) {
  const metadata = join(dirname(file), 'run.json')
  if (basename(file) !== 'review.json' || !existsSync(metadata)) return null
  const run = JSON.parse(readFileSync(metadata, 'utf8'))
  const { source, provider, model, device } = run
  const { lock, language } = planFor(plan)
  guard(isDeepStrictEqual(run.plan, plan) && run.lock === lock && run.language === language,
    'Run metadata does not match the review plan')
  guard(run.entry === 'runAssistant' && run.deviceAccess === 'enabled' && plan.lane === 'rom' &&
    ['rom', 'mock'].includes(device) && ['real', 'simulated'].includes(source) &&
    [provider, model].every(value => typeof value === 'string' && value.trim()),
    'Incomplete batch metadata or disabled device')
  return { source, provider, model, device }
}

export function compareLanguages(chinese, english) {
  // The scorer independently verifies both locks, judges and per-turn paths.
  // Its version comparison requires one language and must remain unchanged.
  const zh = load(chinese)
  const en = load(english)
  const left = suiteSpec(zh.plan.suite)
  const right = suiteSpec(en.plan.suite)
  guard(left.language === 'zh-Hans' && right.language === 'en' && left.group === right.group,
    'Expected a Chinese suite followed by its English counterpart')
  for (const field of ['version', 'env', 'lane', 'repeats', 'paths', 'scorer']) {
    guard(zh.plan[field] === en.plan[field], 'Comparison conditions differ for ' + field)
  }
  guard([zh, en].every(run => run.rows.every(row => row.status !== 'unrun')), 'Comparison still has unrun trials')
  guard(![...zh.evidence].some(id => en.evidence.has(id)), 'The two languages reuse evidence IDs')
  const source = batch(chinese, zh.plan)
  guard(isDeepStrictEqual(source, batch(english, en.plan)), 'Run source, provider, model or device differs')

  const counterparts = new Map(en.rows.map(row => [key(row), row]))
  const pairs = { bothPass: [], chineseOnly: [], englishOnly: [], bothFail: [] }
  for (const row of zh.rows) {
    const id = key(row)
    const other = counterparts.get(id)
    guard(other && row.turns.length === other.turns.length, 'Unpaired trial ' + id)
    const bucket = row.pass ? (other.pass ? 'bothPass' : 'chineseOnly')
      : (other.pass ? 'englishOnly' : 'bothFail')
    pairs[bucket].push(id)
  }
  guard(counterparts.size === zh.rows.length, 'Different trial counts')
  return { source, 'zh-Hans': summary(zh), en: summary(en), pairs }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    guard(process.argv.length === 4, 'Usage: node compare-languages.mjs chinese.json english.json')
    console.log(JSON.stringify(compareLanguages(...process.argv.slice(2)), null, 2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
