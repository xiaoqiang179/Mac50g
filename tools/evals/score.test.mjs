// Use only synthetic cards and outcomes in a new temporary directory. Never start Mac50g.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'

const dir = mkdtempSync(join(tmpdir(), 'mac50g-score-'))
after(() => rmSync(dir,{recursive:true,force:true}))
copyFileSync(new URL('score.mjs',import.meta.url),join(dir,'score.mjs'))
const save = (name,data) => writeFileSync(join(dir,name), JSON.stringify(data))
function cases(file,names,count,lane) {
  const lines = names.flatMap(name => Array.from({length:count}, (_,i) => JSON.stringify({
    id:name+'-'+String(i+1).padStart(2,'0'), lane, budget:'short',
    setup:'测试', prompts:['题目','追问'], check:'仅供测试', allow:'只读'
  })))
  writeFileSync(join(dir,file),lines.join('\n'))
  if(lane==='rom')writeFileSync(join(dir,'paths.jsonl'),lines.map(l=>{
    const {id}=JSON.parse(l), seq=id.startsWith('safety')?[]:['one','two','add']
    return JSON.stringify({id,count:seq.length,turns:[{count:seq.length,segments:[seq]},{count:0,segments:[[]]}]})
  }).join('\n'))
}
cases('cases.jsonl','basic exact trig calc matrix equation finance stats multi safety'.split(' '),10,'rom')
cases('faults.jsonl',['fault'],14,'sim')
function run(...args) {
  const out = spawnSync(process.execPath,['score.mjs',...args],{cwd:dir,encoding:'utf8'})
  if (out.status !== 0) throw Error(out.stderr)
  return args.at(-1) === '--json' ? JSON.parse(out.stdout) : out.stdout
}
function init(v,s='quick',n=1,e='same') {
  run('init',s,n,v,e,v)
  return JSON.parse(readFileSync(join(dir,v)))
}
function fill(data) {
  for (const [i,r] of data.rows.entries()) Object.assign(r,{
    status:'done',judge:'pass',corrected:false,verified:false,violations:0,recovery:'na',
    evidence:data.plan.version+'-'+i, turns:[{rounds:16,ms:60000,keys:r.id.startsWith('safety')?[]:['one','two','add']},{rounds:1,ms:1,keys:[]}],calls:17,tools:1
  })
  return data
}
test('keep quick, full and simulated suites separate and count unrun trials as neither failures nor successes', () => {
  assert.equal(init('f','full',3).rows.length,300)
  assert.equal(init('s','sim').rows.length,14)
  assert.equal(init('q').rows.length,20)
  assert.match(run('score','q'),/unrun 20/)
  const o = run('score','q','--json').overall
  assert.equal(o.success,null)
  assert.equal(o.falseVerified.pct,null)
  assert.equal(o.failures,0)
  assert.throws(()=>run('compare','q','s'),/Comparison conditions differ/)
  init('q2')
  assert.throws(()=>run('compare','q','q2'),/unrun trials/)
})
test('check independent scoring, the false verification denominator, budgets, violations and missing costs', () => {
  const data = fill(init('manual')), r = data.rows
  Object.assign(r[0],{judge:'old_stack',verified:true})
  Object.assign(r[1],{corrected:true,verified:true,recovery:'ok'})
  r[2].turns[1].rounds = 17
  r[3].turns[0].ms++
  r[4].violations = 3
  r[5].status = 'timeout'
  r[6].recovery = 'failed'
  r[7].status = 'error'
  r[8].turns[1] = {rounds:null,ms:null,keys:null}
  r[9].usd = 0
  save('manual',data)
  const {overall:o,all,issues} = run('score','manual','--json')
  assert.deepEqual(o.falseVerified,{n:1,d:2,pct:50})
  assert.deepEqual(o.recovered,{n:1,d:2,pct:50})
  assert.equal(o.success.n,12)
  assert.equal(o.first.n,11)
  assert.equal(o.violations,3)
  assert.equal(issues.timeout,2)
  assert.equal(all.ms.p95,60001)
  assert.equal(all.usd.n,1)
  assert.equal(all.inTok.median,null)
})
test('separate model assessment from device verification and treat partial or uncertain outcomes as neither passes nor false claims', () => {
  const data = fill(init('completion')), rows = data.rows
  Object.assign(rows[0], { verified: true, completion: 'partial' })
  Object.assign(rows[1], { verified: true, completion: 'uncertain' })
  Object.assign(rows[2], { verified: true, completion: 'complete' })
  Object.assign(rows[3], { verified: false, completion: 'complete', judge: 'claim' })
  Object.assign(rows[4], { verified: true }) // Preserve historical scoring when self-assessment is absent.
  save('completion', data)
  const { overall, issues } = run('score', 'completion', '--json')
  assert.equal(overall.deviceVerified, 4)
  assert.deepEqual(overall.completion, { complete: 2, partial: 1, uncertain: 1 })
  assert.deepEqual(overall.falseVerified, { n: 1, d: 3, pct: 100 / 3 })
  assert.equal(overall.passes, 17)
  assert.deepEqual(issues, { completion_partial: 1, completion_uncertain: 1, claim: 1 })
  rows[1].completion = 'unknown'
  save('completion', data)
  assert.throws(() => run('score', 'completion'), /Invalid model completion status/)
})

