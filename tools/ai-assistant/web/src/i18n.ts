import { ref } from 'vue'

export type Language = 'en' | 'zh-Hans'

declare global {
  interface Window {
    mac50gLanguage?: Language
  }
}

// The host selects a language before scripts run. Standalone browsers use the first supported preference.
export function resolveLanguage(native: unknown, preferred: readonly string[]): Language {
  if (native === 'en' || native === 'zh-Hans') return native
  for (const tag of preferred) {
    try {
      const locale = new Intl.Locale(tag)
      if (locale.language === 'en') return 'en'
      if (locale.language === 'zh' && locale.maximize().script === 'Hans') return 'zh-Hans'
    }
    catch {
      // Ignore unrecognized language tags.
    }
  }
  return 'en'
}

export const language = ref<Language>('en')

export function installLanguage(host: Window): void {
  function update() {
    language.value = resolveLanguage(host.mac50gLanguage, host.navigator.languages)
    host.document.documentElement.lang = language.value
    host.document.title = t('title')
  }
  update()
  host.addEventListener('mac50g-language', update)
  host.addEventListener('languagechange', update)
}

// Keep English and Simplified Chinese together. Numbered placeholders preserve key names, screen text and quotations.
export const translations = {
  confirmClear: ['Clear all {0} levels? Top first {1}', '确认清空全部 {0} 层吗？从栈顶起为 {1}'],
  approveClear: ['Clear stack', '确认清栈'],
  declineClear: ['Keep stack', '保留原栈'],
  confirmSequence: ['Approve this sequence once? Steps {0} · Prints {1}', '仅授权执行这一次吗？共 {0} 步，打印 {1} 份'],
  confirmAdditional: ['Steps already completed · {0}. Only the additional operations below will run. Result levels cover the entire request.', '已完成 {0} 步，本次只执行下列补充操作。结果层按整题展示。'],
  confirmExtraSteps: ['Approve these additions once? New steps {0} · New prints {1}', '仅授权这次补充操作吗？新增 {0} 步，打印 {1} 份'],
  confirmGenerations: ['Random draws {0}', '随机生成 {0} 次'],
  confirmPreserved: ['Keep the original stack unchanged (depth {0}).', '保留原栈全部 {0} 层，值和顺序不变。'],
  confirmEmptyStack: ['The original stack is empty (0 levels).', '原栈为空（0 层）。'],
  confirmWake: ['If you approve, the assistant will press ON once and verify the main stack and printer tape before running these steps.', '确认后，助手会先按一次 ON 开机，核实主栈和纸带后才执行以下步骤。'],
  reviewIntent: ['Your request', '请求原文'],
  reviewOperations: ['Steps in order', '操作顺序'],
  reviewGoals: ['New stack levels, top first', '新增栈层，从栈顶起'],
  reviewFinalGoals: ['Result levels for the entire request, top first', '整题结果层，从栈顶起'],
  reviewPrints: ['Print order, one copy per entry', '打印顺序，每项一份'],
  reviewGenerations: ['Random draws in order', '随机生成顺序'],
  nonePlanned: ['None', '无'],
  approveSequence: ['Run once', '仅执行本次'],
  declineSequence: ['Decline', '拒绝执行'],
  invalidConfirmation: ['Couldn’t verify approval. Check the calculator and printer tape before retrying.', '无法核实操作是否获批。重试前请检查计算器和纸带。'],
  title: ['Mac50g AI Assistant', 'Mac50g AI 助手'],
  subtitle: ['Check results against the HP 50g ROM', '由真实 HP 50g ROM 执行，结果可验证'],
  settings: ['Settings', '设置'],
  modelSettings: ['Model Settings', '模型设置'],
  done: ['Done', '完成'],
  provider: ['Provider', '供应商'],
  key: ['API Key', 'API 密钥'],
  keychain: ['Read from Keychain on use', '使用时读取钥匙串'],
  baseURL: ['Base URL (optional)', '基础网址（可选）'],
  keyRead: ['Couldn’t read the API key. Try again or enter it manually.', '未能读取 API 密钥，请重试或手动填写。'],
  keyWrite: ['Couldn’t save the API key. You can still use it this time.', 'API 密钥保存失败，本次仍可使用。'],
  keyMissing: ['Enter an API key first', '请先填写 API 密钥'],
  loadingModels: ['Loading models…', '加载模型…'],
  defaultModel: ['Default model', '默认模型'],
  unlistedModel: ['{0} (not listed)', '{0}（未列出）'],
  selectModel: ['Select a model', '选择模型'],
  approvalMode: ['Approval mode for this chat', '本对话执行模式'],
  approvalManual: ['Ask each time', '逐次确认'],
  approvalAutomatic: ['Auto-run', '自动执行'],
  automaticScope: ['Auto-run applies only to this chat and includes turning on the calculator and printing. Clearing the stack still requires confirmation.', '自动执行仅限本对话，包括开机和打印。清栈仍需单独确认。'],
  refresh: ['Refresh model list', '刷新模型列表'],
  reasoning: ['Reasoning', '思考'],
  showReasoning: ['Show or hide reasoning', '展开或收起思考过程'],
  screenshot: ['Screenshot', '截图'],
  vision: ['Send a screenshot of the calculator to the model. Requires image input support.', '将计算器屏幕截图发送给模型，需要模型支持图像输入。'],
  stop: ['Stop', '停止'],
  submit: ['Send', '发送'],
  prompt: ['Enter a calculation, e.g. 12 × 34', '输入计算任务，例如 12 × 34'],
  loading: ['Loading', '加载中'],
  conversation: ['Conversation', '对话'],
  inspectRun: ['Inspect run', '查看本次运行'],
  scroll: ['Scroll to bottom', '滚动到底部'],
  welcome: ['What would you like to calculate? The assistant uses the HP\u00a050g and checks the display and stack.', '说说你想算什么，助手会操作 HP\u00a050g，再读取屏幕和栈来核对结果。'],
  calculate: ['Calculate {0}', '计算 {0}'],
  powerExample: ['Calculate 2 to the 10th power', '计算 2 的 10 次方'],
  verified: ['Calculator execution verified', '设备执行已核验'],
  'completion.complete': ['Model assessment · Request completed', '模型判断 · 原题已完成'],
  'completion.partial': ['Model assessment · Request partially completed', '模型判断 · 原题部分完成'],
  'completion.uncertain': ['Model assessment · Completion uncertain', '模型判断 · 无法确定原题是否完成'],
  requirementChecks: ['Review by requirement ({0})', '逐项核对（{0} 项）'],
  'check.met': ['Met', '已满足'],
  'check.missing': ['Unmet', '未满足'],
  'check.uncertain': ['Uncertain', '无法确定'],
  evidenceRefs: ['Evidence · {0}', '证据编号 · {0}'],
  partial: ['Partial execution', '仅执行了部分操作'],
  interrupted: ['Interrupted', '已中断'],
  unknown: ['Outcome unknown', '结果未知'],
  awaitingConfirmation: ['Waiting for confirmation', '等待确认'],
  taskRejected: ['Request declined', '请求被拒绝'],
  waitingForDevice: ['Waiting for stable output', '等待设备稳定'],
  executionFailed: ['Execution failed or declined', '执行失败或被拒绝'],
  insufficientEvidence: ['Insufficient evidence', '执行证据不足'],
  mismatch: ['Calculator output differs from the reported results', '设备读回与声明的结果不一致'],
  unchecked: ['Output retrieved', '结果已读回'],
  unavailable: ['Couldn’t read calculator output', '未能从计算器读回'],
  display: ['Display: {0}', '屏幕：{0}'],
  stack: ['Stack: {0}', '栈层：{0}'],
  formula: ['Formula: {0}', '公式：{0}'],
  calculating: ['Calculating…', '计算中…'],
  connecting: ['Connecting to the calculator…', '正在连接计算器…'],
  reading: ['Reading calculator output…', '正在读取计算器…'],
  thinking: ['Thinking…', '正在思考…'],
  verifying: ['Checking the result…', '正在核对结果…'],
  manual: ['Consulting the HP 50g manual…', '正在查阅 HP 50g 手册…'],
  cancelled: ['Cancelled', '已取消'],
  timeout: ['Task timed out', '任务超时'],
  iterations: ['Reached the step limit', '已达到步骤上限'],
  keys: ['Keys pressed: {0}', '已执行按键：{0}'],
  noKeys: ['None', '无'],
  invalidJSON: ['Invalid request format.', '请求格式无效。'],
  missingFields: ['Required settings are missing.', '缺少必要设置。'],
  unknownProvider: ['Unsupported provider.', '不支持该供应商。'],
  unsupported_reasoning_model: ['Couldn’t confirm reasoning support. Select a model that supports reasoning.', '无法确认所选模型支持思考，请改选支持思考的模型。'],
  unsupported_vision_model: ['The selected model can’t accept images. Select a model that supports image input.', '所选模型无法接收图片，请改选支持图像输入的模型。'],
  model_truncated: ['The model reached its output limit. Incomplete steps were not executed.', '模型已达到输出上限，未执行不完整的步骤。'],
  model_request_failed: ['The model request failed. Check the model and connection settings.', '模型请求失败，请检查所选模型和连接设置。'],
  busy: ['Another task is running.', '另一个任务正在执行。'],
  runFailed: ['Couldn’t complete the task.', '任务执行失败。'],
  modelsFailed: ['Couldn’t load models.', '模型加载失败。'],
  noStream: ['The response has no readable stream.', '响应没有可读流。'],
  details: ['Details', '详情'],
  running: ['Running', '执行中'],
  failed: ['Failed', '失败'],
  noDetails: ['(No details)', '(无详情)'],
  'tool.execute_sequence': ['Calculator sequence', '计算器操作序列'],
  'tool.read_calculator': ['Read stack and display', '读取栈和屏幕'],
  'tool.read_recap': ['Read previous operations', '读取上次操作记录'],
  recapFound: ['Retrieved the previous operations from this conversation. No keys were sent.', '已读取本会话上次操作记录，未发键。'],
  recapEmpty: ['No previous operations recorded in this conversation. No keys were sent.', '本会话暂无操作记录，未发键。'],
  recapFailed: ['Couldn’t read previous operations.', '未能读取上次操作记录。'],
  readPoweredOff: ['The calculator is off. No keys were sent or stack values read.', '计算器已关机。此次只读检查未发键，也未读取栈值。'],
  executed: ['Sequence executed', '序列已执行'],
  checkingGoal: ['Sequence executed. See the final answer for the outcome of your request.', '序列已执行，原题完成情况见最终答复。'],
  sequenceDeclined: ['Declined before input', '发键前已拒绝'],
  sequenceUnknown: ['Outcome unknown. Do not repeat the operation.', '结果未知，请勿重复执行。'],
  sequenceProgress: ['Confirmed {0}/{1} steps', '已确认 {0}/{1} 步'],
  sequenceStep: ['Step {0} · {1}', '第 {0} 步 · {1}'],
  sequenceIssue: ['Stopped at step {0}', '停止在第 {0} 步'],
  sent: ['Input sent', '已发键'],
  notSent: ['No input sent', '未发键'],
  sentUnknown: ['Input receipt unknown', '是否发键未知'],
  stackUnavailable: ['Stack unavailable', '未读到完整栈'],
  emptyStack: ['Empty stack', '空栈'],
  unknownObject: ['Unrecognized object', '未识别对象'],
  paperDelta: ['New printer output · {0} bytes', '本次纸带新增 {0} 字节'],
  'tool.search_hp50g_manual': ['Search the HP 50g manual', '查询 HP 50g 手册'],
  displayUnavailable: ['Display unavailable', '屏幕不可用'],
  page: ['PDF page {0}', 'PDF 第 {0} 页'],
  printedPage: [' (manual {0})', '（手册 {0}）'],
  line: ['Line {0}', '第 {0} 行'],
  noPassages: ['No manual excerpts found', '未找到手册片段'],
  handbookVector: ['Manual · Vector search', '手册原文 · 向量检索'],
  handbookText: ['Manual · Keyword search', '手册原文 · 关键词检索'],
  handbookNone: ['Manual · No original excerpts', '手册原文 · 未取用'],
  handbookCounts: ['Excerpts {0} · Figures {1}', '原文 {0} 块 · 插图 {1} 张'],
  handbookPages: ['PDF pages {0}–{1}', 'PDF 第 {0}–{1} 页'],
  'handbook.db_missing': ['No local copy of the original manuals was found.', '未找到本机手册原文库。'],
  'handbook.db_incompatible': ['The manual data or index is incompatible.', '手册原文或索引不兼容。'],
  'handbook.runtime_unavailable': ['The local search runtime is unavailable.', '本机原文检索环境不可用。'],
  'handbook.vector_unavailable': ['Vector search is unavailable.', '向量检索不可用。'],
  handbookFallback: ['Vector search was unavailable. Used keywords instead.', '向量检索不可用，已改用关键词。'],
  'handbook.image_missing': ['Missing figures were omitted.', '已跳过缺失的插图。'],
  'handbook.image_invalid': ['Figures that failed validation were omitted.', '已跳过校验失败的插图。'],
  'handbook.image_budget': ['Some figures exceeded the image limit.', '部分插图超出图片限额，已跳过。'],
  'handbook.text_budget': ['Some content exceeded the text limit.', '部分内容超出文字限额，已跳过。'],
  'handbook.no_hits': ['No matching excerpts were found.', '未找到匹配的原文。'],
  'handbook.cancelled': ['Manual search cancelled.', '已取消手册检索。'],
  push: ['Push · {0}', '入栈 · {0}'],
  printerUnavailable: ['(Printer unavailable)', '(打印机不可用)'],
} satisfies Record<string, [string, string]>

