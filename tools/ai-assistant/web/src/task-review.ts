import { t } from './i18n.js'

// Render only the host's structured suffix. Never derive approval, risk or the actual key path
// from the request, model purpose or LCD text. Unknown formats stay visible in full as plain text.
function contacts(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const row = value as Record<string, unknown>
  if (Object.keys(row).some(key => !['key', 'chord', 'ms'].includes(key))) return
  if (row.ms !== undefined && (typeof row.ms !== 'number' || !Number.isSafeInteger(row.ms) || row.ms <= 0)) return
  const label = typeof row.key === 'string' && row.key && row.chord === undefined ? row.key
    : !('key' in row) && Array.isArray(row.chord) && row.chord.length >= 2
      && row.chord.every(k => typeof k === 'string' && k) ? row.chord.join(' + ') : undefined
  if (label) return row.ms === undefined ? label : t('gestureDuration', label, row.ms)
}

function operation(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return
  const row = value as Record<string, unknown>
  if (Object.keys(row).length === 1) {
    if (typeof row.cmd === 'string' && row.cmd) return t('commandName', row.cmd)
    if (typeof row.push === 'string' && row.push) return t('push', row.push)
  }
  if (!Array.isArray(row.keys) || !row.keys.length || Object.keys(row).some(key => key !== 'keys' && key !== 'expecting')) return
  return row.expecting ? t('guardedKeys', JSON.stringify(row.expecting)) : t('physicalKeys')
}

export function reviewSteps(scope: string) {
  const lines = scope.split('\n')
  if (lines.length < 3) return
  try {
    const proposed: unknown = JSON.parse(lines.at(-2)!)
    const gestures: unknown = JSON.parse(lines.at(-1)!)
    if (!Array.isArray(proposed) || !proposed.length || !Array.isArray(gestures) || gestures.length !== proposed.length) return
    const steps: { action: string; keys: string }[] = []
    for (const [i, step] of proposed.entries()) {
      const action = operation(step)
      const segment = gestures[i]
      if (!action || !Array.isArray(segment) || !segment.length) return
      const keys = segment.map(contacts)
      if (keys.some(key => !key)) return
      steps.push({ action, keys: keys.join(' → ') })
    }
    return { description: lines.slice(0, -2).join('\n'), steps }
  }
  catch { return }
}
