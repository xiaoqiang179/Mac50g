<script setup lang="ts">
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { BrainIcon, ChevronDownIcon } from '@lucide/vue'

defineProps<{
  reasoning: string
  streaming?: boolean
}>()
</script>

<template>
  <Collapsible :default-open="false" class="group w-full min-w-0">
    <CollapsibleTrigger class="flex h-11 w-full min-w-0 items-center gap-2 text-left text-sm text-muted-foreground" aria-label="展开或收起思考过程">
      <BrainIcon class="size-4 shrink-0" :class="{ 'animate-pulse': streaming }" />
      <span class="shrink-0">思考</span>
      <span aria-hidden="true">·</span>
      <span class="min-w-0 flex-1 truncate">{{ reasoning }}</span>
      <ChevronDownIcon class="size-3.5 shrink-0 transition-transform group-data-[state=open]:rotate-180" />
    </CollapsibleTrigger>
    <CollapsibleContent class="pb-3 pl-6">
      <div class="whitespace-pre-wrap break-words text-sm text-muted-foreground">{{ reasoning }}</div>
    </CollapsibleContent>
  </Collapsible>
</template>
