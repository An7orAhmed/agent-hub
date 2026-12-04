import path from 'node:path'
import { DATA_DIR, readJson, atomicWrite, httpError } from './files.js'

const PRICES_FILE = path.join(DATA_DIR, 'prices.json')

const claude = (input, output, cacheRead = input / 10) => ({ input, output, cacheRead, cacheWrite: input * 1.25 })

export const DEFAULT_PRICES = {
  'claude-fable-5-2': claude(8, 40, 0.2),
  'claude-mythos-5-2': claude(8, 40, 0.2),
  'claude-fable-5-1': claude(10, 50),
  'claude-mythos-5-1': claude(10, 50),
  'claude-fable-5': claude(10, 50),
  'claude-opus-5-5': claude(4, 20, 0.2),
  'claude-opus-5': claude(5, 25),
  'claude-opus-4-8': claude(5, 25),
  'claude-opus-4-7': claude(5, 25),
  'claude-opus-4-6': claude(5, 25),
  'claude-sonnet-5-5': claude(2, 10, 0.1),
  'claude-sonnet-5': claude(2, 10),
  'claude-sonnet-4-6': claude(3, 15),
  'claude-haiku-5-5': claude(0.1, 0.5),
  'claude-haiku-4-5': claude(1, 5)
}

const FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite']

let custom = null

export async function loadPrices() {
  custom ??= await readJson(PRICES_FILE, {})
  return custom
}

export async function getPrices() {
  await loadPrices()
  return { defaults: DEFAULT_PRICES, custom }
}

export async function setPrices(next) {
  if (!next || typeof next !== 'object') throw httpError(400, 'Bad prices')
  const clean = {}
  for (const [model, p] of Object.entries(next)) {
    const name = String(model).trim()
    if (!name || !p) continue
    clean[name] = Object.fromEntries(FIELDS.map(f => [f, Math.max(0, Number(p[f]) || 0)]))
  }
  await atomicWrite(PRICES_FILE, JSON.stringify(clean, null, 2))
  custom = clean
  return getPrices()
}

const normalize = model => String(model || '').replace(/^.*\//, '').replace(/-\d{8}$/, '').replace(/\[.*\]$/, '')

export function priceFor(model) {
  const id = normalize(model)
  if (custom?.[model]) return custom[model]
  if (custom?.[id]) return custom[id]
  if (DEFAULT_PRICES[id]) return DEFAULT_PRICES[id]
  const prefix = Object.keys(DEFAULT_PRICES).filter(k => id.startsWith(k)).sort((a, b) => b.length - a.length)[0]
  return prefix ? DEFAULT_PRICES[prefix] : null
}

export function costOf(tokens, model) {
  const p = priceFor(model)
  if (!p) return null
  const hourExtra = (tokens.cacheWrite1h || 0) * (writePrice(p, 60) - p.cacheWrite)
  return (FIELDS.reduce((sum, f) => sum + (tokens[f] || 0) * p[f], 0) + hourExtra) / 1e6
}

export const writePrice = (p, ttl) => ttl >= 60 ? p.input * 2 : p.cacheWrite

export function usageCost(u, model) {
  const p = priceFor(model)
  if (!p || !u) return null
  const hour = u.cache_creation?.ephemeral_1h_input_tokens || 0
  const short = Math.max(0, (u.cache_creation_input_tokens || 0) - hour)
  return ((u.input_tokens || 0) * p.input + (u.output_tokens || 0) * p.output + (u.cache_read_input_tokens || 0) * p.cacheRead + short * p.cacheWrite + hour * writePrice(p, 60)) / 1e6
}
