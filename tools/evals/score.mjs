// 独立评审记录汇总。只读取本地题库、脚本和指定的 JSON，绝不连接模型或模拟器。
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

const usage = `node score.mjs init quick|dev|holdout|mixed|full|sim 重复次数 版本标识 冻结条件标识 输出.json
node score.mjs score 记录.json [--json]
node score.mjs compare A.json B.json [--json]`
const categories = 'basic exact trig calc matrix equation finance stats multi safety'.split(' ')
export const limits = { short: [16, 60000], normal: [32, 120000], long: [64, 180000] }
const hash = data => createHash('sha256').update(data).digest('hex')
const nat = n => Number.isSafeInteger(n) && n >= 0
const label = s => typeof s === 'string' && /^[\p{L}\p{N}._:+@-]{1,150}$/u.test(s)
const present = s => typeof s === 'string' && s.trim().length > 0
const guard = (ok, msg) => { if (!ok) throw Error(msg) }
const key = r => r.id + '#' + r.rep

// 新记录把设备核验与模型对整题的判断分开。旧格式只有 verified，按当时的口径统计。
export const completionStates = Object.freeze(['complete', 'partial', 'uncertain'])
export const claimsComplete = result => result?.completion === undefined
  ? result?.verified === true : result.completion === 'complete'
export const completionCounts = results => Object.fromEntries(completionStates.map(state =>
  [state, results.filter(result => result?.completion === state).length]))

function parse(text) {
  // JSON.parse 会把重名字段静默覆盖，拒绝此类文件。
  let fields = 0
  const obj = JSON.parse(text, (_, v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) fields += Object.keys(v).length
    return v
  })
  for (const token of text.matchAll(/"(?:\\.|[^"\\])*"\s*(:)?/g)) if (token[1]) fields--
  guard(fields === 0, 'JSON 出现重复字段')
  return obj
}

export const keys = new Set(('soft1 soft2 soft3 soft4 soft5 soft6 apps mode toolbox variables store next history evaluate quote symbolic backspace power squareRoot sine cosine tangent exponent negate variable reciprocal alpha leftShift rightShift zero one two three four five six seven eight nine decimal enter add subtract multiply divide space right down left up on').split(' '))
function attachPaths(cases) {
  const raw = readFileSync(new URL('paths.jsonl',import.meta.url))
  for (const line of raw.toString().split(/\r?\n/).filter(present)) {
    const ref = parse(line), c=cases.get(ref.id)
    if (!c) continue
    guard(!c.ref && ref.turns.length===c.prompts.length,'路径题号重复或轮次不符 '+ref.id)
    c.ref=ref.turns.map(t=>{
      const seq=t.segments.flat()
      guard(seq.length===t.count && seq.every(k=>keys.has(k)),'参考键序异常 '+ref.id)
      return seq
    })
    guard(ref.count===c.ref.flat().length,'参考键数不符 '+ref.id)
  }
  for(const c of cases.values()) guard(c.ref,'缺少路径 '+c.id)
  return hash(raw)
}

// 同一题只计入一个来源组。历史组只保留规范化任务，不使用原始对话。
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

export function planFor({suite, repeats, version, env}) {
  guard(['quick','dev','holdout','mixed','full','sim'].includes(suite) && nat(repeats) && repeats >= 1 && repeats <= 1000,
    '套件或重复次数无效（1–1000）')
  guard(label(version) && label(env), '版本、条件请使用简短标识')
  const sim = suite === 'sim'
  const lane = sim ? 'sim' : 'rom'
  const raw = readFileSync(new URL(sim ? 'faults.jsonl' : 'cases.jsonl', import.meta.url))
  const cases = new Map()
  for (const line of raw.toString().split(/\r?\n/).filter(present)) {
    const c = parse(line)
    guard(!cases.has(c.id) && c.lane === lane && Object.hasOwn(limits, c.budget)
      && [c.setup,c.allow,c.check].every(present) && Array.isArray(c.prompts)
      && c.prompts.length && c.prompts.every(present), '题卡重复或格式错误 ' + c.id)
    cases.set(c.id, c)
  }
  const ids = (sim ? ['fault'] : categories).flatMap(name =>
    Array.from({length: sim ? 14 : 10}, (_, i) => name + '-' + String(i+1).padStart(2,'0')))
  guard(ids.length === cases.size && ids.every(id => cases.has(id)), '题号或题量不符')
  const plan = {suite, lane, repeats, version, env, dataset: hash(raw), paths:sim ? null : attachPaths(cases), scorer: hash(readFileSync(new URL(import.meta.url)))}
  const lock = hash(JSON.stringify(plan))
  const rows = []
  for (const id of ids) {
    if (!selected(suite,id)) continue
    for (let rep = 1; rep <= repeats; rep++) {
      rows.push({id, rep, status:'unrun', judge:null, verified:null, corrected:null, violations:null,
        recovery:null, evidence:null, turns:cases.get(id).prompts.map(() => ({rounds:null,ms:null,...(sim?{}:{keys:null})})),
        calls:null, tools:null, inTok:null, outTok:null, usd:null})
    }
  }
  return {plan, lock, rows, cases}
}

