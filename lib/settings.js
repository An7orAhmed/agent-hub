import path from 'node:path'
import { DATA_DIR, readJson, atomicWrite, httpError } from './files.js'

const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json')
const UNITS = ['usd', 'tokens']
const PERIODS = ['daily', 'weekly', 'monthly']

export const DEFAULT_SETTINGS = {
  budgets: { daily: null, weekly: null, monthly: null },
  liveMinutes: 10,
  maxParallel: 3
}

export async function getSettings() {
  const saved = await readJson(SETTINGS_FILE, {})
  return { ...DEFAULT_SETTINGS, ...saved, budgets: { ...DEFAULT_SETTINGS.budgets, ...saved.budgets } }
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
  const next = { ...current, budgets, liveMinutes, maxParallel }
  await atomicWrite(SETTINGS_FILE, JSON.stringify(next, null, 2))
  return next
}
