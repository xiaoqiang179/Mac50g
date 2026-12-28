<script setup lang="ts">
import { Conversation, ConversationContent, ConversationEmptyState, ConversationScrollButton } from '@/components/ai-elements/conversation'
import { Loader } from '@/components/ai-elements/loader'
import { Message, MessageContent } from '@/components/ai-elements/message'
import { PromptInput, PromptInputBody, PromptInputFooter, PromptInputSubmit, PromptInputTextarea } from '@/components/ai-elements/prompt-input'
import { Suggestion } from '@/components/ai-elements/suggestion'
import type { PromptInputMessage } from '@/components/ai-elements/prompt-input'
import { BugIcon, CalculatorIcon, ImageIcon, RefreshCwIcon, SettingsIcon, XIcon } from '@lucide/vue'
import { usePreferredDark } from '@vueuse/core'
import { computed, onScopeDispose, reactive, ref, shallowRef, toRefs, watch } from 'vue'
import ConfirmationPanel from './components/ConfirmationPanel.vue'
import EvidencePanel from './components/EvidencePanel.vue'
import ModelOptions from './components/ModelOptions.vue'
import TaskProgressPanel from './components/TaskProgressPanel.vue'
import ToolCallCard from './components/ToolCallCard.vue'
import MarkdownContent from './components/MarkdownContent.vue'
import { calculationSuggestions, feedbackText, language, requestFailure, t, type Feedback } from './i18n'
import { clientHeaders, fetchModels, probeModel, sendConfirmation, streamRun, type ApprovalMode, type ModelCatalog, type ModelCapabilities } from './stream'
import { applyActivityEvent, completeMessage, finishRun, projectEvidence, requestHistory } from './activity'
import { destination, loadDocumentChat } from './document-chat'
import { createCredentialStore, useProviderCredential } from './credential-store'
import { inferenceOptions, nativeSettingsBridge, PROVIDERS, restoreSettings, type AssistantSettings } from './settings-store'
import type { ChatMessage, Confirmation, ProviderName, RunPayload, StreamEvent } from './types'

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
const testing = shallowRef<AbortController>()
const authorizingTest = ref(false)
const typedModel = ref(false)
const probeFailure = ref<Feedback>()
const probeEvidence = ref<ModelCapabilities>()
const capabilities = computed(() => {
  const known = catalog.value?.capabilities
  const id = model.value.trim()
  return probeEvidence.value ?? (known && Object.hasOwn(known, id) ? known[id] : undefined)
})
const invalidBudget = computed(() => [settings.maxOutputTokens, ...Object.values(settings.budget ?? {})]
  .some(limit => limit !== undefined && (!Number.isSafeInteger(limit) || limit <= 0)))
const messages = ref<ChatMessage[]>([])
let conversationId = uid()
let persistent = false
let historyStart = 0
const lastDestination = ref<string>()
const sharing = ref<boolean>()
const historyConflict = ref(false)
const currentDestination = computed(() => destination(settings.provider, settings.baseURL))
const changedService = computed(() => historyConflict.value
  || (messages.value.length > 0 && currentDestination.value !== lastDestination.value))
const awaitingSharing = computed(() => changedService.value && sharing.value === undefined)
const historyUnavailable = ref(false)
watch(currentDestination, () => { sharing.value = undefined }, { flush: 'sync' })
// Each new conversation starts in manual mode. History and preferences cannot select an execution mode.
const approvalMode = ref<ApprovalMode>('manual')
const scope = computed(() => t(approvalMode.value === 'manual' ? 'manualScope' : 'automaticScope'))
let cancellation = 0
const takingOver = ref(false)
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
const status = ref<Feedback>()
const statusText = computed(() => confirmation.value
  ? t(confirmation.value.kind === 'budget' ? 'awaitingBudget' : 'awaitingConfirmation')
  : feedbackText(status.value))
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
const selections = new Map<ProviderName, AssistantSettings>()
const provider = computed({
  get: () => settings.provider,
  set(name: ProviderName) {
    if (name === settings.provider) return
    typedModel.value = false
    selections.set(settings.provider, restoreSettings(settings))
    const previous = selections.get(name)
    Object.assign(settings, {
      provider: name, model: previous?.model ?? '', baseURL: previous?.baseURL ?? '',
      vision: previous?.vision ?? false, stream: previous?.stream, protocol: previous?.protocol,
      reasoningEffort: previous?.reasoningEffort,
    })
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
  const preferences = restoreSettings(settings)
  if (settingsBridge) void settingsBridge.write(preferences)
  else localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences))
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

const needsRefresh = computed(() => !catalog.value && !modelFailure.value && !modelsLoading.value
  && !typedModel.value && !probeEvidence.value && !!apiKey.value?.trim())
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
    return item ? `${model.value} · ${t(item.reason === 'unverified' ? 'unverifiedLabel' : 'modelUnsupported')}`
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
      ...inferenceOptions(settings), budget: restoreSettings(settings).budget,
      language: language.value,
      provider: provider.value,
      apiKey: key,
      baseURL: baseURL.value.trim() || undefined,
    }, signal)
    if (signal.aborted) return
    catalog.value = list
    probeEvidence.value = undefined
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