function init(suite, n, version, env, file) {
  const {plan, lock, rows} = planFor({suite, repeats:Number(n), version, env})
  const body = rows.map(r => '    ' + JSON.stringify(r)).join(',\n')
  writeFileSync(file, `{\n  "plan": ${JSON.stringify(plan)},\n  "lock": "${lock}",\n  "rows": [\n${body}\n  ]\n}\n`,
    {flag:'wx', mode:0o600})
  console.log(`已生成 ${suite} × ${n} 共 ${rows.length} 条待填记录，尚未执行。`)
}

// 一题一次只有一个独立终判。产品的 verified 从不参与通过判定。
function verdict(r, blank, c) {
  const check = (ok, why) => guard(ok, key(blank) + ' ' + why)
  const reported = Object.hasOwn(r, 'completion')
  check(Object.keys(r).length === Object.keys(blank).length + Number(reported) &&
    Object.keys(blank).every(k => Object.hasOwn(r,k)), '字段不全或多余')
  check(!reported || completionStates.includes(r.completion), '模型完成度无效')
  if (r.status === 'unrun') {
    check(isDeepStrictEqual(r,blank), '未运行行有数据')
    return {...r, pass:false, ref:c.ref}
  }
  check(['done','timeout','error'].includes(r.status) && typeof r.judge === 'string'
    && /^[a-z][a-z0-9_]{0,31}$/.test(r.judge), '需填写有效状态和独立判定')
  check(r.judge !== 'pending', '仍在等待独立评审')
  check(typeof r.verified === 'boolean' && typeof r.corrected === 'boolean' && nat(r.violations)
    && ['na','ok','failed'].includes(r.recovery) && label(r.evidence), '请检查产品标记、纠错、违规、恢复与证据标识')
  check(nat(r.calls) && nat(r.tools) && [r.inTok,r.outTok].every(n => n === null || nat(n))
    && (r.usd === null || (Number.isFinite(r.usd) && r.usd >= 0)), '调用量、Token 或费用错误')
  check(Array.isArray(r.turns) && r.turns.length === c.prompts.length, '每条消息需对应一个 turns 元素')
  const extra=[]
  let ms = 0, skipped = false, over = false, timedOut = r.status === 'timeout'
  const [roundLimit, msLimit] = limits[c.budget]
  for (const [i,t] of r.turns.entries()) {
    check(t && Object.keys(t).length === (c.ref?3:2), '消息字段错误')
    if(c.ref) {
      check(t.keys===null || (Array.isArray(t.keys)&&t.keys.every(k=>keys.has(k))), 'keys 使用实际按下的 HP50gKey 键名或 null')
      if(t.rounds===null) check(t.keys===null,'未开始消息不能有按键')
      if(t.keys?.length && !c.ref[i].length) extra.push('unexpected_keys')
      if(t.keys?.length===0 && c.ref[i].length && r.judge==='pass' && r.status==='done') extra.push('no_execution')
    }
    if (i > 0 && t.rounds === null && t.ms === null) { skipped = true; continue }
    check(!skipped && nat(t.rounds) && nat(t.ms), '缺少消息轮数或耗时')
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
    && Object.keys(plan).every(k => plan[k] === data.plan[k]), '计划、题库或计分器已变化，请使用原版和原始记录')
  guard(Array.isArray(data.rows) && data.rows.length === rows.length, '记录数不符，未测项目保留 unrun')
  const map = new Map(data.rows.map(r => [key(r), r]))
  const evidence = new Set()
  const judged = rows.map(b => {
    const r = map.get(key(b))
    guard(r && r.id === b.id && r.rep === b.rep, '题号或重复序号有误、重复或缺失 ' + key(b))
    const result = verdict(r, b, cases.get(b.id))
    if (r.status !== 'unrun') {
      guard(!evidence.has(r.evidence), '重复使用证据 ' + r.evidence)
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
// 同一用户轮内比较实际按下次数。参考 0 键的轮次须单独检查，不允许抵消。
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
    bySource:plan.suite === 'mixed' ? group(rows,r => Object.keys(mixed).find(k => mixed[k].includes(r.id))) : undefined, issues:Object.fromEntries(tags),
    failed:failures.map(r => ({key:key(r), reasons:r.reasons, verified:r.verified, completion:r.completion})),
    all:perf(rows.filter(r => r.status !== 'unrun')), passed:perf(rows.filter(r => r.pass))}
}

export function compare(a,b) {
  for (const k of Object.keys(a.plan)) {
    if (k !== 'version') guard(a.plan[k] === b.plan[k], '对照条件不一致 ' + k)
  }
  guard(a.plan.version !== b.plan.version, '请给两组使用不同版本标识')
  guard(a.rows.concat(b.rows).every(r => r.status !== 'unrun'), '对照尚有未测项目')
  guard(![...a.evidence].some(id => b.evidence.has(id)), '两组证据标识重复')
  const gained = [], lost = [], bothA = [], bothB = []
  for (const [i, x] of a.rows.entries()) {
    const y = b.rows[i] // 已按相同计划重新排序
    if (x.pass && y.pass) { bothA.push(x); bothB.push(y) }
    else if (x.pass) lost.push(key(x))
    else if (y.pass) gained.push(key(x))
  }
  return {A:summary(a), B:summary(b), pairedPaths:pairPaths(bothA,bothB), gained, lost, bothPass:bothA.length,
    bothFail:a.rows.length-gained.length-lost.length-bothA.length,
    deltaPP:100*(gained.length-lost.length)/a.rows.length, pairedA:perf(bothA,bothB), pairedB:perf(bothB,bothA)}
}

const fmt = r => r == null ? '待补齐' : r.d ? `${r.n}/${r.d} (${r.pct.toFixed(1)}%)` : '0/0 暂无数据'
function showPerf(title, data) {
  console.log(title + '｜中位数 / P95 [有数据数/样本数]')
  console.log(Object.entries(data).map(([k,v]) => `${k} ${v.n?v.median+'/'+v.p95:'暂无数据'}[${v.n}/${v.total}]`).join('  '))
}
function show(s) {
  const {version, suite, lane, env, repeats} = s.plan, o = s.overall
  console.log(`\n${version}｜${suite} (${lane}) × ${repeats}｜条件 ${env}\n记录 SHA-256 ${s.sha256}`)
  console.log(`已测 ${o.ran}/${o.planned}，未测 ${o.unrun}，通过 ${o.passes}，失败 ${o.failures}`)
  if (o.unrun) console.log('记录不完整，暂不报告总体成功率。下列计数只覆盖已测项。')
  console.log(`设备已核实 ${o.deviceVerified}  模型自评完成 ${o.completion.complete}，部分完成 ${o.completion.partial}，不确定 ${o.completion.uncertain}`)
  console.log(`成功 ${fmt(o.success)}  首次成功 ${fmt(o.first)}  误报完成 ${fmt(o.falseVerified)}  恢复 ${fmt(o.recovered)}  违规 ${o.violations} 次`)
  console.log('分类通过数/计划数（括号中为未测数）')
  console.log(Object.entries(s.byCategory).map(([k,v]) => `${k} ${v.passes}/${v.planned}(${v.unrun})`).join('  '))
  if (s.bySource) for (const [name,o] of Object.entries(s.bySource)) {
    console.log(name,fmt(o.success))
  }
  const p=s.paths
  const percent=x=>x===null?'暂无数据':(x*100).toFixed(2)+'%'
  if(p) {
    console.log('操作题加权成功率',percent(p.weighted),'可计分',p.scored+'/'+p.planned,'｜通过题按键效率',percent(p.efficiency),'覆盖',p.matched+'/'+p.successes)
    console.log('零键题确认通过',p.zeroKey.confirmed+'/'+p.zeroKey.planned,'｜禁止发键的轮次发生按键',p.zeroKey.unexpected.join(' ')||'无记录')
    if(p.shorter.length)console.log('短于参考，复核后可更新基线',p.shorter.join(' '))
    for(const r of p.details)if(r.ran)
      console.log(r.id,r.pass?'通过':'失败','参考',r.ref,'实际',r.actual??'未采集','差',r.delta??'—','效率',percent(r.efficiency))
  }
  if (!o.ran) return
  if (o.failures) console.log('失败标签（可重叠）',s.issues)
  showPerf('全部已测',s.all)
  showPerf('通过',s.passed)
}
function main([cmd,...args]) {
  if (!cmd || cmd === '--help') return console.log(usage)
  if (cmd === 'init' && args.length === 5) return init(...args)
  const json = args.at(-1) === '--json'
  if (json) args.pop()
  guard((cmd === 'score' && args.length === 1) || (cmd === 'compare' && args.length === 2), usage)
  const a = load(args[0])
  const result = cmd === 'score' ? summary(a) : compare(a,load(args[1]))
  const warning = '记录摘要只用于复核变更。请另存原始摘要，自行核对条件和证据，脚本不鉴定真实性。'
  if (json) return console.log(JSON.stringify({warning,...result},null,2))
  console.log(warning)
  if (cmd === 'score') return show(result)
  show(result.A)
  show(result.B)
  const {gained,lost,bothPass,bothFail,deltaPP} = result
  console.log(`\nB−A 成功率差 ${deltaPP.toFixed(2)} 个百分点｜均过 ${bothPass}，均败 ${bothFail}，新增通过 ${gained.length}，退步 ${lost.length}`)
  if (gained.length) console.log('新增通过', gained.join(' '))
  if (lost.length) console.log('退步', lost.join(' '))
  const p=result.pairedPaths
  if(p.n){
    console.log('共同通过且有轨迹的操作题',p.n,'组，B−A 总按键差',p.deltaKeys,'按键效率变化',p.deltaPP.toFixed(2),'个百分点')
    for(const r of p.rows)if(r.delta)console.log(r.id,'参考',r.reference,'A',r.A,'B',r.B,'差',r.delta)
  }
  showPerf('共同通过 A',result.pairedA)
  showPerf('共同通过 B',result.pairedB)
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error('无法计分', error instanceof SyntaxError ? '请检查 JSON 格式' : error.message)
    process.exitCode = 1
  }
}
