<script setup lang="ts">
import { Conversation, ConversationContent, ConversationEmptyState, ConversationScrollButton } from '@/components/ai-elements/conversation'
import { Loader } from '@/components/ai-elements/loader'
import { Message, MessageContent } from '@/components/ai-elements/message'
import { PromptInput, PromptInputBody, PromptInputFooter, PromptInputSubmit, PromptInputTextarea } from '@/components/ai-elements/prompt-input'
import { Suggestion } from '@/components/ai-elements/suggestion'
import type { PromptInputMessage } from '@/components/ai-elements/prompt-input'
import { BrainIcon, CalculatorIcon, CheckIcon, ImageIcon, RefreshCwIcon, Settings2Icon, XIcon } from '@lucide/vue'
import { computed, ref, watch } from 'vue'
import ThinkingPanel from './components/ThinkingPanel.vue'
import ToolCallCard from './components/ToolCallCard.vue'
import MarkdownContent from './components/MarkdownContent.vue'
import { fetchModels, streamRun } from './stream'
import { applyActivityEvent, finishActivity } from './activity'
import { createCredentialStore, useProviderCredential } from './credential-store'
import { nativeSettingsBridge, type AssistantSettings } from './settings-store'
import type { ChatMessage, ProviderName, RunPayload, StreamEvent } from './types'

const PROVIDERS: { value: ProviderName; label: string; placeholder: string }[] = [
  { value: 'deepseek', label: 'DeepSeek', placeholder: 'https://api.deepseek.com' },
  { value: 'openai', label: 'OpenAI', placeholder: '' },
  { value: 'claude', label: 'Claude', placeholder: '' },
]

const SUGGESTIONS = ['计算 12 × 34', '计算 sin(π/2)', '计算 √169', '计算 2 的 10 次方']

const STORAGE_KEY = 'mac50g-web-settings'

const provider = ref<ProviderName>('deepseek')
const model = ref('')
const baseURL = ref('')
const thinking = ref(false)
const vision = ref(false)
const showSettings = ref(true)
const models = ref<string[]>([])
const modelsLoading = ref(false)
const modelsError = ref('')
const messages = ref<ChatMessage[]>([])
const running = ref(false)
const activeAssistantId = ref<string | null>(null)
const statusText = ref('')
const errorText = ref('')
const credentialStore = createCredentialStore()
const settingsBridge = nativeSettingsBridge()
const settingsReady = ref(false)
const { apiKey, loadingCredential, credentialError, selectProvider, readCredential, saveCredential }
  = useProviderCredential(credentialStore)
const settingsBusy = computed(() => !settingsReady.value || loadingCredential.value)
let controller: AbortController | null = null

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

// ---- 持久化：原生窗口使用 Keychain/UserDefaults，普通浏览器使用 localStorage ----

async function loadSettings(): Promise<string | undefined> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const local = raw ? JSON.parse(raw) as AssistantSettings : undefined
    const s = await settingsBridge?.read() ?? local
    if (!s) return
    if (s.provider && PROVIDERS.some(p => p.value === s.provider))
      provider.value = s.provider
    if (typeof s.model === 'string')
      model.value = s.model
    if (typeof s.baseURL === 'string')
      baseURL.value = s.baseURL
    if (typeof s.thinking === 'boolean')
      thinking.value = s.thinking
    if (typeof s.vision === 'boolean')
      vision.value = s.vision
    if (!credentialStore.native && typeof s.apiKey === 'string')
      return s.apiKey
  }
  catch {
    // 忽略损坏的本地配置
  }
}

function saveSettings(): void {
  const settings: AssistantSettings = {
    provider: provider.value,
    model: model.value,
    baseURL: baseURL.value,
    thinking: thinking.value,
    vision: vision.value,
  }
  if (settingsBridge) void settingsBridge.write(settings)
  else localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  if (settingsBridge) localStorage.removeItem(STORAGE_KEY)
}

async function prepareCredential(): Promise<string | undefined> {
  if (settingsBusy.value) return
  errorText.value = ''
  await readCredential()
  const key = apiKey.value?.trim()
  if (!key) {
    if (!credentialError.value) credentialError.value = '请先填写 API Key'
    showSettings.value = true
  }
  return key
}

// ---- 模型列表：从 provider 的 /models 接口拉取 ----

