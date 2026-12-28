<script setup lang="ts">
import { CheckIcon, CircleIcon, ClockIcon, PlayIcon } from '@lucide/vue'
import { t } from '../i18n'
import type { TaskProgress } from '../types'

defineProps<{ progress: TaskProgress }>()
</script>

<template>
  <div class="mb-2 space-y-1 rounded-md border px-3 py-2 text-xs" role="status" :aria-label="t('taskProgress')">
    <div v-for="(text, index) in progress.completed" :key="'completed-' + index" class="flex gap-1.5 text-muted-foreground">
      <CheckIcon class="size-3.5 shrink-0" :aria-label="t('progressCompleted')" />{{ text }}
    </div>
    <div v-if="progress.current" class="flex gap-1.5 font-medium">
      <PlayIcon class="size-3.5 shrink-0" :aria-label="t('progressCurrent')" />{{ progress.current }}
    </div>
    <div v-if="progress.waiting" class="flex gap-1.5 text-amber-700 dark:text-amber-300">
      <ClockIcon class="size-3.5 shrink-0" :aria-label="t('progressWaiting')" />{{ progress.waiting }}
    </div>
    <div v-for="(text, index) in progress.pending" :key="'pending-' + index" class="flex gap-1.5 text-muted-foreground">
      <CircleIcon class="size-3.5 shrink-0" :aria-label="t('progressPending')" />{{ text }}
    </div>
  </div>
</template>
