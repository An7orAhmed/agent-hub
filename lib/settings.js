import path from 'node:path'
import { DATA_DIR, readJson, atomicWrite, httpError } from './files.js'

const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json')
const UNITS = ['usd', 'tokens']
const PERIODS = ['daily', 'weekly', 'monthly']
const listeners = new Set()

export const onSettings = fn => listeners.add(fn)

export const DEFAULT_SETTINGS = {
  budgets: { daily: null, weekly: null, monthly: null },
  liveMinutes: 10,
  maxParallel: 3,
  cacheEngine: { enabled: false, ttl: 5, hours: 12, cap: null, breakEven: false }
}

export const ENGINE_TTLS = [5, 60]
export const ENGINE_HOURS = [1, 4, 12, 24]

function engineSettings(next = {}, current) {
  const e = { ...current, ...next }
  const cap = Number(e.cap)
  return {
    enabled: Boolean(e.enabled),
    ttl: ENGINE_TTLS.includes(Number(e.ttl)) ? Number(e.ttl) : current.ttl,
    hours: ENGINE_HOURS.includes(Number(e.hours)) ? Number(e.hours) : current.hours,
    cap: cap > 0 ? cap : null,
    breakEven: Boolean(e.breakEven)
  }
}

export async function getSettings() {
  const saved = await readJson(SETTINGS_FILE, {})
  return { ...DEFAULT_SETTINGS, ...saved, budgets: { ...DEFAULT_SETTINGS.budgets, ...saved.budgets }, cacheEngine: { ...DEFAULT_SETTINGS.cacheEngine, ...saved.cacheEngine } }
}

export async function setSettings(body) {
  const current = await getSettings()
  const budgets = { ...current.budgets }
  for (const period of PERIODS) {
    const b = body?.budgets?.[period]
    if (b === undefined) continue
    const limit = Number(b?.limit)
    budgets[period] = limit > 0 && UNITS.includes(b.unit) ? { limit, unit: b.unit } : null
  }
  const liveMinutes = Number(body?.liveMinutes ?? current.liveMinutes)
  if (!(liveMinutes >= 1 && liveMinutes <= 120)) throw httpError(400, 'Live window must be 1 to 120 minutes')
  const maxParallel = Number(body?.maxParallel ?? current.maxParallel)
  if (!(maxParallel >= 1 && maxParallel <= 8)) throw httpError(400, 'Parallel runs must be 1 to 8')
  const cacheEngine = engineSettings(body?.cacheEngine, current.cacheEngine)
  const next = { ...current, budgets, liveMinutes, maxParallel, cacheEngine }
  await atomicWrite(SETTINGS_FILE, JSON.stringify(next, null, 2))
  listeners.forEach(fn => fn(next))
  return next
}
