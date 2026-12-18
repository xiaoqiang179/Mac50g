type PromptKey = Pick<KeyboardEvent, 'key' | 'keyCode' | 'isComposing' | 'shiftKey' | 'repeat' | 'timeStamp'>

export function createPromptEnterHandler() {
  let composing = false
  let endedAt = -Infinity

  return {
    compositionStart() { composing = true },
    compositionEnd(event: Pick<CompositionEvent, 'timeStamp'>) {
      composing = false
      endedAt = event.timeStamp
    },
    keyUp() { endedAt = -Infinity },
    keyDown(event: PromptKey) {
      // WebKit 可能先发 compositionend，再发同一次选词的 Enter。
      // 松键或其他按键立即解除保护，鼠标选词没有 keyup 时只保留极短窗口。
      const justEnded = Math.abs(event.timeStamp - endedAt) < 50
      endedAt = -Infinity
      if (event.key !== 'Enter' || composing || event.isComposing || event.keyCode === 229 || event.shiftKey)
        return 'native'
      return justEnded || event.repeat ? 'ignore' : 'submit'
    },
  }
}
