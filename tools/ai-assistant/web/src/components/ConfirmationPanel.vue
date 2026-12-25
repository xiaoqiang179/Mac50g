<script setup lang="ts">
import { t } from '../i18n'
import type { Confirmation } from '../types'

defineProps<{ confirmation: Confirmation }>()
const emit = defineEmits<{ decide: [id: string, approved: boolean] }>()
</script>

<template>
  <div role="alert" class="mb-3 space-y-2 text-sm">
    <template v-if="confirmation.kind === 'sequence'">
      <p class="font-medium">{{ t('confirmSequence', confirmation.operations.length, confirmation.prints.length) }}</p>
      <p v-if="confirmation.wake">{{ t('confirmWake') }}</p>
      <!-- 只展示原文和本机核出的完整列表。按纯文本转义，不能让内容伪装成可点击的批准入口。 -->
      <div class="max-h-[34dvh] space-y-2 overflow-y-auto rounded-md border p-2 text-xs" tabindex="0">
        <div class="font-medium text-muted-foreground">{{ t('reviewIntent') }}</div>
        <p class="whitespace-pre-wrap">{{ confirmation.intent }}</p>
        <div v-for="(rows, label) in { reviewOperations: confirmation.operations, reviewGoals: confirmation.goals, reviewPrints: confirmation.prints }" :key="label">
          <div class="mb-1 font-medium text-muted-foreground">{{ t(label) }}</div>
          <ol v-if="rows.length" class="list-decimal space-y-1 pl-6 font-mono">
            <li v-for="(row, i) in rows" :key="i" class="whitespace-pre-wrap">{{ row }}</li>
          </ol>
          <p v-else>{{ t('nonePlanned') }}</p>
        </div>
      </div>
      <div class="flex gap-2">
        <button class="rounded-md border px-3 py-2" @click="emit('decide', confirmation.id, false)">{{ t('declineSequence') }}</button>
        <button class="rounded-md bg-primary px-3 py-2 text-primary-foreground" @click="emit('decide', confirmation.id, true)">{{ t('approveSequence') }}</button>
      </div>
    </template>
    <template v-else>
      <p class="break-words">{{ t('confirmClear', confirmation.depth, confirmation.preview.join(' · ')) }}</p>
      <div class="flex gap-2">
        <button class="rounded-md border px-3 py-2" @click="emit('decide', confirmation.id, false)">{{ t('declineClear') }}</button>
        <button class="rounded-md bg-destructive px-3 py-2 text-destructive-foreground" @click="emit('decide', confirmation.id, true)">{{ t('approveClear') }}</button>
      </div>
    </template>
  </div>
</template>
