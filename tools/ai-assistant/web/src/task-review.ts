import { t } from './i18n.js'

type Gesture = { key: string; ms?: number } | { chord: string[]; ms?: number }
type Proposal = { cmd: string } | { push: string } | { keys: (string | Gesture)[]; expecting?: object }
export interface TaskAction { proposal: Proposal; gestures: Gesture[] }

function fields(value: unknown, ...allowed: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => allowed.includes(key))
}

function text(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim()
}

function gesture(value: unknown): value is Gesture {
  if (!fields(value, 'key', 'chord', 'ms')) return false
  if ('ms' in value && (typeof value.ms !== 'number' || !Number.isSafeInteger(value.ms) || value.ms <= 0)) return false
  if ('key' in value) return !('chord' in value) && text(value.key)
  return Array.isArray(value.chord) && value.chord.length >= 2 && value.chord.every(text)
}

function precondition(value: unknown): boolean {
  if (!fields(value, 'kind', 'label', 'modifiers', 'focus')) return false
  if (('kind' in value && !text(value.kind)) || ('label' in value && !text(value.label))) return false
  if ('modifiers' in value && !Number.isSafeInteger(value.modifiers)) return false
  if (!('focus' in value)) return true
  const { focus } = value
  return fields(focus, 'x', 'y', 'width', 'height', 'text') && typeof focus.text === 'string'
    && [focus.x, focus.y, focus.width, focus.height].every(Number.isSafeInteger)
}

function proposal(value: unknown): value is Proposal {
  if (fields(value, 'cmd') && text(value.cmd)) return true
  if (fields(value, 'push') && text(value.push)) return true
  return fields(value, 'keys', 'expecting') && Array.isArray(value.keys) && value.keys.length > 0
    && value.keys.every(key => text(key) || gesture(key))
    && (!('expecting' in value) || precondition(value.expecting))
}

// Validate the complete host envelope before offering approval. Scope and LCD text are display-only.
export function validActions(value: unknown): value is TaskAction[] {
  return Array.isArray(value) && value.length > 0 && value.every(item =>
    fields(item, 'proposal', 'gestures') && proposal(item.proposal)
    && Array.isArray(item.gestures) && item.gestures.length > 0 && item.gestures.every(gesture))
}

function contacts(value: Gesture): string {
  const label = 'key' in value ? value.key : value.chord.join(' + ')
  return value.ms === undefined ? label : t('gestureDuration', label, value.ms)
}

function operation(value: Proposal): string {
  if ('cmd' in value) return t('commandName', value.cmd)
  if ('push' in value) return t('push', value.push)
  return value.expecting ? t('guardedKeys', JSON.stringify(value.expecting)) : t('physicalKeys')
}

export function reviewSteps(actions: TaskAction[]) {
  return actions.map(({ proposal, gestures }) => ({ action: operation(proposal), keys: gestures.map(contacts).join(' → ') }))
}