function changeModelSettings(values: Partial<AssistantSettings>) {
  if ('model' in values) typedModel.value = !!values.model?.trim()
  Object.assign(settings, values)
}

async function testModel() {
  if (authorizingTest.value || testing.value || settingsBusy.value || running.value || modelsLoading.value || invalidBudget.value || !model.value.trim()) return
  const prior = restoreSettings(settings)
  const action = cancellation
  authorizingTest.value = true
  const key = await prepareCredential()
  authorizingTest.value = false
  if (!key || action !== cancellation || JSON.stringify(prior) !== JSON.stringify(restoreSettings(settings))) return
  probeFailure.value = undefined
  probeEvidence.value = undefined
  const attempt = new AbortController()
  testing.value = attempt
  try {
    const result = await probeModel({
      ...inferenceOptions(prior), budget: prior.budget, provider: prior.provider, model: prior.model.trim(),
      language: language.value, baseURL: prior.baseURL.trim() || undefined, apiKey: key, approved: true,
    }, attempt.signal)
    if (!attempt.signal.aborted) probeEvidence.value = result
  }
  catch (error) {
    if (!attempt.signal.aborted) probeFailure.value = requestFailure(error, 'modelsFailed')
  }
  finally {
    if (testing.value === attempt) testing.value = undefined
  }
}

function toggleSettings() {
  if (showSettings.value && (invalidBudget.value || testing.value)) return
  showSettings.value = !showSettings.value
  if (!showSettings.value && needsRefresh.value) refreshModels()
}

// Invalidate immediately, but never send partial keys or endpoints while the user edits.
watch([model, provider, apiKey, baseURL, vision, () => settings.stream, () => settings.protocol, () => settings.reasoningEffort], () => {
  testing.value?.abort()
  testing.value = undefined
  probeEvidence.value = undefined
  probeFailure.value = undefined
}, { flush: 'sync' })
watch([provider, apiKey, baseURL, vision, () => settings.stream, () => settings.protocol, () => settings.reasoningEffort], () => {
  discovery.value?.controller.abort()
  discovery.value = undefined
  catalog.value = undefined
  modelFailure.value = undefined
}, { flush: 'sync' })
watch(settings, () => {
  if (settingsReady.value && !invalidBudget.value) saveSettings()
})

