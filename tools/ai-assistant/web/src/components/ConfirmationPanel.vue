<script setup lang="ts">
import { computed } from 'vue'
import { t } from '../i18n'
import { reviewSteps } from '../task-review'
import type { Confirmation } from '../types'

const props = defineProps<{ confirmation: Confirmation }>()
const review = computed(() => props.confirmation.kind === 'task' && props.confirmation.actions
  ? reviewSteps(props.confirmation.actions) : undefined)
const emit = defineEmits<{ decide: [id: string, approved: boolean] }>()
</script>

<template>
  <div role="alert" class="mb-3 space-y-2 text-sm">
    <template v-if="confirmation.kind === 'budget'">
      <p class="font-medium">{{ t(`budgetPause.${confirmation.reason}`) }}</p>
      <p class="text-xs">{{ t(confirmation.tokensUnknown ? 'budgetEstimated' : 'budgetUsed', confirmation.calls, confirmation.tokens, Math.ceil(confirmation.elapsedMs / 1000)) }}</p>
      <p class="text-xs text-muted-foreground">{{ t('budgetExtension') }}</p>
      <div class="flex flex-wrap gap-2">
        <button class="rounded-md border px-3 py-2" @click="emit('decide', confirmation.id, false)">{{ t('endTask') }}</button>
        <button class="rounded-md bg-primary px-3 py-2 text-primary-foreground" @click="emit('decide', confirmation.id, true)">
          {{ t('extendBudget') }}
        </button>
      </div>
    </template>
    <template v-else-if="confirmation.kind === 'task'">
      <p class="font-medium" :class="{ 'text-destructive': confirmation.highImpact }">
        {{ t(confirmation.highImpact ? 'confirmImpact' : 'confirmTask') }}
      </p>
      <!-- The request and scope are plain text. Neither can inject an approval button. -->
      <div class="max-h-[30dvh] space-y-2 overflow-y-auto rounded-md border p-2 text-xs" tabindex="0">
        <template v-if="review">
          <div class="font-medium text-muted-foreground">{{ t('taskScope') }}</div>
          <p class="whitespace-pre-wrap">{{ confirmation.scope }}</p>
          <div class="font-medium">{{ t('reviewActions', review.length) }}</div>
          <ol class="list-decimal space-y-2 pl-5">
            <li v-for="(step, index) in review" :key="index">
              <p class="whitespace-pre-wrap">{{ step.action }}</p>
              <p class="mt-0.5 whitespace-pre-wrap font-mono text-muted-foreground">{{ step.keys }}</p>
            </li>
          </ol>
          <details>
            <summary class="cursor-pointer text-muted-foreground">{{ t('reviewOriginal') }}</summary>
            <pre class="whitespace-pre-wrap break-all">{{ JSON.stringify(confirmation.actions, null, 2) }}</pre>
          </details>
        </template>
        <div class="font-medium text-muted-foreground">{{ t('reviewIntent') }}</div>
        <p class="whitespace-pre-wrap">{{ confirmation.intent }}</p>
        <template v-if="!review">
          <div class="font-medium text-muted-foreground">{{ t('taskScope') }}</div>
          <p class="whitespace-pre-wrap">{{ confirmation.scope }}</p>
        </template>
      </div>
      <div class="flex gap-2">
        <button class="rounded-md border px-3 py-2" @click="emit('decide', confirmation.id, false)">{{ t('declineSequence') }}</button>
        <button
          class="rounded-md px-3 py-2 text-primary-foreground"
          :class="confirmation.highImpact ? 'bg-destructive' : 'bg-primary'"
          @click="emit('decide', confirmation.id, true)"
        >{{ t(confirmation.highImpact ? 'approveImpact' : 'approveTask') }}</button>
      </div>
    </template>
    <template v-else-if="confirmation.kind === 'sequence'">
      <p v-if="confirmation.completedSteps" class="font-medium">
        {{ t('confirmAdditional', confirmation.completedSteps) }}
      </p>
      <p class="font-medium">
        {{ t(confirmation.completedSteps ? 'confirmExtraSteps' : 'confirmSequence', confirmation.operations.length, confirmation.prints.length) }}
        <span v-if="confirmation.generations"> · {{ t('confirmGenerations', confirmation.generations.length) }}</span>
      </p>
      <p v-if="confirmation.preservedDepth !== undefined">
        {{ confirmation.preservedDepth === 0 ? t('confirmEmptyStack') : t('confirmPreserved', confirmation.preservedDepth) }}
      </p>
      <p v-if="confirmation.wake">{{ t('confirmWake') }}</p>
      <!-- Render the original request and host-verified list as escaped plain text so content cannot impersonate an approval control. -->
      <div class="max-h-[34dvh] space-y-2 overflow-y-auto rounded-md border p-2 text-xs" tabindex="0">
        <div class="font-medium text-muted-foreground">{{ t('reviewIntent') }}</div>
        <p class="whitespace-pre-wrap">{{ confirmation.intent }}</p>
        <template v-for="(rows, label) in {
          reviewOperations: confirmation.operations, reviewGoals: confirmation.goals,
          reviewPrints: confirmation.prints, reviewGenerations: confirmation.generations,
        }" :key="label">
          <!-- Keep repeated print and creation events separate. Never infer a missing list from an older stream. -->
          <div v-if="rows">
            <div class="mb-1 font-medium text-muted-foreground">
              {{ t(confirmation.completedSteps && label === 'reviewGoals' ? 'reviewFinalGoals' : label) }}
            </div>
            <ol v-if="rows.length" class="list-decimal space-y-1 pl-6 font-mono">
              <li v-for="(row, i) in rows" :key="i" class="whitespace-pre-wrap">{{ row }}</li>
            </ol>
            <p v-else>{{ t('nonePlanned') }}</p>
          </div>
        </template>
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