const modelPlaceholder = computed(() => {
  if (modelsLoading.value) return '加载模型…'
  if (modelsError.value) return modelsError.value
  if (apiKey.value === '') return '先填 API Key'
  return model.value || '默认模型'
})

let modelsGeneration = 0
let modelsTimer: ReturnType<typeof setTimeout> | undefined
async function refreshModels(): Promise<void> {
  clearTimeout(modelsTimer)
  const key = apiKey.value?.trim()
  if (!key) return
  const generation = ++modelsGeneration
  modelsLoading.value = true
  modelsError.value = ''
  try {
    const list = await fetchModels({
      provider: provider.value,
      apiKey: key,
      baseURL: baseURL.value.trim() || undefined,
    })
    if (generation !== modelsGeneration) return
    models.value = list
    if (list.length > 0 && !list.includes(model.value))
      model.value = list[0]
  }
  catch (err) {
    if (generation !== modelsGeneration) return
    models.value = []
    modelsError.value = err instanceof Error ? err.message : String(err)
  }
  finally {
    if (generation === modelsGeneration) modelsLoading.value = false
  }
}

async function requestModels(): Promise<void> {
  if (await prepareCredential()) await refreshModels()
}

watch([provider, apiKey, baseURL], () => {
  clearTimeout(modelsTimer)
  modelsGeneration++
  modelsLoading.value = false
  models.value = []
  modelsError.value = ''
  if (apiKey.value?.trim()) modelsTimer = setTimeout(refreshModels, 400)
})
watch([provider, model, baseURL, thinking, vision], () => {
  if (settingsReady.value) saveSettings()
})
watch(provider, () => {
  if (!settingsReady.value) return
  model.value = ''
  void selectProvider(provider.value)
})

function handleEvent(assistantId: string, event: StreamEvent): void {
  const msg = messages.value.find(m => m.id === assistantId)
  if (!msg)
    return

  switch (event.type) {
    case 'status':
      finishActivity(msg.activity)
      statusText.value = event.message
      break
    case 'tool_start':
    case 'tool_result':
    case 'reasoning_delta':
      applyActivityEvent(msg.activity, event)
      break
    case 'answer_delta':
      applyActivityEvent(msg.activity, event)
      msg.text += event.text
      break
    case 'evidence':
      msg.evidence = {
        displayText: event.displayText,
        stack: event.stack,
        verified: event.verified,
        readBack: event.readBack,
        mismatch: event.mismatch,
      }
      break
    case 'answer_reset':
      msg.text = ''
      break
    case 'cancelled':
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
      finishActivity(msg.activity)
      if (!msg.text && event.result.answer)
        applyActivityEvent(msg.activity, { type: 'answer_delta', text: event.result.answer })
      msg.text = msg.text || event.result.answer
      msg.evidence = {
        displayText: event.result.displayText,
        stack: event.result.stack,
        verified: event.result.verified,
        readBack: event.result.readBack,
        mismatch: event.result.mismatch,
      }
      break
    case 'error':
      msg.error = event.message
      errorText.value = event.message
      break
  }
}

async function onSubmit(message: PromptInputMessage): Promise<boolean> {
  const intent = message.text.trim()
  if (!intent || running.value) return false
  const key = await prepareCredential()
  if (!key) return false

  messages.value.push({ id: uid(), role: 'user', text: intent, activity: [] })
  const assistantId = uid()
  messages.value.push({ id: assistantId, role: 'assistant', text: '', activity: [] })
  running.value = true
  activeAssistantId.value = assistantId
  statusText.value = '正在连接计算器…'
  controller = new AbortController()

  const payload: RunPayload = {
    intent,
    history: messages.value
      .slice(0, -2)
      .filter(message => message.text.trim())
      .map((message) => {
        const reasoningContent = message.role === 'assistant'
          ? message.activity
              .flatMap(entry => entry.type === 'reasoning' ? [entry.text] : [])
              .join('\n')
              .trim()
          : ''
        return {
          role: message.role,
          content: message.text.trim(),
          ...(reasoningContent ? { reasoningContent } : {}),
        }
      }),
    provider: provider.value,
    apiKey: key,
    model: model.value.trim() || undefined,
    baseURL: baseURL.value.trim() || undefined,
    thinking: thinking.value,
    vision: vision.value,
  }

  try {
    await streamRun(payload, e => handleEvent(assistantId, e), controller.signal)
  }
  catch (err) {
    const e = err as Error
    const msg = messages.value.find(m => m.id === assistantId)
    if (e.name === 'AbortError') {
      if (msg)
        msg.text = msg.text || '已取消'
    }
    else {
      if (msg)
        msg.error = e.message
      errorText.value = e.message
    }
  }
  finally {
    const msg = messages.value.find(m => m.id === assistantId)
    if (msg) finishActivity(msg.activity)
    running.value = false
    activeAssistantId.value = null
    statusText.value = ''
    controller = null
  }
  return true
}

