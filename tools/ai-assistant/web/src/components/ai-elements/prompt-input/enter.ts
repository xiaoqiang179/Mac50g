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
      // WebKit may send compositionend before the Enter event that accepted the same candidate.
      // Release the guard on keyup or another key. Use a short timeout for mouse selections with no keyup.
      const justEnded = Math.abs(event.timeStamp - endedAt) < 50
      endedAt = -Infinity
      if (event.key !== 'Enter' || composing || event.isComposing || event.keyCode === 229 || event.shiftKey)
        return 'native'
      return justEnded || event.repeat ? 'ignore' : 'submit'
    },
  }
}
