import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPromptEnterHandler } from '../src/components/ai-elements/prompt-input/enter.js'

const enter = { key: 'Enter', keyCode: 13, isComposing: false, shiftKey: false, repeat: false, timeStamp: 100 }

test('普通回车发送，Shift + 回车换行，长按不重复发送', () => {
  const input = createPromptEnterHandler()
  assert.equal(input.keyDown(enter), 'submit')
  assert.equal(input.keyDown({ ...enter, repeat: true }), 'ignore')
  assert.equal(input.keyDown({ ...enter, shiftKey: true }), 'native')
})

test('选词中的回车交给输入法，包括 WebKit 只报告 229 的情况', () => {
  const input = createPromptEnterHandler()
  assert.equal(input.keyDown({ ...enter, isComposing: true }), 'native')
  input.compositionStart()
  assert.equal(input.keyDown(enter), 'native')
  input.compositionEnd({ timeStamp: 95 })
  assert.equal(input.keyDown({ ...enter, keyCode: 229 }), 'native')
})

test('先结束组词再收到同一回车时不提交，松键后立即可以发送', () => {
  const input = createPromptEnterHandler()
  input.compositionStart()
  input.compositionEnd({ timeStamp: 95 })
  assert.equal(input.keyDown(enter), 'ignore')
  input.keyUp()
  assert.equal(input.keyDown(enter), 'submit')
  input.compositionEnd({ timeStamp: 95 })
  input.keyUp()
  assert.equal(input.keyDown(enter), 'submit')
  input.compositionEnd({ timeStamp: 1 })
  assert.equal(input.keyDown(enter), 'submit')
})
