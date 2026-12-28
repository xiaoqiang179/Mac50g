<script setup lang="ts">
import { CheckIcon } from '@lucide/vue'
import { computed } from 'vue'
import { evidenceLabel } from '../activity'
import { t } from '../i18n'
import type { Evidence } from '../types'

const props = defineProps<{ evidence: Evidence }>()
const device = computed(() => evidenceLabel(props.evidence))
const sandbox = computed(() => props.evidence.sandbox)
</script>

<template>
  <div class="mt-2 flex flex-col gap-1 rounded-md border bg-card px-3 py-2 text-xs [overflow-wrap:anywhere]">
    <template v-if="sandbox">
      <div class="font-medium">
        {{ t('approvalSandbox') }}{{ sandbox.attempt > 0 ? ' · ' + t('sandboxAttempt', sandbox.attempt) : '' }}
      </div>
      <div class="text-muted-foreground">{{ t('sandboxNoInput') }}</div>
      <div v-if="sandbox.restores || sandbox.restarts" class="text-muted-foreground">
        {{ t('sandboxRecovery', sandbox.restores ?? '—', sandbox.restarts ?? '—') }}
      </div>
    </template>
    <div v-if="device === 'verified'" class="flex items-center gap-1.5 font-medium text-emerald-600 dark:text-emerald-300">
      <CheckIcon class="size-3.5" aria-hidden="true" />
      {{ t(sandbox ? 'sandboxVerified' : 'verified') }}
    </div>
    <div v-else-if="['mismatch', 'partial', 'sequenceUnknown'].includes(device)" class="font-medium text-amber-700 dark:text-amber-300">
      {{ t(device) }}
    </div>
    <div v-else :class="['executionFailed', 'taskRejected'].includes(device) ? 'text-destructive' : 'text-muted-foreground'">
      {{ t(device) }}
    </div>
    <img
      v-if="sandbox?.image"
      class="my-1 w-[262px] max-w-full self-start rounded-sm [image-rendering:pixelated]"
      :src="'data:image/png;base64,' + sandbox.image.data"
      :alt="sandbox.display?.text || t('sandboxLCD')"
    >
    <div v-else-if="sandbox?.display?.text || evidence.displayText" class="whitespace-pre-wrap text-muted-foreground">{{ t('display', sandbox?.display?.text || evidence.displayText) }}</div>
    <div v-if="evidence.stack?.text" class="text-muted-foreground">{{ t('stack', evidence.stack.text) }}</div>
    <div v-if="evidence.stack?.formula" class="text-muted-foreground">{{ t('formula', evidence.stack.formula) }}</div>
    <div v-if="sandbox?.algebraicValue">{{ t('sandboxALG', sandbox.algebraicValue) }}</div>
    <div v-if="sandbox?.evaluation">
      <p>{{ t('sandboxEvalDepth', sandbox.evaluation.depth) }}</p>
      <pre v-if="sandbox.evaluation.body" class="mt-1 max-h-48 overflow-auto font-mono">{{ sandbox.evaluation.body }}</pre>
    </div>
    <div v-if="!sandbox && evidence.prints">{{ t('confirmedPrints', evidence.prints) }}</div>
    <div v-if="sandbox?.printer" class="mt-1 border-t pt-2">
      <div class="text-muted-foreground">{{ t('sandboxPaper', sandbox.printer.bytes) }}</div>
      <div v-if="sandbox.newPrinterBytes !== undefined" class="text-muted-foreground">{{ t('sandboxNewPaper', sandbox.newPrinterBytes) }}</div>
      <pre v-if="sandbox.printer.text" class="mt-1 max-h-48 overflow-auto font-mono text-xs">{{ sandbox.printer.text }}</pre>
    </div>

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
