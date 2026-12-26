import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// Share a temporary directory across the SDK, recorder and AppKit to verify the file format and actual menu routing.
const dir = mkdtempSync(join(tmpdir(), 'mac50g-debugger-check-'))
try {
  const env = { ...process.env, MAC50G_DEBUGGER_TEST_FIXTURE: dir, MAC50G_AGENT_LOG_DIR: dir }
  env.SDKROOT ||= execFileSync('xcrun', ['--sdk', 'macosx', '--show-sdk-path'], { encoding: 'utf8' }).trim()
  const options = { env, stdio: 'inherit', cwd: new URL('../', import.meta.url) }
  execFileSync(process.execPath, ['--test', 'packages/mac50g-agent/dist/test/trace-integration.test.js'], options)
  execFileSync('swift', ['test', '--package-path', '..', '--no-parallel', '--filter', 'AgentDebuggerRoutingTests',
    ...process.argv.slice(2)], options)
  // Require a marker so a skipped test, missing environment or early process exit cannot count as a pass.
  if (readFileSync(join(dir, 'routing.checked'), 'utf8') !== 'ok') throw Error('Debugger routing verification did not finish')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
