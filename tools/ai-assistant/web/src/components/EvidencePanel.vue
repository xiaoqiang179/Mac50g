<script setup lang="ts">
import { CheckIcon } from '@lucide/vue'
import { computed } from 'vue'
import { evidenceLabel } from '../activity'
import { t } from '../i18n'
import type { Evidence } from '../types'

const props = defineProps<{ evidence: Evidence }>()
const device = computed(() => evidenceLabel(props.evidence))
</script>

<template>
  <div class="mt-2 flex flex-col gap-1 rounded-md border bg-card px-3 py-2 text-xs [overflow-wrap:anywhere]">
    <div v-if="device === 'verified'" class="flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-300">
      <CheckIcon class="size-3.5" aria-hidden="true" />
      {{ t('verified') }}
    </div>
    <div v-else-if="['mismatch', 'partial', 'sequenceUnknown', 'taskIncomplete', 'awaitingUser'].includes(device)" class="font-medium text-amber-700 dark:text-amber-300">
      {{ t(device) }}
    </div>
    <div v-else :class="['executionFailed', 'taskRejected'].includes(device) ? 'text-destructive' : 'text-muted-foreground'">
      {{ t(device) }}
    </div>
    <div v-if="evidence.displayText" class="whitespace-pre-wrap text-muted-foreground">{{ t('display', evidence.displayText) }}</div>
    <div v-if="evidence.stack?.text" class="text-muted-foreground">{{ t('stack', evidence.stack.text) }}</div>
    <div v-if="evidence.stack?.formula" class="text-muted-foreground">{{ t('formula', evidence.stack.formula) }}</div>
    <div v-if="evidence.prints">{{ t('confirmedPrints', evidence.prints) }}</div>

    <!-- Older streams may carry a structured model assessment. -->
    <div v-if="evidence.completion" class="mt-1 space-y-1 border-t pt-2">
      <div class="font-medium" :class="{ 'text-amber-700 dark:text-amber-300': evidence.completion !== 'complete' }">
        {{ t(`completion.${evidence.completion}`) }}
      </div>
      <details v-if="evidence.checks?.length">
        <summary class="cursor-pointer text-muted-foreground">{{ t('requirementChecks', evidence.checks.length) }}</summary>
        <ol class="mt-2 list-decimal space-y-2 pl-5">
          <li v-for="(check, index) in evidence.checks" :key="index">
            <p class="whitespace-pre-wrap font-medium">{{ t(`check.${check.status}`) }} · {{ check.requirement }}</p>
            <p class="whitespace-pre-wrap">{{ check.finding }}</p>
            <p v-if="check.evidence.length" class="text-muted-foreground">{{ t('evidenceRefs', check.evidence.join(' · ')) }}</p>
          </li>
        </ol>
      </details>
    </div>
  </div>
</template>
