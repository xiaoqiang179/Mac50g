import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { createHandbookLookup, handbookPaths } from '../packages/mac50g-agent/dist/src/handbook.js'

// Opt in with a real ROM and the original local library. Only test fixtures exchange
// visible terms and acknowledgements. Never pass a ROM, snapshot or control endpoint to a lookup.
test('consult the original manuals at three decision points in one running sandbox', async t => {
  assert.ok(process.env.HP50G_ROM && existsSync(process.env.HP50G_ROM), 'Set HP50G_ROM to the 2.15 image')
  assert.ok(existsSync(handbookPaths().dbPath), 'Install the original manual library')
  const dir = mkdtempSync(join(tmpdir(), 'mac50g-explore-'))
  const vector = process.env.MAC50G_SANDBOX_VECTOR === '1'
  const lookup = createHandbookLookup({ mode: vector ? 'auto' : 'text' })
  const scratch = process.env.MAC50G_EVAL_SCRATCH_PATH
  const args = ['test', ...(scratch ? ['--scratch-path', scratch] : []),
    '--no-parallel', '--filter', 'SandboxScreenTests.testExploreRealScreensAndRecoverTheStack']
  const child = spawn('swift', args, {
    cwd: new URL('../../', import.meta.url), stdio: 'inherit',
    env: { ...process.env, MAC50G_SANDBOX_LOOKUP_DIR: dir },
  })
  const exit = once(child, 'exit')
  t.after(async () => {
    // Let XCTest unwind the real helper through its normal teardown on failures as well.
    writeFileSync(join(dir, 'stop'), '')
    try { await exit } finally { rmSync(dir, { force: true, recursive: true }) }
  })

  for (const stage of ['modes', 'editor', 'graph']) {
    const file = join(dir, stage)
    while (!existsSync(file)) {
      assert.ok(child.exitCode === null && child.signalCode === null, 'Missing sandbox lookup at ' + stage)
      await delay(50)
    }
    const terms = readFileSync(file, 'utf8').split('\n')
    const query = stage === 'graph' ? terms[2] : terms[0]
    const result = await lookup({ query })
    assert.equal(result.summary.mode, vector ? 'vector' : 'text')
    assert.equal(result.summary.issues.includes('vector_unavailable'), false)
    const [source] = result.references
    assert.ok(source?.regionPages.length > 0)
    assert.match(source.edition, /^[0-9a-f]{64}$/)
    t.diagnostic([stage, query, result.summary.mode, source.id, source.pdf, 'PDF', source.startPage].join(' '))

    if (stage === 'graph') {
      // TRACE alone can retrieve the matrix operation. Repeat with nearby live labels and require
      // a passage that actually discusses the graphics controls together, regardless of ranking.
      assert.deepEqual(terms, ['ZOOM', '(X,Y)', 'TRACE', 'FCN'])
      let evidence
      for (const labels of [terms.slice(2), terms]) {
        const context = await lookup({ query: labels.join(' ') })
        assert.equal(context.summary.mode, result.summary.mode)
        evidence = context.selection.blocks.find(b => terms.every(term => b.original?.includes(term)))
        if (evidence) {
          t.diagnostic([labels.join(' '), 'matched', evidence.id, evidence.pdf, 'PDF', evidence.startPage].join(' '))
          break
        }
      }
      assert.ok(evidence, 'No cited passage explained the graph controls')
    } else if (stage === 'editor') {
      const region = { block: source.id, page: source.regionPages[0] }
      const page = await lookup(region)
      assert.equal(page.summary.mode, 'reference')
      assert.equal(page.references[0].edition, source.edition)
      assert.ok(page.parts.some(p => p.type === 'text' && p.text.includes(source.id + ' PDF ' + region.page)))
      assert.ok(page.parts.some(p => p.type === 'image' && p.mediaType === 'image/png'))
      const next = await lookup({ block: source.id, adjacent: 'next' })
      assert.notEqual(next.references[0].id, source.id)
      assert.equal(next.references[0].edition, source.edition)
      assert.equal(next.references[0].bookId, source.bookId)
      t.diagnostic('Page region bytes ' + page.summary.imageBytes + ', next passage ' + next.references[0].id)

      // Simulate a missing file in a separate reader without touching the installed media.
      const saved = process.env.MAC50G_ORIGINAL_MEDIA
      process.env.MAC50G_ORIGINAL_MEDIA = join(dir, 'missing')
      const missing = createHandbookLookup({ mode: 'text' })
      if (saved === undefined) delete process.env.MAC50G_ORIGINAL_MEDIA
      else process.env.MAC50G_ORIGINAL_MEDIA = saved
      await missing({ query: source.id })
      const failed = await missing(region)
      assert.deepEqual(failed.summary.issues, ['image_missing'])
      assert.deepEqual(failed.parts.map(part => part.type), ['text'])
      assert.deepEqual(failed.references, page.references)
    }
    writeFileSync(file + '.done', '')
  }
  assert.deepEqual(await exit, [0, null])
})
