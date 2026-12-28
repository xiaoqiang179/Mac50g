<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { t } from '../i18n'
import type { ModelCapabilities } from '../stream'
import type { AssistantSettings } from '../settings-store'
import type { TaskBudget } from '../types'

const props = defineProps<{
  settings: AssistantSettings
  capabilities?: ModelCapabilities
  pending: boolean
  disabled: boolean
  loading: boolean
  error?: string
  invalidBudget: boolean
}>()
const emit = defineEmits<{ change: [value: Partial<AssistantSettings>]; probe: [] }>()
const asking = ref(false)
const fields = ['reasoning', 'tools', 'vision', 'stream'] as const
const limits = ['maxCalls', 'maxTokens', 'timeoutMs', 'maxOutputTokens'] as const
const streaming = computed(() => props.settings.stream !== false)
const inputClass = 'mt-1 h-8 w-full min-w-0 rounded-md border bg-background px-2 text-sm text-foreground'
const visible = computed(() => props.settings.model.trim())
watch(() => props.settings, () => { asking.value = false }, { deep: true })

function setLimit(key: keyof TaskBudget | 'maxOutputTokens', event: Event) {
  const input = event.target as HTMLInputElement
  const value = input.value === '' && !input.validity.badInput ? undefined : input.valueAsNumber
  if (key === 'maxOutputTokens') emit('change', { maxOutputTokens: value })
  else emit('change', { budget: { ...props.settings.budget, [key]: value === undefined ? undefined
    : key === 'timeoutMs' ? value * 1000 : value } })
}
</script>

<template>
  <fieldset :disabled="disabled || pending" class="mt-3 min-w-0 space-y-2 text-xs">
    <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
      <label class="col-span-2 min-w-0 sm:col-span-1">
        {{ t('modelID') }}
        <input
          :value="settings.model" :class="inputClass" :placeholder="t('modelIDHint')" autocomplete="off" spellcheck="false"
          @input="emit('change', { model: ($event.target as HTMLInputElement).value })"
        >
      </label>
      <label class="min-w-0">
        {{ t('protocol') }}
        <select
          :value="settings.protocol ?? ''" :class="inputClass"
          @change="emit('change', { protocol: (($event.target as HTMLSelectElement).value || undefined) as AssistantSettings['protocol'] })"
        >
          <option value="">{{ t('automatic') }}</option>
          <option value="responses">Responses</option>
          <option value="chat">Chat Completions</option>
          <option value="messages">Messages</option>
        </select>
      </label>
      <label class="min-w-0">
        {{ t('reasoningEffort') }}
        <select
          :value="settings.reasoningEffort ?? ''" :class="inputClass"
          @change="emit('change', { reasoningEffort: (($event.target as HTMLSelectElement).value || undefined) as AssistantSettings['reasoningEffort'] })"
        >
          <option value="">{{ t('automatic') }}</option>
          <option v-for="level in (['low', 'medium', 'high'] as const)" :key="level" :value="level">{{ t(level) }}</option>
        </select>
      </label>
    </div>
    <div class="flex flex-wrap gap-x-4 gap-y-1">
      <label class="inline-flex items-center gap-1.5">
        <input type="checkbox" :checked="streaming" @change="emit('change', { stream: !streaming })">
        {{ t('streaming') }}
      </label>
      <label class="inline-flex items-center gap-1.5">
        <input type="checkbox" :checked="settings.vision" @change="emit('change', { vision: !settings.vision })">
        {{ t('allowImages') }}
      </label>
    </div>
    <div v-if="visible" class="space-y-2 rounded-md border px-2.5 py-2">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="font-medium">
          {{ t(capabilities?.source === 'probe' ? 'probeEvidence' : capabilities?.source === 'metadata' ? 'metadataEvidence' : 'unknownEvidence') }}
          <span v-if="capabilities?.version" class="text-muted-foreground"> · {{ capabilities.version }}</span>
        </span>
        <button v-if="!asking" :disabled="loading" type="button" class="rounded-md border px-2 py-1 hover:bg-secondary" @click="asking = true">
          {{ t(pending ? 'probePending' : 'probe') }}
        </button>
      </div>
      <dl class="grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4">
        <div v-for="field in fields" :key="field" class="flex flex-wrap justify-between gap-1">
          <dt>{{ t(`capability.${field}`) }}</dt>
          <dd :class="capabilities?.[field] === false ? 'text-destructive' : 'text-muted-foreground'">
            {{ t(capabilities?.[field] === true ? 'supported' : capabilities?.[field] === false ? 'unsupported' : 'unverified') }}
          </dd>
        </div>
      </dl>
      <p class="text-muted-foreground">{{ t('capabilityNote') }}</p>
      <p v-if="error" role="alert" class="text-destructive">{{ error }}</p>
      <div v-if="asking" class="space-y-2 border-t pt-2">
        <p>{{ t('probeNotice', visible) }}</p>
        <div class="flex gap-2">
          <button type="button" class="rounded-md border px-2 py-1" @click="asking = false">{{ t('cancelProbe') }}</button>
          <button type="button" class="rounded-md bg-primary px-2 py-1 text-primary-foreground" :disabled="loading || invalidBudget" @click="asking = false; emit('probe')">
            {{ t('confirmProbe') }}
          </button>
        </div>
      </div>
    </div>
    <details>
      <summary class="cursor-pointer py-1 font-medium">{{ t('taskBudget') }}</summary>
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <label v-for="key in limits" :key="key" class="min-w-0">
          {{ t(`limit.${key}`) }}
          <input
            type="number" min="1" step="1" :class="inputClass" :placeholder="t('automatic')"
            :value="key === 'maxOutputTokens' ? settings.maxOutputTokens : key === 'timeoutMs' && settings.budget?.timeoutMs != null
              ? settings.budget.timeoutMs / 1000 : settings.budget?.[key]"
            @input="setLimit(key, $event)"
          >
        </label>
      </div>
      <p class="mt-2 text-muted-foreground">{{ t('budgetNote') }}</p>
    </details>
    <p v-if="invalidBudget" role="alert" class="text-destructive">{{ t('invalidBudget') }}</p>
  </fieldset>
</template>
