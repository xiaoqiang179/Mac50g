<script setup lang="ts">
import { Conversation, ConversationContent, ConversationEmptyState, ConversationScrollButton } from '@/components/ai-elements/conversation'
import { Loader } from '@/components/ai-elements/loader'
import { Message, MessageContent } from '@/components/ai-elements/message'
import { PromptInput, PromptInputBody, PromptInputFooter, PromptInputSubmit, PromptInputTextarea } from '@/components/ai-elements/prompt-input'
import { Suggestion } from '@/components/ai-elements/suggestion'
import type { PromptInputMessage } from '@/components/ai-elements/prompt-input'
import { BugIcon, CalculatorIcon, FilePlus2Icon, ImageIcon, ListChecksIcon, RefreshCwIcon, SettingsIcon, XIcon } from '@lucide/vue'
import { useEventListener, usePreferredDark } from '@vueuse/core'
import { computed, reactive, ref, shallowRef, toRefs, watch } from 'vue'
import ConfirmationPanel from './components/ConfirmationPanel.vue'
import EvidencePanel from './components/EvidencePanel.vue'
import ThinkingPanel from './components/ThinkingPanel.vue'
import ToolCallCard from './components/ToolCallCard.vue'
import MarkdownContent from './components/MarkdownContent.vue'
import { calculationSuggestions, feedbackText, language, requestFailure, t, type Feedback } from './i18n'
import { fetchModels, handoffOffer, sandboxAvailable, sendConfirmation, streamHandoff, streamRun, type ApprovalMode, type ModelCatalog } from './stream'
import { applyActivityEvent, completeMessage, finishActivity, finishRun, projectEvidence, requestHistory } from './activity'
import { createCredentialStore, useProviderCredential } from './credential-store'
import { nativeSettingsBridge, PROVIDERS, restoreSettings } from './settings-store'
import type { ChatMessage, Confirmation, HandoffAction, HandoffOffer, HandoffPayload, ProviderName, RunPayload, StreamEvent } from './types'

const suggestions = computed(calculationSuggestions)

const STORAGE_KEY = 'mac50g-web-settings'

const settings = reactive(restoreSettings())
const { model, baseURL, vision } = toRefs(settings)
const catalog = ref<ModelCatalog>()
const models = computed(() => catalog.value?.models ?? [])
const unavailable = computed(() => catalog.value?.unavailable ?? [])
const discovery = shallowRef<{ controller: AbortController; result: Promise<void> }>()
const modelsLoading = computed(() => !!discovery.value)
const modelFailure = ref<Feedback>()
const modelsError = computed(() => feedbackText(modelFailure.value))
const messages = ref<ChatMessage[]>([])
const conversationId = uid()
// Each new conversation starts in manual mode. History and preferences cannot select an execution mode.
const approvalMode = ref<ApprovalMode>('manual')
const hasSandbox = ref(false)
// The ticket belongs to a single completed turn. Never put it in messages, HTML or saved settings.
const offer = ref<(HandoffOffer & { assistantId: string })>()
const delivery = ref<HandoffAction>()
const scope = computed(() => {
  if (delivery.value) return t(delivery.value === 'apply' ? 'handoffReview' : 'handoffDocumentScope')
  if (approvalMode.value === 'sandbox') return t('sandboxScope')
  if (approvalMode.value === 'manual' && hasSandbox.value) return t('manualScope')
  return t('automaticScope')
})
const running = ref(false)
const confirmation = ref<Confirmation>()

async function confirmAction(id: string, approved: boolean) {
  if (confirmation.value?.id !== id) return
  const current = controller
  const signal = approvals?.signal
  // Remove the controls before waiting for the network so a double click cannot answer the same card twice.
  confirmation.value = undefined
  try {
    await sendConfirmation(id, approved, signal)
  }
  catch (error) {
    if (current !== controller || signal?.aborted) return
    runFailure.value = requestFailure(error, 'runFailed')
    current?.abort()
  }
}
const activeAssistantId = ref<string | null>(null)
const status = ref<Feedback>()
const statusText = computed(() => feedbackText(status.value))
const runFailure = ref<Feedback>()
const errorText = computed(() => feedbackText(runFailure.value))
const credentialStore = createCredentialStore()
const settingsBridge = nativeSettingsBridge()
const showRun = typeof window !== 'undefined' && typeof window.mac50gShowRun === 'function' ? window.mac50gShowRun : undefined
const isDark = usePreferredDark()
// The native window supplies the title and controls. Open settings from the composer.
const showSettings = ref(!settingsBridge)
const settingsReady = ref(false)
const { apiKey, loadingCredential, credentialError, selectProvider, readCredential, saveCredential }
  = useProviderCredential(credentialStore)
