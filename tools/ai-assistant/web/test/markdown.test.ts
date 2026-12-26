import { test } from 'node:test'
import assert from 'node:assert/strict'

import { renderMarkdown } from '../src/markdown.js'

test('render Markdown headings, emphasis, lists, code and tables', () => {
  const html = renderMarkdown([
    '## 结果',
    '',
    '精确值是 **-(7π-22)/7**，命令 `∫`。',
    '',
    '- 第一项',
    '- 第二项',
    '',
    '```text',
    '1 + 1',
    '```',
    '',
    '| 项 | 值 |',
    '| --- | --- |',
    '| a | 1 |',
  ].join('\n'))
  assert.match(html, /<h2>结果<\/h2>/)
  assert.match(html, /<strong>-\(7π-22\)\/7<\/strong>/)
  assert.match(html, /<code>∫<\/code>/)
  assert.match(html, /<ul>\s*<li>第一项<\/li>\s*<li>第二项<\/li>\s*<\/ul>/)
  assert.match(html, /<pre><code class="language-text">1 \+ 1/)
  assert.match(html, /<table>/)
  assert.match(html, /<th>项<\/th>/)
})

test('prevent raw HTML execution in Markdown', () => {
  const html = renderMarkdown('<script>alert(1)</script>\n\n**安全**')
  assert.ok(!html.includes('<script>'))
  assert.match(html, /&lt;script&gt;/)
  assert.match(html, /<strong>安全<\/strong>/)
})

test('preserve single line breaks and stream incomplete fenced code blocks', () => {
  assert.match(renderMarkdown('第一行\n第二行'), /第一行<br>\s*第二行/)
  assert.match(renderMarkdown('```js\nconst a = 1'), /<pre><code class="language-js">const a = 1/)
})

test('block javascript links in Markdown', () => {
  const html = renderMarkdown('[点我](javascript:alert(1))')
  assert.ok(!html.includes('href="javascript:'))
})
