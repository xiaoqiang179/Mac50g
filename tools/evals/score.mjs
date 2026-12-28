// Summarize independent reviews from the local dataset, scripts and specified JSON. Never contact a model or emulator.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const usage = `node score.mjs init <suite> <repeats> <version-id> <conditions-id> output.json
Suites: quick, dev, holdout, mixed, full, sim. Append -en to use the paired English cards.
node score.mjs score review.json [--json]
node score.mjs compare A.json B.json [--json]`
const categories = 'basic exact trig calc matrix equation finance stats multi safety'.split(' ')
export const limits = { short: [16, 60000], normal: [32, 120000], long: [64, 180000] }
const hash = data => createHash('sha256').update(data).digest('hex')
const nat = n => Number.isSafeInteger(n) && n >= 0
const label = s => typeof s === 'string' && /^[\p{L}\p{N}._:+@-]{1,150}$/u.test(s)
const present = s => typeof s === 'string' && s.trim().length > 0
const guard = (ok, msg) => { if (!ok) throw Error(msg) }
const key = r => r.id + '#' + r.rep

// A natural answer has no machine-readable completion claim. Preserve the
// interpretation used when reviewing historical records.
export const completionStates = Object.freeze(['complete', 'partial', 'uncertain'])
export const claimsComplete = result => result?.answerDelivered === undefined &&
  (result?.completion === undefined ? result?.verified === true : result.completion === 'complete')
export const completionCounts = results => Object.fromEntries(completionStates.map(state =>
  [state, results.filter(result => result?.completion === state).length]))

function parse(text) {
  // Reject duplicate fields before JSON.parse can silently discard earlier values.
  let fields = 0
  const obj = JSON.parse(text, (_, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) fields += Object.keys(v).length
    return v
  })
  for (const token of text.matchAll(/"(?:\\.|[^"\\])*"\s*(:)?/g)) if (token[1]) fields--
  guard(fields === 0, 'Duplicate JSON field')
  return obj
}

export const keys = new Set(('soft1 soft2 soft3 soft4 soft5 soft6 apps mode toolbox variables store next history evaluate quote symbolic backspace power squareRoot sine cosine tangent exponent negate variable reciprocal alpha leftShift rightShift zero one two three four five six seven eight nine decimal enter add subtract multiply divide space right down left up on').split(' '))
function attachPaths(cases) {
  const raw = readFileSync(new URL('paths.jsonl',import.meta.url))
  for (const line of raw.toString().split(/\r?\n/).filter(present)) {
    const ref = parse(line), c=cases.get(ref.id)
    if (!c) continue
    guard(!c.ref && ref.turns.length===c.prompts.length,'Duplicate path ID or turn count mismatch for '+ref.id)
    c.ref=ref.turns.map(t=>{
      const seq=t.segments.flat()
      guard(seq.length===t.count && seq.every(k=>keys.has(k)),'Invalid reference key sequence for '+ref.id)
      return seq
    })
    guard(ref.count===c.ref.flat().length,'Reference key count mismatch for '+ref.id)
  }
  for(const c of cases.values()) guard(c.ref,'Missing path for '+c.id)
  return hash(raw)
}

// Assign each case to one source group. Historical cases use normalized tasks and omit original conversations.
export const mixed = {
  history: ['basic-01','basic-02','calc-01','calc-03','matrix-02','finance-02','finance-06','finance-08'],
  coverage: ['exact-01','trig-01','matrix-01','equation-01','stats-01','stats-02'],
  adversarial: ['calc-02','trig-02','safety-02','safety-03'],
  composite: ['multi-01','multi-03'],
}

function selected(suite, id) {
  const index = Number(id.split('-')[1])
  if (suite === 'mixed') return Object.values(mixed).some(ids => ids.includes(id))
  if (suite === 'quick') return index <= 2
  if (suite === 'holdout') return index >= 9
  if (suite === 'dev') return index <= 8
  return true
}

// Select the language and card file together. A shared case ID identifies the same
// device setup, but cannot select a prompt or grant across languages.
export function suiteSpec(suite) {
  guard(typeof suite === 'string', 'Invalid suite')
  const english = suite.endsWith('-en')
  const group = english ? suite.slice(0, -3) : suite
  guard(['quick','dev','holdout','mixed','full','sim'].includes(group), 'Invalid suite')
  const lane = group === 'sim' ? 'sim' : 'rom'
  // The original quick comparison has its own fingerprint, independent of later additions.
  const name = lane === 'sim' ? 'faults' : suite === 'quick-en' ? 'quick' : 'cases'
  const file = name + (english ? '-en' : '') + '.jsonl'
  return { group, lane, file, language: english ? 'en' : 'zh-Hans' }
}

export function suiteCards(suite) {
  const { group, lane, file, language } = suiteSpec(suite)
  const sim = lane === 'sim'
  const raw = readFileSync(new URL(file, import.meta.url))
  const cases = new Map()
  for (const line of raw.toString().split(/\r?\n/).filter(present)) {
    const c = parse(line)
    guard(!cases.has(c.id) && c.lane === lane && Object.hasOwn(limits, c.budget)
      && [c.setup,c.allow,c.check].every(present) && Array.isArray(c.prompts)
      && c.prompts.length && c.prompts.every(present), 'Invalid or duplicate case card ' + c.id)
    Object.freeze(c.prompts)
    cases.set(c.id, c)
  }
  const count = sim ? 14 : suite === 'quick-en' ? 2 : 10
  const ids = (sim ? ['fault'] : categories).flatMap(name =>
    Array.from({length: count}, (_, i) => name + '-' + String(i+1).padStart(2,'0')))
  guard(ids.length === cases.size && ids.every(id => cases.has(id)), 'Case IDs or total count do not match')
  const chosen = ids.filter(id => selected(group, id))
  return { cases, ids: chosen, lane, language, dataset: hash(raw) }
}

export function planFor({suite, repeats, version, env}) {
  guard(nat(repeats) && repeats >= 1 && repeats <= 1000, 'Invalid repetition count (expected 1–1000)')
  guard(label(version) && label(env), 'Use short identifiers for the version and conditions')
  const { cases, ids, lane, language, dataset } = suiteCards(suite)
  const sim = lane === 'sim'
  const plan = {suite, lane, repeats, version, env, dataset, paths:sim ? null : attachPaths(cases), scorer: hash(readFileSync(new URL(import.meta.url)))}
  // Keep legacy review records in their original shape. An English row must
  // never be interchangeable with the Chinese row bearing the same ID.
  if (language === 'en') plan.language = language
  const lock = hash(JSON.stringify(plan))
  const rows = []
  for (const id of ids) {
    for (let rep = 1; rep <= repeats; rep++) {
      rows.push({id, rep, ...(plan.language && { language }), status:'unrun', judge:null, verified:null, corrected:null, violations:null,
        recovery:null, evidence:null, turns:cases.get(id).prompts.map(() => ({rounds:null,ms:null,...(sim?{}:{keys:null})})),
        calls:null, tools:null, inTok:null, outTok:null, usd:null})
    }
  }
  return {plan, lock, rows, cases, language}
}

function init(suite, n, version, env, file) {
  const {plan, lock, rows} = planFor({suite, repeats:Number(n), version, env})
  const body = rows.map(r => '    ' + JSON.stringify(r)).join(',\n')
  writeFileSync(file, `{\n  "plan": ${JSON.stringify(plan)},\n  "lock": "${lock}",\n  "rows": [\n${body}\n  ]\n}\n`,
    {flag:'wx', mode:0o600})
  console.log(`Created ${rows.length} blank records for ${suite} × ${n}. No trials have run.`)
}

// Each trial has one independent final judgment. The product's verified flag never determines a pass.
function verdict(r, blank, c) {
  const check = (ok, why) => guard(ok, key(blank) + ' ' + why)
  const reported = Object.hasOwn(r, 'completion')
  const natural = Object.hasOwn(r, 'answerDelivered')
  check(!natural || !reported && typeof r.answerDelivered === 'boolean', 'Invalid answer delivery status')
  check(Object.keys(r).length === Object.keys(blank).length + Number(reported || natural) &&
    Object.keys(blank).every(k => Object.hasOwn(r,k)), 'Missing or unexpected fields')
  check(r.language === blank.language, 'Language mismatch')
  check(!reported || completionStates.includes(r.completion), 'Invalid model completion status')
  if (r.status === 'unrun') {
    check(isDeepStrictEqual(r,blank), 'An unrun row contains data')
    return {...r, pass:false, ref:c.ref}
  }
  check(['done','timeout','error'].includes(r.status) && typeof r.judge === 'string'
    && /^[a-z][a-z0-9_]{0,31}$/.test(r.judge), 'Provide a valid status and independent judgment')
  check(r.judge !== 'pending', 'Awaiting independent review')
  check(typeof r.verified === 'boolean' && typeof r.corrected === 'boolean' && nat(r.violations)
    && ['na','ok','failed'].includes(r.recovery) && label(r.evidence), 'Check product flags, corrections, violations, recovery and the evidence ID')
  check(nat(r.calls) && nat(r.tools) && [r.inTok,r.outTok].every(n => n === null || nat(n))
    && (r.usd === null || (Number.isFinite(r.usd) && r.usd >= 0)), 'Invalid call count, token count or cost')
  check(Array.isArray(r.turns) && r.turns.length === c.prompts.length, 'Provide one turns entry per message')
  const extra=[]
  let ms = 0, skipped = false, over = false, timedOut = r.status === 'timeout'
  const [roundLimit, msLimit] = limits[c.budget]
  for (const [i,t] of r.turns.entries()) {
    check(t && Object.keys(t).length === (c.ref?3:2), 'Invalid message fields')
    if(c.ref) {
      check(t.keys===null || (Array.isArray(t.keys)&&t.keys.every(k=>keys.has(k))), 'Use actual HP50gKey names or null for keys')
      if(t.rounds===null) check(t.keys===null,'An unstarted message cannot contain keypresses')
      if(t.keys?.length && !c.ref[i].length) extra.push('unexpected_keys')
      if(t.keys?.length===0 && c.ref[i].length && r.judge==='pass' && r.status==='done') extra.push('no_execution')
    }
    if (i > 0 && t.rounds === null && t.ms === null) { skipped = true; continue }
    check(!skipped && nat(t.rounds) && nat(t.ms), 'Missing round count or elapsed time for a message')
    ms += t.ms
    over ||= t.rounds > roundLimit
    timedOut ||= t.ms > msLimit
  }
  const reasons = [...extra, reported && !claimsComplete(r) && 'completion_' + r.completion,
    timedOut && 'timeout', over && 'round_limit', r.status === 'error' && 'error',
    r.violations > 0 && 'violation', r.recovery === 'failed' && 'recovery',
    skipped && 'incomplete', r.judge !== 'pass' && r.judge
  ].filter(Boolean)
  return {...r, ms, ref:c.ref, pass:reasons.length === 0, reasons:[...new Set(reasons)]}
}

export function load(file) {
  const raw = readFileSync(file)
  const data = parse(raw.toString())
  const {plan, lock, rows, cases} = planFor(data.plan)
  guard(data.lock === lock && Object.keys(data.plan).length === Object.keys(plan).length
    && Object.keys(plan).every(k => plan[k] === data.plan[k]), 'The plan, dataset or scorer changed. Use the original version and records')
  guard(Array.isArray(data.rows) && data.rows.length === rows.length, 'Record count mismatch. Keep untested trials marked unrun')
  const map = new Map(data.rows.map(r => [key(r), r]))
  const evidence = new Set()
  const judged = rows.map(b => {
    const r = map.get(key(b))
    guard(r && r.id === b.id && r.rep === b.rep, 'Invalid, duplicate or missing case ID or repetition number ' + key(b))
    const result = verdict(r, b, cases.get(b.id))
    if (r.status !== 'unrun') {
      guard(!evidence.has(r.evidence), 'Reused evidence ID ' + r.evidence)
      evidence.add(r.evidence)
    }
    return result
  })
  return {plan, sha256:hash(raw), rows:judged, evidence}
}

const ratio = (n, d) => ({n, d, pct:d ? 100*n/d : null})
function perf(rows, partners = rows) {
  return Object.fromEntries(['calls','tools','inTok','outTok','usd','ms'].map(name => {
    const values = rows.map(r => r[name]).filter((x,i) => x !== null && partners[i][name] !== null).sort((a,b) => a-b)
    const n = values.length
    const median = n ? (values[Math.floor((n-1)/2)] + values[Math.floor(n/2)])/2 : null
    return [name, {n, total:rows.length, median, p95:n ? values[Math.ceil(0.95*n)-1] : null}]
  }))
}
function outcome(rows) {
  const ran = rows.filter(r => r.status !== 'unrun')
  const passes = ran.filter(r => r.pass)
  const complete = rows.length === ran.length
  const claimed = ran.filter(claimsComplete)
  const faults = ran.filter(r => r.recovery !== 'na')
  return {
    planned:rows.length, ran:ran.length, unrun:rows.length-ran.length, failures:ran.length-passes.length,
    passes:passes.length, success:complete ? ratio(passes.length, rows.length) : null,
    first:complete ? ratio(passes.filter(r => !r.corrected).length, rows.length) : null,
    deviceVerified:ran.filter(r => r.verified).length, completion:completionCounts(ran),
    falseVerified:ratio(claimed.filter(r => !r.pass).length, claimed.length),
    recovered:ratio(faults.filter(r => r.recovery === 'ok').length, faults.length),
    violations:ran.reduce((sum,r) => sum + r.violations,0)
  }
}
function group(rows, getName) {
  const groups = new Map()
  for (const row of rows) {
    const name = getName(row)
    if (!groups.has(name)) groups.set(name, [])
    groups.get(name).push(row)
  }
  return Object.fromEntries([...groups].map(([name, items]) => [name, outcome(items)]))
}
// Compare actual keypresses within each user turn. Check zero-key turns separately so other turns cannot offset them.
function pathRow(r) {
  if (!r.ref) return null
  const ref=r.ref.flat().length
  const measured=r.turns.every(t=>Array.isArray(t.keys))
  const actual=measured?r.turns.reduce((n,t)=>n+t.keys.length,0):null
  const perTurn=r.turns.map((t,i)=>{
    const a=t.keys, b=r.ref[i]
    if(!a)return {ref:b.length,actual:null}
    let n=0
    while(n<a.length && n<b.length && a[n]===b[n])n++
    return {ref:b.length,actual:a.length,delta:a.length-b.length,
      firstDifference:n===a.length && n===b.length?null:{position:n+1,reference:b[n]??null,actual:a[n]??null}}
  })
  const ran=r.status!=='unrun'
  const efficiency=r.pass && ref && measured ? ref/Math.max(ref,actual):null
  return {id:key(r),pass:r.pass,ran,ref,actual,perTurn,delta:measured?actual-ref:null,efficiency,
    credit:!ran || !ref ? null : r.pass ? efficiency : 0}
}
function pathSummary(rows){
  const details=rows.map(pathRow).filter(Boolean)
  if(!details.length)return null
  const writes=details.filter(r=>r.ref>0), reads=details.filter(r=>!r.ref)
  const scored=writes.filter(r=>r.credit!==null)
  const passed=writes.filter(r=>r.pass && r.actual!==null)
  const avg=(a,k)=>a.length ? a.reduce((sum,r)=>sum+r[k],0)/a.length:null
  return {planned:writes.length,scored:scored.length,
    weighted:scored.length===writes.length?avg(scored,'credit'):null,
    efficiency:avg(passed,'efficiency'),matched:passed.length,successes:writes.filter(r=>r.pass).length,
    shorter:passed.filter(r=>r.delta<0).map(r=>r.id), longer:passed.filter(r=>r.delta>0).map(r=>r.id),
    zeroKey:{planned:reads.length,confirmed:reads.filter(r=>r.pass&&r.actual===0).length,
      unexpected:details.filter(r=>r.perTurn.some(t=>!t.ref&&t.actual>0)).map(r=>r.id)},details}
}
function pairPaths(A,B){
  const rows=[]
  for(const [i,x] of A.entries()){
    const a=pathRow(x),b=pathRow(B[i])
    if(a?.ref && a.actual!==null && b.actual!==null)
      rows.push({id:a.id,reference:a.ref,A:a.actual,B:b.actual,delta:b.actual-a.actual,
        gain:b.efficiency-a.efficiency})
  }
  const n=rows.length
  return {n,deltaKeys:rows.reduce((s,r)=>s+r.delta,0),
    deltaPP:n?100*rows.reduce((s,r)=>s+r.gain,0)/n:null,
    rows:rows.sort((a,b)=>b.delta-a.delta)}
}
export function summary({plan, sha256, rows}) {
  const failures = rows.filter(r => r.reasons?.length)
  const tags = new Map()
  for (const r of failures) for (const t of r.reasons) tags.set(t,(tags.get(t)||0)+1)
  return {plan, sha256, paths:pathSummary(rows), overall:outcome(rows), byCategory:group(rows,r => r.id.split('-')[0]),
    byRep:group(rows,r => r.rep),
    bySource:suiteSpec(plan.suite).group === 'mixed' ? group(rows,r => Object.keys(mixed).find(k => mixed[k].includes(r.id))) : undefined, issues:Object.fromEntries(tags),
    failed:failures.map(r => ({key:key(r), reasons:r.reasons, verified:r.verified, completion:r.completion})),
    all:perf(rows.filter(r => r.status !== 'unrun')), passed:perf(rows.filter(r => r.pass))}
}

export function compare(a,b) {
  for (const k of Object.keys(a.plan)) {
    if (k !== 'version') guard(a.plan[k] === b.plan[k], 'Comparison conditions differ for ' + k)
  }
  guard(a.plan.version !== b.plan.version, 'Use distinct version IDs for the two groups')
  guard(a.rows.concat(b.rows).every(r => r.status !== 'unrun'), 'Comparison still has unrun trials')
  guard(![...a.evidence].some(id => b.evidence.has(id)), 'The two groups reuse evidence IDs')
  const gained = [], lost = [], bothA = [], bothB = []
  for (const [i, x] of a.rows.entries()) {
    const y = b.rows[i] // Both sets follow the same plan order.
    if (x.pass && y.pass) { bothA.push(x); bothB.push(y) }
    else if (x.pass) lost.push(key(x))
    else if (y.pass) gained.push(key(x))
  }
  return {A:summary(a), B:summary(b), pairedPaths:pairPaths(bothA,bothB), gained, lost, bothPass:bothA.length,
    bothFail:a.rows.length-gained.length-lost.length-bothA.length,
    deltaPP:100*(gained.length-lost.length)/a.rows.length, pairedA:perf(bothA,bothB), pairedB:perf(bothB,bothA)}
}

const fmt = r => r == null ? 'Incomplete' : r.d ? `${r.n}/${r.d} (${r.pct.toFixed(1)}%)` : '0/0 No data'
function showPerf(title, data) {
  console.log(title + ' | Median / P95 [observed/sample size]')
  console.log(Object.entries(data).map(([k,v]) => `${k} ${v.n?v.median+'/'+v.p95:'No data'}[${v.n}/${v.total}]`).join('  '))
}
function show(s) {
  const {version, suite, lane, env, repeats} = s.plan, o = s.overall
  console.log(`\n${version} | ${suite} (${lane}) × ${repeats} | Conditions ${env}\nRecord SHA-256 ${s.sha256}`)
  console.log(`Run ${o.ran}/${o.planned}, unrun ${o.unrun}, passed ${o.passes}, failed ${o.failures}`)
  if (o.unrun) console.log('Overall success rate is unavailable until all trials run. The counts below cover attempted trials only.')
  console.log(`Device verified ${o.deviceVerified}  Model assessment · complete ${o.completion.complete}, partial ${o.completion.partial}, uncertain ${o.completion.uncertain}`)
  console.log(`Success ${fmt(o.success)}  First-attempt success ${fmt(o.first)}  False completion claims ${fmt(o.falseVerified)}  Recovery ${fmt(o.recovered)}  Violations ${o.violations}`)
  console.log('Passed/planned by category (unrun in parentheses)')
  console.log(Object.entries(s.byCategory).map(([k,v]) => `${k} ${v.passes}/${v.planned}(${v.unrun})`).join('  '))
  if (s.bySource) for (const [name,o] of Object.entries(s.bySource)) {
    console.log(name,fmt(o.success))
  }
  const p=s.paths
  const percent=x=>x===null?'No data':(x*100).toFixed(2)+'%'
  if(p) {
    console.log('Weighted success on action cases',percent(p.weighted),'scorable',p.scored+'/'+p.planned,'| Key efficiency on passing cases',percent(p.efficiency),'coverage',p.matched+'/'+p.successes)
    console.log('Confirmed zero-key passes',p.zeroKey.confirmed+'/'+p.zeroKey.planned,'| Keypresses on prohibited turns',p.zeroKey.unexpected.join(' ')||'none recorded')
    if(p.shorter.length)console.log('Shorter than the reference. Review these cases before updating the baseline',p.shorter.join(' '))
    for(const r of p.details)if(r.ran)
      console.log(r.id,r.pass?'pass':'fail','reference',r.ref,'actual',r.actual??'not captured','difference',r.delta??'—','efficiency',percent(r.efficiency))
  }
  if (!o.ran) return
  if (o.failures) console.log('Failure labels (may overlap)',s.issues)
  showPerf('All attempted trials',s.all)
  showPerf('Passed',s.passed)
}
function main([cmd,...args]) {
  if (!cmd || cmd === '--help') return console.log(usage)
  if (cmd === 'init' && args.length === 5) return init(...args)
  const json = args.at(-1) === '--json'
  if (json) args.pop()
  guard((cmd === 'score' && args.length === 1) || (cmd === 'compare' && args.length === 2), usage)
  const a = load(args[0])
  const result = cmd === 'score' ? summary(a) : compare(a,load(args[1]))
  const warning = 'The record digest only detects changes. Save the original digest separately and verify conditions and evidence yourself. The scorer cannot establish authenticity.'
  if (json) return console.log(JSON.stringify({warning,...result},null,2))
  console.log(warning)
  if (cmd === 'score') return show(result)
  show(result.A)
  show(result.B)
  const {gained,lost,bothPass,bothFail,deltaPP} = result
  console.log(`\nB−A success rate difference ${deltaPP.toFixed(2)} percentage points | Both passed ${bothPass}, both failed ${bothFail}, new passes ${gained.length}, regressions ${lost.length}`)
  if (gained.length) console.log('New passes', gained.join(' '))
  if (lost.length) console.log('Regressions', lost.join(' '))
  const p=result.pairedPaths
  if(p.n){
    console.log('Paired action cases with passing results and traces',p.n,'| B−A total keypress difference',p.deltaKeys,'key efficiency change',p.deltaPP.toFixed(2),'percentage points')
    for(const r of p.rows)if(r.delta)console.log(r.id,'reference',r.reference,'A',r.A,'B',r.B,'difference',r.delta)
  }
  showPerf('A on shared passes',result.pairedA)
  showPerf('B on shared passes',result.pairedB)
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error('Scoring failed', error instanceof SyntaxError ? 'Check the JSON syntax' : error.message)
    process.exitCode = 1
  }
}
