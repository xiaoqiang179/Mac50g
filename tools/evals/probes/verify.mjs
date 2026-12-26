// Keep --strict for compatibility. Any failed sequence assertion must fail the process.
const args = process.argv.slice(2)
if (args.length && (args.length !== 1 || args[0] !== '--strict')) throw Error('Usage: node verify.mjs [--strict]')
await import('./claims.test.mjs')
await import('./sequence.test.mjs')