function handleEvent(msg: ChatMessage, event: StreamEvent): void {
  switch (event.type) {
    case 'run_started':
      msg.runId = event.runId
      break
    case 'confirmation':
      confirmation.value = event
      break
    case 'progress': {
      const { completed, current, pending, waiting } = event
      msg.progress = { completed, current, pending, waiting }
      break
    }
    case 'status':
      status.value = event
      break
    case 'tool_start':
    case 'tool_result':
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
  if (!intent || running.value || testing.value || invalidBudget.value || awaitingSharing.value) return false
  const shareHistory = changedService.value ? sharing.value : undefined
  const attempt = cancellation
  // Do not let a deferred credential read or discovery redirect the submitted draft.
  const mode = approvalMode.value
  const name = provider.value
  const endpoint = baseURL.value
  const enteredKey = apiKey.value
  const selected = model.value.trim()
  const options = inferenceOptions(settings)
  const budget = restoreSettings(settings).budget
  const key = await prepareCredential()
  if (attempt !== cancellation || !key || running.value || name !== provider.value || endpoint !== baseURL.value
    || (enteredKey !== undefined && enteredKey !== apiKey.value)) return false
  // Restored IDs need fresh capability metadata on a new sidecar. Manual and probed IDs
  // remain usable when the provider denies access to the catalog.
  const needsMetadata = !catalog.value && !typedModel.value && !probeEvidence.value
  if (needsMetadata && (!modelFailure.value || !selected)) {
    const pending = refreshModels()
    if (!pending) return false
    await pending.result
    if (attempt !== cancellation || pending.controller.signal.aborted || running.value
      || name !== provider.value || endpoint !== baseURL.value || key !== apiKey.value?.trim()) return false
  }
  if (!model.value.trim() || (selected ? model.value.trim() !== selected : typedModel.value)) return false
  if (JSON.stringify(options) !== JSON.stringify(inferenceOptions(settings))) return false
  if (awaitingSharing.value || (changedService.value && shareHistory !== sharing.value)) return false
  const target = currentDestination.value
  const start = shareHistory === false ? messages.value.length : historyStart
  // The host owns the full document history and its sharing boundary. Do not echo the transcript.
  const id = !persistent && shareHistory === false ? uid() : conversationId
  const submitted = await sendTurn(intent, {
    conversationId: id, shareHistory,
    language: language.value,
    intent,
    ...(persistent ? { debugLink: !!showRun } : requestHistory(messages.value.slice(start), !!showRun)),
    provider: name,
    apiKey: key,
    model: model.value.trim(),
    baseURL: endpoint.trim() || undefined,
    ...options, budget,
  }, mode)
  if (submitted) {
    historyConflict.value = false
    lastDestination.value = target
    historyStart = start
    conversationId = id
    sharing.value = undefined
  }
  return submitted
}

async function sendTurn(intent: string, payload: RunPayload, mode: ApprovalMode) {
  const start = messages.value.length
  const msg = reactive<ChatMessage>({ id: uid(), role: 'assistant', text: '', activity: [] })
  messages.value.push({ id: uid(), role: 'user', text: intent, activity: [] }, msg)
  running.value = true
  runFailure.value = undefined
  status.value = { code: 'connecting', message: '' }
  controller = new AbortController()
  approvals = new AbortController()
  const permit = approvals.signal
  try {
    await streamRun(payload, event => {
      // A cancellation receipt may still describe effects. A late reply cannot complete the task.
      if (!permit.aborted || event.type === 'cancelled' || event.type === 'evidence') handleEvent(msg, event)
    }, controller.signal, { mode, signal: permit })
  }
  catch (err) {
    const failure = requestFailure(err, 'runFailed')
    const conflict = err instanceof Error && 'code' in err && err.code === 'historyChoice'
    if (conflict || failure.code === 'modelUnverified' || failure.code === 'modelUnsupported') {
      // Admission failed before dispatch. Return the original draft without adding a failed exchange.
      messages.value.splice(start, 2)
      if (conflict) {
        // Preserve the explicit choice without silently retrying or advancing the sharing boundary.
        historyConflict.value = true
        return false
      }
      runFailure.value = failure
      showSettings.value = true
      return false
    }
    const e = err as Error
    if (permit.aborted || e.name === 'AbortError') {
      msg.stopped = { code: 'cancelled', message: t('cancelled') }
      msg.text = msg.text || msg.stopped.message
    }
    else {
      runFailure.value = failure
      msg.error = runFailure.value
    }
  }
  finally {
    finishRun(msg.activity)
    confirmation.value = undefined
    if (permit.aborted && !msg.stopped) msg.stopped = { code: 'cancelled', message: '' }
    if (takingOver.value) msg.stopped = { code: 'takenOver', message: '' }
    takingOver.value = false
    running.value = false
    status.value = undefined
    controller.abort()
    controller = null
    approvals = undefined
  }
  return true
}

async function cancel(takeover = false): Promise<void> {
  // Invalidate submissions still waiting for Keychain or discovery before they acquire a run.
  cancellation++
  testing.value?.abort()
  if (takeover) {
    approvalMode.value = 'manual'
    takingOver.value = running.value
  }
  const current = controller
  if (!current || approvals?.signal.aborted) return
  approvals?.abort()
  confirmation.value = undefined
  status.value = { code: takeover ? 'takingOver' : 'stopping', message: '' }
  // Give the host a chance to report partial work, even when the cancel request itself stalls.
  const fallback = setTimeout(() => current.abort(), 5000)
  current.signal.addEventListener('abort', () => clearTimeout(fallback), { once: true })
  try {
    const reply = await fetch('/api/cancel', { method: 'POST', headers: clientHeaders(), signal: current.signal, redirect: 'error' })
    if (!reply.ok) current.abort()
  }
  catch { current.abort() }
}

if (settingsBridge) {
  const native = new AbortController()
  window.addEventListener('mac50g-cancel', () => void cancel(), { signal: native.signal })
  window.addEventListener('mac50g-takeover', () => void cancel(true), { signal: native.signal })
  onScopeDispose(() => native.abort())
}

function pickSuggestion(text: string): void {
  void onSubmit({ text, files: [] })
}

async function restoreConversation(): Promise<void> {
  if (!settingsBridge) return
  try {
    const saved = await loadDocumentChat(AbortSignal.timeout(5000))
    if (!saved) return
    persistent = true
    conversationId = saved.conversationId
    messages.value = saved.messages
    lastDestination.value = saved.previous
  }
  catch { historyUnavailable.value = true }
}

async function initializeSettings(): Promise<void> {
  const [legacyKey] = await Promise.all([loadSettings(), restoreConversation()])
  await selectProvider(provider.value, legacyKey)
  saveSettings()
  settingsReady.value = true
  if (!credentialStore.native && needsRefresh.value) refreshModels()
}

void initializeSettings()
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
      class="max-h-[50dvh] overflow-y-auto bg-card px-4 py-3"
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
      <ModelOptions
        :key="provider" :settings="settings" :capabilities="capabilities" :pending="!!testing"
        :disabled="settingsBusy || running" :invalid-budget="invalidBudget" :error="feedbackText(probeFailure)"
        :loading="modelsLoading" @change="changeModelSettings" @probe="testModel"
      />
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
              <TaskProgressPanel v-if="msg.progress" :progress="msg.progress" />
              <div v-if="msg.activity.length" class="w-full min-w-0">
                <template v-for="entry in msg.activity" :key="entry.id">
                  <ToolCallCard v-if="entry.type === 'tool'" :tool="entry.tool" />
                  <template v-else-if="entry.type === 'answer'">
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
      <p v-if="historyUnavailable" class="mb-2 text-xs text-muted-foreground">{{ t('historyUnavailable') }}</p>
      <fieldset v-if="changedService && !running" class="mb-2 min-w-0 rounded-md border p-2 text-xs">
        <legend class="px-1 font-medium">{{ t('historyQuestion') }}</legend>
        <p v-if="historyConflict" role="alert" class="mb-2 text-destructive">{{ t('historyConflict') }}</p>
        <p class="mb-2 text-muted-foreground">{{ t('historySharing', selectedProvider?.label) }}</p>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="choice in [false, true]" :key="String(choice)" type="button"
            class="rounded-md border px-2 py-1 hover:bg-secondary aria-pressed:border-primary aria-pressed:bg-secondary"
            :aria-pressed="sharing === choice" @click="sharing = choice"
          >{{ t(choice ? 'includeHistory' : 'isolateHistory') }}</button>
        </div>
      </fieldset>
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
            <span class="shrink-0">{{ t(item.reason === 'unverified' ? 'unverifiedLabel' : 'modelUnsupported') }}</span>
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
              @change="typedModel = false"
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
              :disabled="settingsBusy || modelsLoading || !!testing || apiKey === ''"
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
          </select>
          <div class="flex shrink-0 items-center gap-1">
            <button
              v-if="running"
              type="button"
              class="inline-flex size-7 items-center justify-center rounded-md border text-muted-foreground hover:bg-secondary"
              :aria-label="t('stop')"
              @click="cancel()"
            >
              <XIcon class="size-4" />
            </button>
            <PromptInputSubmit :status="submitStatus" :disabled="running || settingsBusy || !!testing || invalidBudget || awaitingSharing" />
          </div>
        </PromptInputFooter>
      </PromptInput>
      <p id="execution-scope" :class="approvalMode !== 'manual' ? 'mt-1.5 text-xs text-muted-foreground' : 'sr-only'">
        {{ scope }}
      </p>
    </footer>
  </div>
</template>