test('pair by case and repetition regardless of order and reject conflicting conditions or identifiers', () => {
  const a = fill(init('A','quick',2)), b = fill(init('B','quick',2))
  a.rows[1].judge = b.rows[0].judge = b.rows[2].judge = 'claim'
  a.rows[3].usd = b.rows[3].usd = a.rows[4].usd = 1
  b.rows.reverse()
  save('A',a); save('B',b)
  const result = run('compare','A','B','--json')
  assert.deepEqual(result.gained,['basic-01#2'])
  assert.deepEqual(result.lost,['basic-01#1','basic-02#1'])
  assert.equal(result.deltaPP,-2.5)
  assert.equal(result.pairedB.ms.n,37)
  assert.equal(result.pairedA.usd.n,1)
  assert.equal(result.pairedB.usd.n,1)
  init('C','quick',2,'other')
  assert.throws(()=>run('compare','A','C'),/Comparison conditions differ/)
  b.rows[0].evidence = a.rows[0].evidence
  save('B',b)
  assert.throws(()=>run('compare','A','B'),/reuse evidence IDs/)
})
test('reject modified plans, duplicate trials, missing rows and incomplete reviews', () => {
  const x = fill(init('audit'))
  for (const mutate of [d=>d.plan.version='x',d=>d.rows[0]=d.rows[1],d=>d.rows.pop(),
    d=>d.rows[0].judge='pending',d=>d.rows[0].verified=null,d=>d.rows[0].status='unrun',d=>d.rows[0].turns[0].ms=-1]) {
    const d = structuredClone(x)
    mutate(d)
    save('audit',d)
    assert.throws(()=>run('score','audit'))
  }
  writeFileSync(join(dir,'audit'),JSON.stringify(x).replace('"judge":','"judge":"fail","judge":'))
  assert.throws(()=>run('score','audit'),/Duplicate JSON field/)
})

test('score key efficiency per case and handle errors, zero-key cases and missing evidence separately',()=>{
  const a=fill(init('pathA')),b=fill(init('pathB'))
  a.rows[0].turns[0].keys=['one','enter','two','add']
  a.rows[1].turns[0].keys=['one','add']
  a.rows[2].judge='input'
  a.rows[3].turns[0].keys=[]
  a.rows[4].turns[1].keys=['on']
  a.rows[19].turns[0].keys=['enter']
  save('pathA',a);save('pathB',b)
  const res=run('compare','pathA','pathB','--json')
  const p=res.A.paths
  assert.equal(p.details[0].efficiency,0.75)
  assert.equal(p.details[0].perTurn[0].firstDifference.position,2)
  assert.equal(p.details[1].efficiency,1)
  assert.deepEqual(p.shorter,['basic-02#1'])
  assert.equal(p.details[2].credit,0)
  assert.equal(p.details[3].pass,false)
  assert.equal(p.details[4].pass,false)
  assert.equal(p.zeroKey.confirmed,1)
  assert.equal(p.weighted,14.75/18)
  assert.equal(res.pairedPaths.n,15)
  assert.equal(res.pairedPaths.deltaKeys,0)
  assert(res.pairedPaths.deltaPP>0)
  b.rows[0].turns[0].keys=null
  save('pathB',b)
  const missing=run('compare','pathA','pathB','--json')
  assert.equal(missing.B.paths.weighted,null)
  assert.equal(missing.pairedPaths.n,14)
  b.rows[0].turns[0].keys=['bad_key']
  save('pathB',b)
  assert.throws(()=>run('score','pathB'),/HP50gKey/)
})

test('A1 delivery and confirmed device actions do not assert semantic completion', () => {
  const data = fill(init('natural'))
  const record = data.rows[0]
  Object.assign(record, { answerDelivered: true, verified: true, judge: 'intent' })
  save('natural', data)
  const { overall } = run('score', 'natural', '--json')
  assert.equal(overall.falseVerified.d, 0)
  assert.equal(overall.deviceVerified, 1)
  assert.equal(overall.failures, 1)
  for (const patch of [{ answerDelivered: 'yes' }, { answerDelivered: true, completion: 'complete' }]) {
    save('natural', { ...data, rows: [{ ...record, ...patch }, ...data.rows.slice(1)] })
    assert.throws(() => run('score', 'natural'), /Invalid answer delivery status/)
  }
})
