import { summaries, listSessions } from './sessions.js'
import { costOf } from './pricing.js'
import { getSettings } from './settings.js'
import { tilde } from './files.js'

const DAY = 86400000
const dateKey = d => d.toLocaleDateString('en-CA')
const sumTokens = t => t.input + t.output + t.cacheRead + t.cacheWrite

function dailyTotals(list) {
  const days = new Map()
  for (const s of list) {
    for (const [key, t] of Object.entries(s.buckets)) {
      const [date, model] = key.split('|')
      const d = days.get(date) || { tokens: 0, cost: 0 }
      d.tokens += sumTokens(t)
      d.cost += costOf(t, model) || 0
      days.set(date, d)
    }
  }
  return days
}

function rangeTotal(days, from, to = new Date()) {
  const out = { tokens: 0, cost: 0 }
  for (let t = new Date(from); t <= to; t = new Date(t.getTime() + DAY)) {
    const d = days.get(dateKey(t))
    if (!d) continue
    out.tokens += d.tokens
    out.cost += d.cost
  }
  return out
}

const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate())
const startOfWeek = () => {
  const d = startOfDay()
  return new Date(d.getTime() - ((d.getDay() + 6) % 7) * DAY)
}
const startOfMonth = () => {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth(), 1)
}

function streaks(days) {
  const active = new Set([...days.entries()].filter(([, d]) => d.tokens > 0).map(([k]) => k))
  if (!active.size) return { current: 0, longest: 0, activeDays: 0 }
  const sorted = [...active].sort()
  let longest = 0
  let run = 0
  let prev = null
  for (const k of sorted) {
    const t = new Date(`${k}T00:00:00`).getTime()
    run = prev != null && Math.round((t - prev) / DAY) === 1 ? run + 1 : 1
    longest = Math.max(longest, run)
    prev = t
  }
  let current = 0
  let cursor = startOfDay()
  if (!active.has(dateKey(cursor))) cursor = new Date(cursor.getTime() - DAY)
  while (active.has(dateKey(cursor))) {
    current++
    cursor = new Date(cursor.getTime() - DAY)
  }
  return { current, longest, activeDays: active.size, since: sorted[0] }
}

export async function insights() {
  const [list, sessions] = await Promise.all([summaries(), listSessions()])
  const heat = Array.from({ length: 7 }, () => Array(24).fill(0))
  const tools = {}
  const byAgentTools = {}
  let toolErrors = 0
  let toolCalls = 0
  const total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  for (const s of list) {
    for (const [key, n] of Object.entries(s.activity || {})) {
      const [date, hour] = key.split('|')
      heat[new Date(`${date}T00:00:00`).getDay()][Number(hour)] += n
    }
    for (const [name, n] of Object.entries(s.toolNames || {})) {
      tools[name] = (tools[name] || 0) + n
      byAgentTools[s.agent] = (byAgentTools[s.agent] || 0) + n
      toolCalls += n
    }
    toolErrors += s.toolErrors || 0
    for (const t of Object.values(s.buckets)) for (const k of Object.keys(total)) total[k] += t[k]
  }
  const days = dailyTotals(list)
  const today = startOfDay()
  const last7 = rangeTotal(days, new Date(today.getTime() - 6 * DAY))
  const prev7 = rangeTotal(days, new Date(today.getTime() - 13 * DAY), new Date(today.getTime() - 7 * DAY))
  const month = rangeTotal(days, startOfMonth())
  const dayOfMonth = new Date().getDate()
  const daysInMonth = new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate()
  const busiest = [...days.entries()].sort((a, b) => b[1].tokens - a[1].tokens)[0]
  const main = sessions.filter(s => !s.sub)
  const avg = (fn, rows = main) => rows.length ? rows.reduce((a, s) => a + fn(s), 0) / rows.length : 0
  const timed = main.filter(s => s.start && s.end && s.end > s.start)
  const hourTotals = Array.from({ length: 24 }, (_, h) => heat.reduce((a, row) => a + row[h], 0))
  const dayTotals = heat.map(row => row.reduce((a, b) => a + b, 0))
  const peakHour = hourTotals.indexOf(Math.max(...hourTotals))
  const peakDay = dayTotals.indexOf(Math.max(...dayTotals))
  const prompted = sessions.reduce((a, s) => a + (s.prompts || 0), 0)
  return {
    heat,
    peakHour,
    peakDay,
    tools: Object.entries(tools).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    toolCalls,
    toolErrors,
    errorRate: toolCalls ? toolErrors / toolCalls : 0,
    streak: streaks(days),
    busiest: busiest ? { date: busiest[0], ...busiest[1] } : null,
    cacheHit: total.cacheRead / Math.max(1, total.input + total.cacheRead + total.cacheWrite),
    outputShare: total.output / Math.max(1, sumTokens(total)),
    last7,
    prev7,
    month: { ...month, projected: dayOfMonth ? (month.cost / dayOfMonth) * daysInMonth : 0, projectedTokens: dayOfMonth ? (month.tokens / dayOfMonth) * daysInMonth : 0 },
    averages: {
      tokens: avg(s => sumTokens(s.tokens)),
      cost: avg(s => s.cost || 0),
      prompts: avg(s => s.prompts || 0),
      turns: avg(s => s.turns || 0),
      tools: avg(s => s.tools || 0),
      minutes: avg(s => (s.end - s.start) / 60000, timed),
      costPerPrompt: prompted ? sessions.reduce((a, s) => a + (s.cost || 0), 0) / prompted : 0
    },
    topSessions: [...main].sort((a, b) => (b.cost || 0) - (a.cost || 0) || sumTokens(b.tokens) - sumTokens(a.tokens)).slice(0, 8).map(s => ({
      agent: s.agent, file: s.file, session: s.session, title: s.title || s.firstPrompt || 'Untitled', project: tilde(s.project || ''), cost: s.cost, tokens: sumTokens(s.tokens), end: s.end
    }))
  }
}

export async function budgets() {
  const [list, settings] = await Promise.all([summaries(), getSettings()])
  const days = dailyTotals(list)
  const spent = {
    daily: rangeTotal(days, startOfDay()),
    weekly: rangeTotal(days, startOfWeek()),
    monthly: rangeTotal(days, startOfMonth())
  }
  return Object.entries(spent).map(([period, used]) => {
    const b = settings.budgets[period]
    const value = b?.unit === 'tokens' ? used.tokens : used.cost
    return { period, used, budget: b, pct: b ? value / b.limit : null }
  })
}

export async function live() {
  const [sessions, settings] = await Promise.all([listSessions(), getSettings()])
  const since = Date.now() - settings.liveMinutes * 60000
  return sessions.filter(s => s.end && s.end >= since).map(s => ({
    agent: s.agent, file: s.file, session: s.session, title: s.title || s.firstPrompt || 'Session', project: tilde(s.project || ''), end: s.end, start: s.start, prompts: s.prompts, cost: s.cost, tokens: sumTokens(s.tokens)
  }))
}
