const KEY = 'prefs'
export const DEFAULTS = {
  sound: true,
  volume: 0.6,
  system: true,
  onDone: true,
  onFailed: true,
  onStopped: false,
  fromRuns: true,
  fromTasks: true,
  stack: true,
  autoDismiss: true,
  dismissSeconds: 4,
  maxToasts: 5,
  cacheMinutes: 5
}

let cache = null

export function prefs() {
  if (cache) return cache
  try {
    cache = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }
  } catch {
    cache = { ...DEFAULTS }
  }
  return cache
}

export function setPref(key, value) {
  cache = { ...prefs(), [key]: value }
  localStorage.setItem(KEY, JSON.stringify(cache))
  return cache
}
