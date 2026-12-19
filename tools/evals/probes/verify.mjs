import { compare, runAll, summarize } from './results.mjs'

const args = process.argv.slice(2)
if (args.length && (args.length !== 1 || args[0] !== '--strict')) throw new Error('用法：node verify.mjs [--strict]')
const strict = args.length > 0
const changes = { fixed: [], regressions: [] }
const print = row => console.log(JSON.stringify(row))
for (const [group, rows] of Object.entries(await runAll())) {
  for (const row of rows) {
    const result = compare(row)
    for (const key of Object.keys(changes)) {
      for (const reason of result[key]) changes[key].push(row.id + '/' + reason)
    }
    if (strict ? result.failures.length : result.regressions.length) process.exitCode = 1
    print(row)
  }
  print(summarize(group, rows))
}
print(changes)
