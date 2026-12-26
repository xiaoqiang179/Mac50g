import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPromptEnterHandler } from '../src/components/ai-elements/prompt-input/enter.js'

const enter = { key: 'Enter', keyCode: 13, isComposing: false, shiftKey: false, repeat: false, timeStamp: 100 }

test('send on Enter, insert a newline on Shift+Enter and ignore key repeats', () => {
  const input = createPromptEnterHandler()
  assert.equal(input.keyDown(enter), 'submit')
  assert.equal(input.keyDown({ ...enter, repeat: true }), 'ignore')
  assert.equal(input.keyDown({ ...enter, shiftKey: true }), 'native')
})

test('leave candidate selection to the IME even when WebKit reports only key code 229', () => {
  const input = createPromptEnterHandler()
  assert.equal(input.keyDown({ ...enter, isComposing: true }), 'native')
  input.compositionStart()
  assert.equal(input.keyDown(enter), 'native')
  input.compositionEnd({ timeStamp: 95 })
  assert.equal(input.keyDown({ ...enter, keyCode: 229 }), 'native')
})

test('ignore the Enter that ends composition and allow sending immediately after keyup', () => {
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
