<script setup lang="ts">
import { t } from '@/i18n'
import { Tool, ToolContent } from '@/components/ai-elements/tool'
import { CollapsibleTrigger } from '@/components/ui/collapsible'
import { ClockIcon, CheckCircle2Icon, ChevronDownIcon, CircleAlertIcon, ListChecksIcon, Loader2Icon, WrenchIcon, XCircleIcon } from '@lucide/vue'
import { computed } from 'vue'
import type { ToolCallRecord } from '../types'
import { toolStatusLabel } from '../tool-summary'

const props = defineProps<{ tool: ToolCallRecord }>()

const statusIcon = computed(() => {
  if (props.tool.status === 'running')
    return Loader2Icon
  if (props.tool.status === 'waiting' || props.tool.status === 'returned') return ClockIcon
  if (['error', 'rejected', 'notSent'].includes(props.tool.status))
    return XCircleIcon
  if (props.tool.status === 'executed' || props.tool.status === 'readback') return ListChecksIcon
  return props.tool.status === 'done' ? CheckCircle2Icon : CircleAlertIcon
})
</script>

<template>
  <Tool :default-open="false" class="mb-0 rounded-none border-0">
    <CollapsibleTrigger class="flex w-full items-center justify-between gap-3 py-3">
      <div class="flex min-w-0 items-center gap-2">
        <WrenchIcon class="size-4 shrink-0 text-muted-foreground" />
        <span class="truncate text-sm text-muted-foreground">{{ tool.title }}</span>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <span
          class="flex items-center gap-1 text-xs text-muted-foreground"
          :class="{
            'animate-pulse': tool.status === 'running',
            'text-destructive': ['error', 'unknown'].includes(tool.status),
            'text-amber-700 dark:text-amber-300': ['partial', 'waiting', 'unfinished', 'returned'].includes(tool.status),
          }"
        >
          <component :is="statusIcon" class="size-3.5" />
          {{ toolStatusLabel(tool.status) }}
        </span>
        <ChevronDownIcon class="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
      </div>
    </CollapsibleTrigger>
    <ToolContent class="border-t px-3 py-2">
      <pre class="max-h-[32dvh] overflow-y-auto whitespace-pre-wrap break-all font-mono text-xs text-muted-foreground">{{ tool.detail || t('noDetails') }}</pre>
    </ToolContent>
  </Tool>
</template>
