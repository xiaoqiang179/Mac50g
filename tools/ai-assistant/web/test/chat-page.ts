import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { createServer } from 'vite'

export async function chatPage(context: TestContext) {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  const server = await createServer({
    root, configFile: false, plugins: [vue()], resolve: { alias: { '@': root + 'src' } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true },
  })
  context.after(() => server.close())
  const { default: App } = await server.ssrLoadModule('/src/App.vue')
  const { language } = await server.ssrLoadModule('/src/i18n.ts')
  const writes: string[] = []
  const storage = {
    removeItem: () => {},
    getItem: (key: string) => key === 'mac50g-web-settings' ? '{"sandboxOnly":true,"approvalMode":"automatic"}' : 'test',
    setItem: (_: string, value: string) => writes.push(value),
  }
  const host = Object.assign(new EventTarget(), { mac50gShowRun: () => assert.fail('Unexpected debugger activation') })
  for (const [key, value] of Object.entries({ localStorage: storage, window: host })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    context.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else Reflect.deleteProperty(globalThis, key)
    })
  }

  return { App, language, writes }
}