const settingsBusy = computed(() => !settingsReady.value || loadingCredential.value)
let controller: AbortController | null = null
let approvals: AbortController | undefined

// Switch the endpoint and selection with the credential, before persisting the new provider.
// Reading saved settings bypasses this setter so the original endpoint survives startup.
const selections = new Map<ProviderName, { model: string; baseURL: string }>()
const provider = computed({
  get: () => settings.provider,
  set(name: ProviderName) {
    if (name === settings.provider) return
    selections.set(settings.provider, { model: model.value, baseURL: baseURL.value })
    const previous = selections.get(name)
    Object.assign(settings, { provider: name, model: previous?.model ?? '', baseURL: previous?.baseURL ?? '' })
    void selectProvider(name)
  },
})
const selectedProvider = computed(() => PROVIDERS.find(p => p.value === provider.value))
const submitStatus = computed<'ready' | 'submitted' | 'streaming' | 'error'>(() => {
  if (running.value)
    return 'submitted'
  if (errorText.value)
    return 'error'
  return 'ready'
})

function uid(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`
}

// Use Keychain and UserDefaults in the native window and localStorage in a standalone browser.

async function loadSettings(): Promise<string | undefined> {
  try {
    const saved = await settingsBridge?.read() ?? JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    Object.assign(settings, restoreSettings(saved))
    if (!credentialStore.native && typeof saved?.apiKey === 'string')
      return saved.apiKey
  }
  catch {
    // Ignore malformed local settings.
  }
}

function saveSettings(): void {
  if (settingsBridge) void settingsBridge.write({ ...settings })
  else localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  if (settingsBridge) localStorage.removeItem(STORAGE_KEY)
}

async function prepareCredential(): Promise<string | undefined> {
  if (settingsBusy.value) return
  runFailure.value = undefined
  await readCredential()
  const key = apiKey.value?.trim()
  if (!key) {
    if (!credentialError.value) credentialError.value = 'keyMissing'
    showSettings.value = true
  }
  return key
}

const needsRefresh = computed(() => !catalog.value && !modelFailure.value && !modelsLoading.value && !!apiKey.value?.trim())
const modelNotice = computed(() => {
  if (modelsError.value) return modelsError.value
  if (catalog.value && !models.value.length) return t(unavailable.value.length ? 'modelsUnavailable' : 'modelsEmpty')
  if (catalog.value && model.value && !models.value.includes(model.value)) return t('modelSelectionNotice', model.value)
  if (needsRefresh.value) return t('refreshHint')
})
const modelPlaceholder = computed(() => {
  if (modelsLoading.value) return t('loadingModels')
  if (apiKey.value === '') return t('keyMissing')
  if (catalog.value && model.value && !models.value.includes(model.value)) {
    const item = unavailable.value.find(item => item.id === model.value)
    return item ? `${model.value} · ${t(item.reason === 'unverified' ? 'modelUnverified' : 'modelUnsupported')}`
      : t('unlistedModel', model.value)
  }
  return model.value || t('defaultModel')
})

// A first submission can join a refresh already started by Done or the toolbar.
function refreshModels() {
  if (discovery.value) return discovery.value
  const key = apiKey.value?.trim()
  if (!key) return
  const controller = new AbortController()
  discovery.value = { controller, result: loadModels(key, controller.signal) }
  return discovery.value
}

async function loadModels(key: string, signal: AbortSignal) {
  modelFailure.value = undefined
  try {
    const list = await fetchModels({
      language: language.value,
      provider: provider.value,
      apiKey: key,
      baseURL: baseURL.value.trim() || undefined,
    }, signal)
    if (signal.aborted) return
    catalog.value = list
    // A compatible alias may be missing from the list. Only the user can change the selection.
    if (list.models.length > 0 && !model.value.trim())
      model.value = list.models[0]
  }
  catch (err) {
    if (signal.aborted) return
    catalog.value = undefined
    modelFailure.value = requestFailure(err, 'modelsFailed')
  }
  finally {
    if (!signal.aborted) discovery.value = undefined
  }
}

async function requestModels(): Promise<void> {
  if (await prepareCredential()) await refreshModels()?.result
}

function toggleSettings() {
  showSettings.value = !showSettings.value
  if (!showSettings.value && needsRefresh.value) refreshModels()
}

// Invalidate immediately, but never send partial keys or endpoints while the user edits.
watch([provider, apiKey, baseURL], () => {
  discovery.value?.controller.abort()
  discovery.value = undefined
  catalog.value = undefined
  modelFailure.value = undefined
}, { flush: 'sync' })
watch(settings, () => {
  if (settingsReady.value) saveSettings()
})

function handleEvent(msg: ChatMessage, event: StreamEvent): void {
  switch (event.type) {
    case 'run_started':
      msg.runId = event.runId
      break
    case 'confirmation':
      confirmation.value = event
      break
    case 'status':
      finishActivity(msg.activity)
      status.value = event
      break
    case 'tool_start':
    case 'tool_result':
    case 'reasoning_delta':
      applyActivityEvent(msg.activity, event)
      break
    case 'evidence':
      msg.evidence = projectEvidence(event)
      break
    case 'cancelled':
      msg.stopped = event
      msg.text = msg.text || event.message
      if (event.displayText || event.stack) {
        msg.evidence = {
          displayText: event.displayText,
          stack: event.stack,
          verified: false,
          readBack: Boolean(event.displayText || event.stack?.text || event.stack?.formula),
        }
      }
      break
    case 'done':
      completeMessage(msg, event.result)
      break
    case 'error':
      msg.error = event
      runFailure.value = event
      break
  }
}

async function onSubmit(message: PromptInputMessage): Promise<boolean> {
  const intent = message.text.trim()
  if (!intent || running.value) return false
  offer.value = undefined
  // Do not let a deferred credential read or discovery redirect the submitted draft.
  const mode = approvalMode.value
  const name = provider.value
  const endpoint = baseURL.value
  const enteredKey = apiKey.value
  const includeImage = vision.value
  const key = await prepareCredential()
  if (!key || running.value || name !== provider.value || endpoint !== baseURL.value
    || (enteredKey !== undefined && enteredKey !== apiKey.value)) return false
  if (!model.value.trim()) {
    const pending = discovery.value ?? (!catalog.value ? refreshModels() : undefined)
    if (!pending) return false
    await pending.result
    if (pending.controller.signal.aborted || running.value || !model.value.trim()
      || name !== provider.value || endpoint !== baseURL.value || key !== apiKey.value?.trim()) return false
  }
  else if (needsRefresh.value) refreshModels()
  await sendTurn(intent, {
    conversationId,
    language: language.value,
    intent,
    ...requestHistory(messages.value, !!showRun),
    provider: name,
    apiKey: key,
    model: model.value.trim(),
    baseURL: endpoint.trim() || undefined,
    vision: includeImage,
  }, mode)
  return true
}

async function deliver(assistantId: string, action: HandoffAction) {
  const current = offer.value
  if (running.value || !current || current.assistantId !== assistantId || current[action] !== true) return
  // Consume both choices before any await. Lost responses, cancellation and double clicks cannot replay a transfer.
  offer.value = undefined
  await sendTurn(t(action === 'apply' ? 'handoffApply' : 'handoffDocument'), {
    conversationId, ticket: current.ticket, action, language: language.value, debugLink: !!showRun,
  })
}

async function sendTurn(intent: string, payload: RunPayload | HandoffPayload, mode: ApprovalMode = 'manual') {
  delivery.value = 'action' in payload ? payload.action : undefined
  const localOnly = !!delivery.value
  const msg = reactive<ChatMessage>({ id: uid(), role: 'assistant', text: '', activity: [], localOnly })
  messages.value.push({ id: uid(), role: 'user', text: intent, activity: [], localOnly }, msg)
  running.value = true
  activeAssistantId.value = msg.id
  runFailure.value = undefined
  status.value = { code: delivery.value === 'document' ? 'handoffSaving' : 'connecting', message: '' }
  controller = new AbortController()
  approvals = new AbortController()

  try {
    if ('action' in payload) {
      await streamHandoff(payload, event => handleEvent(msg, event), controller.signal, approvals.signal)
    }
    else {
      let next: HandoffOffer | undefined
      await streamRun(payload, event => {
        handleEvent(msg, event)
        if (event.type === 'done' && event.result.sandbox && !event.result.keys.length)
          next = handoffOffer(event.result.handoff)
      }, controller.signal, { mode, signal: approvals.signal })
      if (next && msg.evidence?.sandbox && !msg.error && !msg.stopped && !approvals.signal.aborted)
        offer.value = { ...next, assistantId: msg.id }
    }
  }
  catch (err) {
    const e = err as Error
    if (e.name === 'AbortError') {
      msg.stopped = { code: 'cancelled', message: t('cancelled') }
      msg.text = msg.text || msg.stopped.message
    }
    else {
      runFailure.value = requestFailure(err, 'runFailed')
      msg.error = runFailure.value
    }
  }
  finally {
    finishRun(msg.activity)
    confirmation.value = undefined
    delivery.value = undefined
    running.value = false
    activeAssistantId.value = null
    status.value = undefined
    controller = null
    approvals = undefined
  }
}

async function cancel(): Promise<void> {
  const current = controller
  // Revoke the page’s authority to respond immediately. Keep the stream open for the host’s cancellation receipt.
  approvals?.abort()
  confirmation.value = undefined
  try {
    await fetch('/api/cancel', { method: 'POST' })
  }
  catch {
    current?.abort()
    return
  }
  window.setTimeout(() => {
    if (controller === current) current?.abort()
  }, 5000)
}

if (settingsBridge) {
  useEventListener(window, 'mac50g-cancel', () => {
    if (running.value) void cancel()
  })
}

function pickSuggestion(text: string): void {
  void onSubmit({ text, files: [] })
}

async function initializeSettings(): Promise<void> {
  const legacyKey = await loadSettings()
  await selectProvider(provider.value, legacyKey)
  saveSettings()
  settingsReady.value = true
  if (!credentialStore.native && needsRefresh.value) refreshModels()
}

void initializeSettings()
void sandboxAvailable().then(available => { hasSandbox.value = available })
</script>

<template>
  <!-- The host sets the root theme at document creation. A standalone browser follows the system. -->
  <div class="flex h-dvh flex-col bg-background text-foreground [overflow-wrap:anywhere]" :class="{ dark: !settingsBridge && isDark }">
    <header v-if="!settingsBridge" class="flex items-center justify-between border-b px-4 py-3">
      <div class="flex items-center gap-2">
        <CalculatorIcon class="size-5 text-foreground" />
        <div>
          <div class="text-sm font-semibold">{{ t('title') }}</div>
          <div class="text-xs text-muted-foreground">{{ t('subtitle') }}</div>
        </div>
      </div>
      <div class="flex items-center gap-3">
        <span v-if="statusText" class="hidden max-w-56 truncate text-xs text-muted-foreground md:block">{{ statusText }}</span>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap hover:bg-secondary"
          :aria-expanded="showSettings"
          @click="toggleSettings"
        >
          <SettingsIcon class="size-3.5" />
          {{ t(showSettings ? 'done' : 'settings') }}
        </button>
      </div>
    </header>

    <section
      v-if="showSettings"
      class="max-h-[40dvh] overflow-y-auto bg-card px-4 py-3"
      :class="settingsBridge ? 'order-1 border-t' : 'border-b'"
      :aria-label="t('modelSettings')"
    >
      <div v-if="settingsBridge" class="mb-2 flex items-center justify-between text-xs font-medium">
        {{ t('modelSettings') }}
        <button class="text-primary hover:underline" @click="toggleSettings">{{ t('done') }}</button>
      </div>
      <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <label class="text-xs">
          <span class="mb-1 block text-muted-foreground">{{ t('provider') }}</span>
          <select v-model="provider" :disabled="settingsBusy" class="h-9 w-full rounded-md border bg-background px-2 text-sm outline-none">
            <option v-for="p in PROVIDERS" :key="p.value" :value="p.value">{{ p.label }}</option>
          </select>
        </label>
        <label class="text-xs">
          <span class="mb-1 block text-muted-foreground">{{ t('key') }}</span>
          <input
            v-model="apiKey" type="password" :disabled="settingsBusy"
            class="h-9 w-full rounded-md border bg-background px-2 text-sm outline-none"
            :placeholder="apiKey === undefined && credentialStore.native ? t('keychain') : 'sk-…'"
            @change="saveCredential"
          >
        </label>
        <label class="col-span-2 text-xs sm:col-span-1">
          <span class="mb-1 block text-muted-foreground">{{ t('baseURL') }}</span>
          <input v-model="baseURL" :disabled="settingsBusy" class="h-9 w-full rounded-md border bg-background px-2 text-sm outline-none" :placeholder="selectedProvider?.placeholder || ''">
        </label>
      </div>
    </section>

    <Conversation :aria-label="t('conversation')" class="min-h-0 flex-1" resize="instant">
      <ConversationContent>
        <ConversationEmptyState v-if="messages.length === 0" class="p-2 sm:p-8">
          <div class="welcome flex flex-col items-center gap-4 py-6 sm:py-12">
            <CalculatorIcon class="size-8 text-muted-foreground" />
            <div class="text-center text-sm text-muted-foreground">
              {{ t('welcome') }}
            </div>
            <div class="suggestions flex flex-wrap justify-center gap-2">
              <Suggestion v-for="s in suggestions" :key="s" :suggestion="s" @click="pickSuggestion(s)" />
            </div>
          </div>
        </ConversationEmptyState>

        <template v-for="msg in messages" :key="msg.id">
          <Message :from="msg.role" :class="{ 'max-w-full sm:max-w-[80%]': msg.role === 'assistant' }">
            <MessageContent :class="msg.role === 'assistant' ? 'w-full min-w-0' : ''">
              <div v-if="msg.activity.length" class="w-full min-w-0">
                <template v-for="entry in msg.activity" :key="entry.id">
                  <ThinkingPanel v-if="entry.type === 'reasoning'" :reasoning="entry.text" :streaming="entry.streaming && running && msg.id === activeAssistantId" />
                  <ToolCallCard v-else-if="entry.type === 'tool'" :tool="entry.tool" />
                  <template v-else>
                    <div v-if="msg.evidence?.answerDelivered" class="mt-2 text-xs font-medium text-muted-foreground">
                      {{ t('modelAnswer') }}
                    </div>
                    <MarkdownContent :source="entry.text" class="py-2" />
                  </template>
                </template>
              </div>
              <template v-if="msg.text && !msg.stopped && !msg.activity.some(entry => entry.type === 'answer')">
                <div v-if="msg.role === 'user'" class="whitespace-pre-wrap text-sm">{{ msg.text }}</div>
                <MarkdownContent v-else :source="msg.text" />
              </template>
              <div v-if="msg.stopped" class="whitespace-pre-wrap text-sm">{{ feedbackText(msg.stopped) }}</div>
              <EvidencePanel v-if="msg.evidence" :evidence="msg.evidence" />
              <div v-if="!running && offer?.assistantId === msg.id" class="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <p v-if="!offer.apply" class="basis-full text-muted-foreground">{{ t('handoffDocumentOnly') }}</p>
                <button
                  v-if="offer.apply" type="button"
                  class="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-medium hover:bg-secondary"
                  :title="t('handoffReview')" @click="deliver(msg.id, 'apply')"
                >
                  <ListChecksIcon class="size-3.5 shrink-0" aria-hidden="true" />
                  {{ t('handoffApply') }}
                </button>
                <button
                  v-if="offer.document" type="button"
                  class="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-medium hover:bg-secondary"
                  :title="t('handoffDocumentScope')" @click="deliver(msg.id, 'document')"
                >
                  <FilePlus2Icon class="size-3.5 shrink-0" aria-hidden="true" />
                  {{ t('handoffDocument') }}
                </button>
              </div>
              <div v-if="msg.error" class="mt-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {{ feedbackText(msg.error) }}
                <details v-if="msg.error.message && msg.error.message !== feedbackText(msg.error)">
                  <summary>{{ t('details') }}</summary>
                  {{ msg.error.message }}
                </details>
              </div>
              <button
                v-if="showRun && msg.role === 'assistant' && msg.runId"
                type="button"
                class="inline-flex h-6 items-center gap-1.5 self-end rounded px-1.5 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground focus-visible:outline-primary"
                @click="showRun(msg.runId)"
              >
                <BugIcon class="size-3.5" aria-hidden="true" />
                {{ t('inspectRun') }}
              </button>
            </MessageContent>
          </Message>
        </template>

        <Message v-if="running" from="assistant">
          <MessageContent>
            <div class="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader :size="16" />
              {{ statusText || t('calculating') }}
            </div>
          </MessageContent>
        </Message>
      </ConversationContent>
      <ConversationScrollButton />
    </Conversation>

    <footer class="order-2 shrink-0 border-t bg-card p-3 sm:p-4">
      <div v-if="(credentialError || errorText) && !running" class="mb-2 flex max-h-[12dvh] items-start gap-1.5 overflow-y-auto text-xs text-destructive">
        <XIcon class="size-3.5" />
        {{ credentialError ? t(credentialError) : errorText }}
      </div>
      <p v-if="modelNotice" role="status" class="mb-2 text-xs" :class="modelsError ? 'text-destructive' : 'text-muted-foreground'">
        {{ modelNotice }}
      </p>
      <details v-if="unavailable.length" class="mb-2 text-xs text-muted-foreground">
        <summary class="cursor-pointer">{{ t('otherModels', unavailable.length) }}</summary>
        <ul class="mt-1 max-h-[16dvh] overflow-y-auto">
          <li v-for="item in unavailable" :key="item.id" class="flex justify-between gap-2 py-0.5">
            <bdi class="min-w-0 text-foreground">{{ item.id }}</bdi>
            <span class="shrink-0">{{ t(item.reason === 'unverified' ? 'modelUnverified' : 'modelUnsupported') }}</span>
          </li>
        </ul>
      </details>
      <ConfirmationPanel v-if="confirmation" :key="confirmation.id" :confirmation="confirmation" @decide="confirmAction" />
      <PromptInput @submit="onSubmit">
        <PromptInputBody>
          <PromptInputTextarea class="max-h-[min(12rem,24dvh)]" :aria-label="t('prompt')" />
        </PromptInputBody>
        <PromptInputFooter class="max-[400px]:flex-wrap">
          <div class="flex min-w-0 items-center gap-1 max-[400px]:basis-full">
            <button
              v-if="settingsBridge"
              type="button"
              class="inline-flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-secondary aria-expanded:bg-secondary"
              :title="t('modelSettings')"
              :aria-label="t('modelSettings')"
              :aria-expanded="showSettings"
              @click="toggleSettings"
            >
              <SettingsIcon class="size-4" />
            </button>
            <select
              v-model="model"
              :aria-label="t('selectModel')"
              class="h-7 min-w-0 max-w-44 truncate rounded-md border bg-background px-1.5 text-xs outline-none max-[400px]:max-w-none max-[400px]:flex-1"
              :disabled="!models.length"
              :title="modelPlaceholder"
            >
              <option v-if="!models.includes(model)" :value="model" disabled>{{ modelPlaceholder }}</option>
              <option v-for="m in models" :key="m" :value="m">{{ m }}</option>
            </select>
            <button
              type="button"
              class="inline-flex size-7 shrink-0 items-center justify-center rounded-md border text-muted-foreground hover:bg-secondary disabled:opacity-40"
              :disabled="settingsBusy || modelsLoading || apiKey === ''"
              :title="t('refresh')"
              :aria-label="t('refresh')"
              @click="requestModels"
            >
              <RefreshCwIcon :class="{ 'animate-spin': modelsLoading }" class="size-3.5" />
            </button>
            <button
              type="button"
              class="inline-flex size-7 shrink-0 items-center justify-center gap-1 rounded-md border text-xs font-medium transition-colors sm:w-auto sm:px-2"
              :class="vision ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-secondary'"
              :aria-pressed="vision"
              :title="t('vision')"
              @click="vision = !vision"
            >
              <ImageIcon class="size-3.5" />
              <span class="sr-only sm:not-sr-only">{{ t('screenshot') }}</span>
            </button>
          </div>
          <select
            v-model="approvalMode"
            autocomplete="off"
            class="mr-auto h-7 shrink-0 rounded-md border px-1.5 text-xs font-medium disabled:cursor-not-allowed"
            :class="approvalMode !== 'manual' ? 'border-primary bg-primary/10 text-primary' : 'bg-background text-foreground'"
            :disabled="running || settingsBusy"
            :aria-label="t('approvalMode')"
            aria-describedby="execution-scope"
            :title="scope"
          >
            <option value="manual">{{ t('approvalManual') }}</option>
            <option value="automatic">{{ t('approvalAutomatic') }}</option>
            <option v-if="hasSandbox" value="sandbox">{{ t('approvalSandbox') }}</option>
          </select>
          <div class="flex shrink-0 items-center gap-1">
            <button
              v-if="running"
              type="button"
              class="inline-flex size-7 items-center justify-center rounded-md border text-muted-foreground hover:bg-secondary"
              :aria-label="t('stop')"
              @click="cancel"
            >
              <XIcon class="size-4" />
            </button>
            <PromptInputSubmit :status="submitStatus" :disabled="running || settingsBusy" />
          </div>
        </PromptInputFooter>
      </PromptInput>
      <p id="execution-scope" :class="delivery || approvalMode !== 'manual' ? 'mt-1.5 text-xs text-muted-foreground' : 'sr-only'">
        {{ scope }}
      </p>
    </footer>
  </div>
</template>