async function cancel(): Promise<void> {
  const current = controller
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

function pickSuggestion(text: string): void {
  void onSubmit({ text, files: [] })
}

async function initializeSettings(): Promise<void> {
  const legacyKey = await loadSettings()
  await selectProvider(provider.value, legacyKey)
  saveSettings()
  settingsReady.value = true
}

void initializeSettings()
</script>

<template>
  <div class="flex h-dvh flex-col bg-background">
    <header class="flex items-center justify-between border-b px-4 py-3">
      <div class="flex items-center gap-2">
        <CalculatorIcon class="size-5 text-foreground" />
        <div>
          <div class="text-sm font-semibold">Mac50g AI 计算</div>
          <div class="text-xs text-muted-foreground">由真实 HP 50g ROM 执行，结果可验证</div>
        </div>
      </div>
      <div class="flex items-center gap-3">
        <span v-if="statusText" class="max-w-56 truncate text-xs text-muted-foreground">{{ statusText }}</span>
        <button
          type="button"
          class="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium hover:bg-secondary"
          @click="showSettings = !showSettings"
        >
          <Settings2Icon class="size-3.5" />
          设置
        </button>
      </div>
    </header>

    <div v-if="showSettings" class="border-b bg-card px-4 py-3">
      <div class="grid grid-cols-3 gap-3">
        <label class="text-xs">
          <span class="mb-1 block text-muted-foreground">供应商</span>
          <select v-model="provider" :disabled="settingsBusy" class="h-9 w-full rounded-md border bg-background px-2 text-sm outline-none">
            <option v-for="p in PROVIDERS" :key="p.value" :value="p.value">{{ p.label }}</option>
          </select>
        </label>
        <label class="text-xs">
          <span class="mb-1 block text-muted-foreground">API Key</span>
          <input
            v-model="apiKey" type="password" :disabled="settingsBusy"
            class="h-9 w-full rounded-md border bg-background px-2 text-sm outline-none"
            :placeholder="apiKey === undefined && credentialStore.native ? '使用时读取钥匙串' : 'sk-…'"
            @change="saveCredential"
          >
        </label>
        <label class="text-xs">
          <span class="mb-1 block text-muted-foreground">Base URL（可选）</span>
          <input v-model="baseURL" :disabled="settingsBusy" class="h-9 w-full rounded-md border bg-background px-2 text-sm outline-none" :placeholder="selectedProvider?.placeholder || ''">
        </label>
      </div>
    </div>

    <Conversation class="min-h-0 flex-1" resize="instant">
      <ConversationContent>
        <ConversationEmptyState v-if="messages.length === 0">
          <div class="flex flex-col items-center gap-4 py-12">
            <div class="text-4xl">🧮</div>
            <div class="text-center text-sm text-muted-foreground">
              输入计算意图，AI 会通过按键驱动真实 HP 50g ROM 计算<br>
              并读回屏幕与栈作为可验证证据。
            </div>
            <div class="flex flex-wrap justify-center gap-2">
              <Suggestion v-for="s in SUGGESTIONS" :key="s" :suggestion="s" @click="pickSuggestion(s)" />
            </div>
          </div>
        </ConversationEmptyState>

        <template v-for="msg in messages" :key="msg.id">
          <Message :from="msg.role">
            <MessageContent :class="msg.role === 'assistant' ? 'w-full min-w-0' : ''">
              <div v-if="msg.activity.length" class="w-full min-w-0">
                <template v-for="entry in msg.activity" :key="entry.id">
                  <ThinkingPanel v-if="entry.type === 'reasoning'" :reasoning="entry.text" :streaming="entry.streaming && running && msg.id === activeAssistantId" />
                  <ToolCallCard v-else-if="entry.type === 'tool'" :tool="entry.tool" />
                  <MarkdownContent v-else :source="entry.text" class="py-2" />
                </template>
              </div>
              <template v-if="msg.text && !msg.activity.some(entry => entry.type === 'answer')">
                <div v-if="msg.role === 'user'" class="whitespace-pre-wrap text-sm">{{ msg.text }}</div>
                <MarkdownContent v-else :source="msg.text" />
              </template>
              <div v-if="msg.evidence" class="mt-2 flex flex-col gap-1 rounded-md border bg-card px-3 py-2 text-xs">
                <div v-if="msg.evidence.verified" class="flex items-center gap-1.5 font-medium text-emerald-600">
                  <CheckIcon class="size-3.5" />
                  已由计算器验证
                </div>
                <div v-else-if="msg.evidence.readBack && msg.evidence.mismatch" class="font-medium text-amber-700">
                  已读回，但与答复不一致
                </div>
                <div v-else-if="msg.evidence.readBack" class="text-muted-foreground">已读回，未做数值核对</div>
                <div v-else class="text-muted-foreground">未能从计算器读回</div>
                <div v-if="msg.evidence.displayText" class="text-muted-foreground">屏幕：{{ msg.evidence.displayText }}</div>
                <div v-if="msg.evidence.stack?.text" class="text-muted-foreground">栈层：{{ msg.evidence.stack.text }}</div>
                <div v-if="msg.evidence.stack?.formula" class="text-muted-foreground">公式：{{ msg.evidence.stack.formula }}</div>
              </div>
              <div v-if="msg.error" class="mt-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                {{ msg.error }}
              </div>
            </MessageContent>
          </Message>
        </template>

        <Message v-if="running" from="assistant">
          <MessageContent>
            <div class="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader :size="16" />
              {{ statusText || '计算中…' }}
            </div>
          </MessageContent>
        </Message>
      </ConversationContent>
      <ConversationScrollButton />
    </Conversation>

    <footer class="border-t bg-card p-4">
      <div v-if="(credentialError || errorText) && !running" class="mb-2 flex items-center gap-1.5 text-xs text-destructive">
        <XIcon class="size-3.5" />
        {{ credentialError || errorText }}
      </div>
      <PromptInput @submit="onSubmit">
        <PromptInputBody>
          <PromptInputTextarea placeholder="输入计算意图，例如：计算 12 × 34" />
        </PromptInputBody>
        <PromptInputFooter>
          <div class="flex min-w-0 items-center gap-1">
            <select
              v-model="model"
              class="h-7 max-w-44 rounded-md border bg-background px-1.5 text-xs outline-none"
              :disabled="!models.length"
              :title="modelsError || '选择模型'"
            >
              <option v-if="!models.length" :value="model">{{ modelPlaceholder }}</option>
              <option v-for="m in models" :key="m" :value="m">{{ m }}</option>
            </select>
            <button
              type="button"
              class="inline-flex size-7 items-center justify-center rounded-md border text-muted-foreground hover:bg-secondary disabled:opacity-40"
              :disabled="settingsBusy || modelsLoading || apiKey === ''"
              title="刷新模型列表"
              @click="requestModels"
            >
              <RefreshCwIcon :class="{ 'animate-spin': modelsLoading }" class="size-3.5" />
            </button>
            <button
              type="button"
              class="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors"
              :class="thinking ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-secondary'"
              :aria-pressed="thinking"
              title="开启/关闭思考（推理）模式"
              @click="thinking = !thinking"
            >
              <BrainIcon class="size-3.5" />
              思考
            </button>
            <button
              type="button"
              class="inline-flex h-7 items-center gap-1 rounded-md border px-2 text-xs font-medium transition-colors"
              :class="vision ? 'border-primary bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-secondary'"
              :aria-pressed="vision"
              title="把计算器屏幕截图喂给模型（需模型支持图像/多模态输入）"
              @click="vision = !vision"
            >
              <ImageIcon class="size-3.5" />
              截图
            </button>
          </div>
          <div class="flex items-center gap-1">
            <button
              v-if="running"
              type="button"
              class="inline-flex size-7 items-center justify-center rounded-md border text-muted-foreground hover:bg-secondary"
              aria-label="停止"
              @click="cancel"
            >
              <XIcon class="size-4" />
            </button>
            <PromptInputSubmit :status="submitStatus" :disabled="running || settingsBusy" />
          </div>
        </PromptInputFooter>
      </PromptInput>
    </footer>
  </div>
</template>
