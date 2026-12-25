import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// 两侧独立测试不能验证落盘格式和真实菜单路由。在同一个临时目录中串起 SDK、记录器和 AppKit。
const dir = mkdtempSync(join(tmpdir(), 'mac50g-debugger-check-'))
try {
  const env = { ...process.env, MAC50G_DEBUGGER_TEST_FIXTURE: dir, MAC50G_AGENT_LOG_DIR: dir }
  env.SDKROOT ||= execFileSync('xcrun', ['--sdk', 'macosx', '--show-sdk-path'], { encoding: 'utf8' }).trim()
  const options = { env, stdio: 'inherit', cwd: new URL('../', import.meta.url) }
  execFileSync(process.execPath, ['--test', 'packages/mac50g-agent/dist/test/trace-integration.test.js'], options)
  execFileSync('swift', ['test', '--package-path', '..', '--no-parallel', '--filter', 'AgentDebuggerRoutingTests',
    ...process.argv.slice(2)], options)
  // 过滤器未选中用例、环境丢失或测试进程提前退出都不能判为通过。
  if (readFileSync(join(dir, 'routing.checked'), 'utf8') !== 'ok') throw Error('调试器入口未完成验证')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
