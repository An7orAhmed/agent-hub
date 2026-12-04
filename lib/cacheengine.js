import path from 'node:path'
import { DATA_DIR, readJson, atomicWrite } from './files.js'
import { getSettings, onSettings, ENGINE_TTLS, ENGINE_HOURS } from './settings.js'
import { priceFor, usageCost, writePrice } from './pricing.js'

const STATS_FILE = path.join(DATA_DIR, 'cache-engine.json')
const TICK_MS = 20000
const LOG_SIZE = 40
const PING_EXTRA_TOKENS = 300
const STATS_VERSION = 2
const FALLBACK_MODEL = 'claude-opus-5-5'

let config = null
let stats = null
let hooks = null
let busy = false

const today = () => new Date().toISOString().slice(0, 10)
const leadMs = ttl => (ttl >= 60 ? 5 : 1) * 60000
export const pingEveryMs = ttl => ttl * 60000 - leadMs(ttl)

async function loadStats() {
  stats ??= await readJson(STATS_FILE, null)
  if (stats?.day !== today()) stats = { v: STATS_VERSION, day: today(), spent: 0, pings: 0, hits: 0, misses: 0, log: stats?.log || [] }
  if (stats.v !== STATS_VERSION) repairStats()
  return stats
}

const logCost = l => usageCost({ cache_read_input_tokens: l.read, cache_creation_input_tokens: l.write, cache_creation: { ephemeral_1h_input_tokens: l.write } }, l.model || FALLBACK_MODEL) || 0

function repairStats() {
  stats.log = stats.log.map(l => l.ok === false ? l : { ...l, cost: logCost(l) })
  stats.spent = stats.log.filter(l => new Date(l.at).toISOString().slice(0, 10) === stats.day).reduce((sum, l) => sum + (l.cost || 0), 0)
  stats.v = STATS_VERSION
}

const saveStats = () => atomicWrite(STATS_FILE, JSON.stringify(stats)).catch(() => {})

const lastReal = run => run.endedAt || run.context?.at || 0
const lastWarm = run => Math.max(run.context?.at || 0, run.warmedAt || 0)
const warmSpent = run => run.warmBase === lastReal(run) ? run.warmSpent || 0 : 0

const modelOf = run => run.context?.model || run.liveModel || run.model || ''
const ttlOf = run => run.context?.ttl || config?.ttl || 5

function coldCost(run) {
  const p = priceFor(modelOf(run))
  return p ? (run.context.tokens * writePrice(p, ttlOf(run))) / 1e6 : Infinity
}

export function keepInfo(run) {
  const ttl = ttlOf(run)
  if (!config?.enabled || run.agent !== 'claude' || !run.sessionId) return { ttl, until: null }
  const until = lastReal(run) + config.hours * 3600000
  return { ttl, until: until > Date.now() ? until : null }
}

function due(run, now) {
  const { ttl, until } = keepInfo(run)
  if (!until) return false
  const warm = lastWarm(run)
  if (config.breakEven && warmSpent(run) >= coldCost(run)) return false
  return warm && now >= warm + pingEveryMs(ttl) && now < warm + ttl * 60000
}

async function tick() {
  if (busy || !config?.enabled || !hooks) return
  await loadStats()
  if (config.cap && stats.spent >= config.cap) return
  const now = Date.now()
  const run = hooks.targets().filter(r => due(r, now)).sort((a, b) => lastWarm(a) - lastWarm(b))[0]
  if (!run) return
  busy = true
  const started = Date.now()
  try {
    const out = await hooks.ping(run)
    const u = out.usage || {}
    const model = Object.keys(out.modelUsage || {})[0] || modelOf(run)
    const read = u.cache_read_input_tokens || 0
    const write = u.cache_creation_input_tokens || 0
    const cost = usageCost(u, model) || 0
    const hit = read > write
    stats.pings++
    stats[hit ? 'hits' : 'misses']++
    stats.spent += cost
    stats.log = [{ id: run.id, title: run.title, at: started, model, read, write, cost, hit, ok: !out.is_error }, ...stats.log].slice(0, LOG_SIZE)
    hooks.patch(run, { warmedAt: started, warmSpent: warmSpent(run) + cost, warmBase: lastReal(run) })
  } catch (e) {
    stats.log = [{ id: run.id, title: run.title, at: started, ok: false, error: String(e.message).slice(0, 200) }, ...stats.log].slice(0, LOG_SIZE)
  } finally {
    busy = false
    saveStats()
  }
}

export async function startEngine(h) {
  hooks = h
  config = (await getSettings()).cacheEngine
  onSettings(s => {
    config = s.cacheEngine
  })
  setInterval(tick, TICK_MS).unref()
}

export async function engineStatus() {
  await loadStats()
  const now = Date.now()
  const sessions = (hooks?.targets() || []).map(run => {
    const { until, ttl } = keepInfo(run)
    const pingsPerHour = 3600000 / pingEveryMs(ttl)
    const tokens = run.context?.tokens || 0
    const model = modelOf(run)
    const p = priceFor(model)
    if (!tokens || !p) return null
    const ping = ((tokens + PING_EXTRA_TOKENS) * p.cacheRead) / 1e6
    const left = until ? (until - now) / 3600000 : 0
    const cold = (tokens * writePrice(p, ttl)) / 1e6
    return {
      id: run.id,
      title: run.title,
      model,
      tokens,
      ttl,
      warm: lastWarm(run) + ttl * 60000 > now,
      until,
      ping,
      hour: ping * pingsPerHour,
      rest: ping * pingsPerHour * left,
      spent: warmSpent(run),
      breakEvenHours: cold / (ping * pingsPerHour),
      cold
    }
  }).filter(Boolean).sort((a, b) => (b.until || 0) - (a.until || 0) || b.tokens - a.tokens)
  const rates = priceFor('claude-opus-5-5')
  return {
    config,
    options: { ttls: ENGINE_TTLS, hours: ENGINE_HOURS },
    pingEveryMin: pingEveryMs(config.ttl) / 60000,
    stats,
    sessions,
    rates: { model: 'claude-opus-5-5', read: rates.cacheRead, write5m: rates.input * 1.25, write1h: rates.input * 2 }
  }
}