export type TextKey = keyof typeof translations

export function t(key: TextKey, ...args: unknown[]): string {
  const text = translations[key][language.value === 'zh-Hans' ? 1 : 0]
  return text.replace(/\{(\d+)\}/g, (_, index) => String(args[index]))
}

// Selecting a suggestion sends it immediately. Suggestions cover calculations. Manual lookups can still appear during execution.
export function calculationSuggestions(): string[] {
  return [t('calculate', '12 × 34'), t('calculate', 'sin(π/2)'), t('calculate', '√169'), t('powerExample')]
}

export interface Feedback {
  code?: string
  message: string
  keys?: string[]
}

const feedbackKeys = new Set<string>([
  'connecting', 'reading', 'thinking', 'verifying', 'manual', 'cancelled', 'timeout', 'iterations',
  'invalidJSON', 'invalidConfirmation', 'missingFields', 'unknownProvider', 'busy', 'runFailed', 'modelsFailed', 'noStream',
  'unsupported_reasoning_model', 'unsupported_vision_model', 'model_truncated', 'model_request_failed',
] satisfies TextKey[])

export function feedbackText(event?: Feedback): string {
  if (!event) return ''
  const summary = event.code && feedbackKeys.has(event.code) ? t(event.code as TextKey) : event.message
  if (!event.keys) return summary
  return [summary, t('keys', event.keys.join(' ') || t('noKeys'))].join('\n')
}

export function requestFailure(error: unknown, fallback: 'runFailed' | 'modelsFailed'): Feedback {
  const code = error instanceof Error && 'code' in error ? error.code : undefined
  return {
    code: typeof code === 'string' && feedbackKeys.has(code) ? code : fallback,
    message: error instanceof Error ? error.message : String(error),
  }
}
