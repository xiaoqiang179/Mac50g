<script setup lang="ts">
import { Tool, ToolContent } from '@/components/ai-elements/tool'
import { CollapsibleTrigger } from '@/components/ui/collapsible'
import { CheckCircle2Icon, ChevronDownIcon, Loader2Icon, WrenchIcon, XCircleIcon } from '@lucide/vue'
import { computed } from 'vue'
import type { ToolCallRecord } from '../types'

const props = defineProps<{ tool: ToolCallRecord }>()

const statusIcon = computed(() => {
  if (props.tool.status === 'running')
    return Loader2Icon
  if (props.tool.status === 'error')
    return XCircleIcon
  return CheckCircle2Icon
})

const statusLabel = computed(() => {
  if (props.tool.status === 'running')
    return '执行中'
  if (props.tool.status === 'error')
    return '失败'
  return '完成'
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
          :class="{ 'animate-pulse': tool.status === 'running' }"
        >
          <component :is="statusIcon" class="size-3.5" />
          {{ statusLabel }}
        </span>
        <ChevronDownIcon class="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
      </div>
    </CollapsibleTrigger>
    <ToolContent class="border-t px-3 py-2">
      <pre class="whitespace-pre-wrap break-all font-mono text-xs text-muted-foreground">{{ tool.detail || '(无详情)' }}</pre>
    </ToolContent>
  </Tool>
</template>
