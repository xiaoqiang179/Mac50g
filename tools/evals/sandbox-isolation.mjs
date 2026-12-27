import { strict as assert } from 'node:assert'

// Reject the synthetic foreground value or native transport fields before sending anything to the provider.
export function checkIsolation(value) {
  if (typeof value === 'string') {
    if (!value.startsWith('data:image/') && !/^[A-Za-z0-9+/]{128}/.test(value)) {
      assert(!/(?:^|[^\w-])7391(?:[^\w-]|$)/.test(value), 'Foreground canary found')
    }
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      assert(!['paperID', 'nibblesBase64', 'socketPath', 'controlSocket', 'authorization'].includes(key))
      checkIsolation(child)
    }
  }
}
