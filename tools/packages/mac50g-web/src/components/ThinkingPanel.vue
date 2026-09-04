<script setup lang="ts">
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { BrainIcon, ChevronDownIcon } from '@lucide/vue'

defineProps<{
  reasoning: string
  streaming?: boolean
}>()
</script>

<template>
  <Collapsible :default-open="true" class="mb-3 w-full rounded-md border">
    <CollapsibleTrigger class="flex w-full items-center justify-between gap-3 p-3">
      <div class="flex min-w-0 items-center gap-2">
        <BrainIcon class="size-4 shrink-0 text-muted-foreground" />
        <span class="text-sm font-medium">思考过程</span>
        <span v-if="streaming" class="flex items-center gap-1 text-xs text-muted-foreground">
          <span class="size-1.5 animate-pulse rounded-full bg-muted-foreground" />
          思考中…
        </span>
      </div>
      <ChevronDownIcon class="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
    </CollapsibleTrigger>
    <CollapsibleContent class="border-t px-3 py-2">
      <div class="whitespace-pre-wrap break-words text-xs text-muted-foreground">
        {{ reasoning || '（模型未输出思考过程）' }}
      </div>
    </CollapsibleContent>
  </Collapsible>
</template>
