// 保留原命令的 --strict 调用方式，任何序列断言失败都让进程失败。
const args = process.argv.slice(2)
if (args.length && (args.length !== 1 || args[0] !== '--strict')) throw Error('用法：node verify.mjs [--strict]')
await import('./claims.test.mjs')
await import('./sequence.test.mjs')
