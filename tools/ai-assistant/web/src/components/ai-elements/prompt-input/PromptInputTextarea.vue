<script setup lang="ts">
import { t } from '@/i18n'
import type { HTMLAttributes } from 'vue'
import { InputGroupTextarea } from '@/components/ui/input-group'
import { cn } from '@/lib/utils'
import { computed } from 'vue'
import { usePromptInput } from './context'
import { createPromptEnterHandler } from './enter'

type PromptInputTextareaProps = InstanceType<typeof InputGroupTextarea>['$props']

interface Props extends /* @vue-ignore */ PromptInputTextareaProps {
  class?: HTMLAttributes['class']
}

const props = defineProps<Props>()

const { textInput, setTextInput, addFiles, files, removeFile } = usePromptInput()
const enter = createPromptEnterHandler()

function handleKeyDown(e: KeyboardEvent) {
  const action = enter.keyDown(e)
  if (action !== 'native') {
    e.preventDefault()
    if (action === 'ignore')
      return

    const textarea = e.currentTarget as HTMLTextAreaElement | null
    const submitButton = textarea?.form?.querySelector('button[type="submit"]') as HTMLButtonElement | null

    if (submitButton?.disabled)
      return

    textarea?.form?.requestSubmit()
  }

  // Remove last attachment on backspace if input is empty
  if (e.key === 'Backspace' && textInput.value === '' && files.value.length > 0) {
    e.preventDefault()

    const lastFile = files.value[files.value.length - 1]
    if (lastFile) {
      removeFile(lastFile.id)
    }
  }
}

function handlePaste(e: ClipboardEvent) {
  const items = e.clipboardData?.items
  if (!items)
    return

  const pastedFiles: File[] = []
  for (const item of Array.from(items)) {
    if (item.kind === 'file') {
      const file = item.getAsFile()
      if (file)
        pastedFiles.push(file)
    }
  }

  if (pastedFiles.length > 0) {
    e.preventDefault()
    addFiles(pastedFiles)
  }
}

const modelValue = computed({
  get: () => textInput.value,
  set: val => setTextInput(val),
})
</script>

<template>
  <InputGroupTextarea
    v-model="modelValue"
    :placeholder="t('prompt')"
    name="message"
    :class="cn('field-sizing-content max-h-48 min-h-16', props.class)"
    v-bind="props"
    @keydown="handleKeyDown"
    @paste="handlePaste"
    @keyup="enter.keyUp"
    @compositionstart="enter.compositionStart"
    @compositionend="enter.compositionEnd"
  />
</template>
