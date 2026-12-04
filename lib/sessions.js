import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import readline from 'node:readline'
import { Worker } from 'node:worker_threads'
import { expand, tilde, DATA_DIR, httpError, readJson, atomicWrite } from './files.js'
import { costOf, loadPrices } from './pricing.js'

const CACHE_FILE = path.join(DATA_DIR, 'sessions-cache.json')
const CACHE_VERSION = 6
const ROOTS = { claude: expand('~/.claude/projects'), codex: expand('~/.codex/sessions') }
const SCAN_TTL = 20000

let cache = null
let scanning = null
let lastScan = 0
let titles = new Map()

const day = ts => new Date(ts).toLocaleDateString('en-CA')
const hourKey = ts => `${day(ts)}|${new Date(ts).getHours()}`
const bump = (map, key, n = 1) => { map[key] = (map[key] || 0) + n }
const emptyTokens = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0 })

function addTokens(target, t) {
  target.input += t.input
  target.output += t.output
  target.cacheRead += t.cacheRead
  target.cacheWrite += t.cacheWrite
  target.cacheWrite1h = (target.cacheWrite1h || 0) + (t.cacheWrite1h || 0)
}

async function* lines(file) {
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity })
  for await (const line of rl) {
    if (!line) continue
    try {
      yield JSON.parse(line)
    } catch {}
  }
}

async function listJsonl(dir) {
  const out = []
  async function walk(d) {
    const entries = await fsp.readdir(d, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      const full = path.join(d, e.name)
      if (e.isDirectory()) await walk(full)
      else if (e.name.endsWith('.jsonl')) out.push(full)
    }
  }
  await walk(dir)
  return out
}

const promptText = content => {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) return content.filter(c => c.type === 'text' || c.type === 'input_text').map(c => c.text).join('\n')
  return ''
}

const resultSize = c => typeof c === 'string' ? c.length : Array.isArray(c) ? c.reduce((a, x) => a + (x.text?.length || (x.type === 'image' ? 6000 : 0)), 0) : c?.output ? String(c.output).length : c ? JSON.stringify(c).length : 0

const isNoise = text => !text || /^\s*<(command-|local-command|system-reminder|environment_context|user_instructions|permissions)/.test(text)

async function parseClaude(file) {
  const rel = path.relative(ROOTS.claude, file)
  const parts = rel.split(path.sep)
  const sub = parts.includes('subagents')
  const s = {
    agent: 'claude',
    id: rel,
    session: sub ? parts[parts.length - 3] : path.basename(file, '.jsonl'),
    sub,
    project: null,
    title: null,
    firstPrompt: null,
    start: null,
    end: null,
    prompts: 0,
    turns: 0,
    tools: 0,
    toolNames: {},
    toolErrors: 0,
    toolOut: {},
    baseline: 0,
    peak: 0,
    activity: {},
    buckets: {}
  }
  const usage = new Map()
  const toolIds = new Map()
  for await (const o of lines(file)) {
    if (o.type === 'ai-title' && o.aiTitle) s.title = o.aiTitle
    if (o.type === 'summary' && o.summary && !s.title) s.title = o.summary
    if (o.cwd && !s.project) s.project = o.cwd
    if (o.timestamp) {
      const t = Date.parse(o.timestamp)
      if (!s.start || t < s.start) s.start = t
      if (!s.end || t > s.end) s.end = t
    }
    if (o.type === 'user' && Array.isArray(o.message?.content)) {
      s.toolErrors += o.message.content.filter(c => c.type === 'tool_result' && c.is_error).length
      for (const c of o.message.content) if (c.type === 'tool_result') bump(s.toolOut, toolIds.get(c.tool_use_id) || 'unknown', resultSize(c.content))
    }
    if (o.type === 'user' && !o.isMeta && o.message) {
      const text = promptText(o.message.content)
      if (typeof o.message.content === 'string' || (Array.isArray(o.message.content) && o.message.content.some(c => c.type === 'text'))) {
        if (!isNoise(text)) {
          s.prompts++
          if (!s.firstPrompt) s.firstPrompt = text.slice(0, 300)
        }
      }
    }
    if (o.type === 'assistant' && o.message?.usage) {
      const m = o.message
      if (Array.isArray(m.content)) {
        for (const c of m.content) {
          if (c.type !== 'tool_use') continue
          s.tools++
          bump(s.toolNames, c.name)
          toolIds.set(c.id, c.name)
        }
      }
      const u = m.usage
      usage.set(m.id || o.requestId || o.uuid, {
        model: m.model || 'unknown',
        date: day(o.timestamp),
        hour: hourKey(o.timestamp),
        input: u.input_tokens || 0,
        output: u.output_tokens || 0,
        cacheRead: u.cache_read_input_tokens || 0,
        cacheWrite: u.cache_creation_input_tokens || 0,
        cacheWrite1h: u.cache_creation?.ephemeral_1h_input_tokens || 0
      })
    }
  }
  for (const u of usage.values()) {
    if (u.model === '<synthetic>') continue
    const context = u.input + u.cacheRead + u.cacheWrite
    s.baseline ||= context
    s.peak = Math.max(s.peak, context)
    s.turns++
    bump(s.activity, u.hour)
    const key = `${u.date}|${u.model}`
    addTokens(s.buckets[key] ??= emptyTokens(), u)
  }
  return s
}

async function parseCodex(file) {
  const rel = path.relative(ROOTS.codex, file)
  const s = {
    agent: 'codex',
    id: rel,
    session: null,
    sub: false,
    project: null,
    title: null,
    firstPrompt: null,
    start: null,
    end: null,
    prompts: 0,
    turns: 0,
    tools: 0,
    toolNames: {},
    toolErrors: 0,
    toolOut: {},
    baseline: 0,
    peak: 0,
    activity: {},
    buckets: {}
  }
  const callIds = new Map()
  let model = 'unknown'
  let prev = { input: 0, cached: 0, output: 0 }
  for await (const o of lines(file)) {
    const p = o.payload || {}
    if (o.timestamp) {
      const t = Date.parse(o.timestamp)
      if (!s.start || t < s.start) s.start = t
      if (!s.end || t > s.end) s.end = t
    }
    if (o.type === 'session_meta') {
      s.session = p.parent_thread_id || p.id
      s.sub = Boolean(p.parent_thread_id)
      if (p.cwd) s.project = p.cwd
    }
    if (o.type === 'turn_context') {
      if (p.model) model = p.model
      if (p.cwd && !s.project) s.project = p.cwd
    }
    if (o.type === 'response_item' && p.type === 'message' && p.role === 'user') {
      const text = promptText(p.content)
      if (!isNoise(text)) {
        s.prompts++
        if (!s.firstPrompt) s.firstPrompt = text.slice(0, 300)
      }
    }
    if (o.type === 'response_item' && /call$/.test(p.type || '')) {
      s.tools++
      bump(s.toolNames, p.name || p.type)
      if (p.call_id) callIds.set(p.call_id, p.name || p.type)
    }
    if (o.type === 'response_item' && /output$/.test(p.type || '') && p.call_id) bump(s.toolOut, callIds.get(p.call_id) || 'unknown', resultSize(p.output))
    if (o.type === 'event_msg' && p.type === 'token_count' && p.info?.total_token_usage) {
      const t = p.info.total_token_usage
      const ctx = p.info.last_token_usage?.input_tokens || 0
      if (ctx) {
        s.baseline ||= ctx
        s.peak = Math.max(s.peak, ctx)
      }
      const cur = { input: t.input_tokens || 0, cached: t.cached_input_tokens || 0, output: t.output_tokens || 0 }
      if (cur.input === prev.input && cur.output === prev.output) continue
      s.turns++
      bump(s.activity, hourKey(o.timestamp))
      const delta = {
        input: Math.max(0, cur.input - cur.cached - (prev.input - prev.cached)),
        cacheRead: Math.max(0, cur.cached - prev.cached),
        output: Math.max(0, cur.output - prev.output),
        cacheWrite: 0
      }
      prev = cur
      addTokens(s.buckets[`${day(o.timestamp)}|${model}`] ??= emptyTokens(), delta)
    }
  }
  return s
}

async function loadTitles() {
  const titles = new Map()
  const file = expand('~/.codex/session_index.jsonl')
  if (!fs.existsSync(file)) return titles
  for await (const o of lines(file)) if (o.id && o.thread_name) titles.set(o.id, o.thread_name)
  return titles
}

export async function scanFiles(prev) {
  const cache = prev?.version === CACHE_VERSION ? prev : { version: CACHE_VERSION, files: {} }
  const titles = await loadTitles()
  const seen = new Set()
  let changed = false
  for (const [agentId, root] of Object.entries(ROOTS)) {
    for (const file of await listJsonl(root)) {
      seen.add(file)
      const stat = await fsp.stat(file).catch(() => null)
      if (!stat) continue
      const hit = cache.files[file]
      if (hit && hit.mtime === stat.mtimeMs && hit.size === stat.size ) continue
      const summary = agentId === 'claude' ? await parseClaude(file) : await parseCodex(file)
      cache.files[file] = { mtime: stat.mtimeMs, size: stat.size, summary }
      changed = true
    }
  }
  for (const f of Object.keys(cache.files)) {
    if (!seen.has(f)) {
      delete cache.files[f]
      changed = true
    }
  }
  return { cache, titles, changed }
}

function scanInWorker(prev) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./scan-worker.js', import.meta.url), { workerData: prev })
    worker.once('message', resolve)
    worker.once('error', reject)
    worker.once('exit', code => code && reject(new Error(`Scan worker exited ${code}`)))
  })
}

async function scan() {
  cache ??= await readJson(CACHE_FILE, null)
  const out = await scanInWorker(cache).catch(() => scanFiles(cache))
  cache = out.cache
  titles = out.titles
  if (out.changed) await atomicWrite(CACHE_FILE, JSON.stringify(cache))
  lastScan = Date.now()
  return cache
}

export function markStale() {
  lastScan = 0
}

export async function ensureScan(force = false) {
  if (!force && cache && Date.now() - lastScan < SCAN_TTL) return cache
  scanning ??= scan().finally(() => {
    scanning = null
  })
  return cache && !force ? cache : scanning
}

export function bucketCost(buckets) {
  let cost = 0
  let unpriced = 0
  for (const [key, t] of Object.entries(buckets)) {
    const c = costOf(t, key.split('|')[1])
    if (c == null) unpriced += t.input + t.output + t.cacheRead + t.cacheWrite
    else cost += c
  }
  return { cost, unpriced }
}

export async function summaries() {
  await loadPrices()
  return Object.values((await ensureScan()).files).map(f => f.summary)
}

const totalOf = buckets => {
  const t = emptyTokens()
  for (const b of Object.values(buckets)) addTokens(t, b)
  return t
}

export async function listSessions() {
  await loadPrices()
  const c = await ensureScan()
  const byKey = new Map()
  for (const { summary: s, size } of Object.values(c.files)) {
    const key = `${s.agent}:${s.session || s.id}`
    const tokens = totalOf(s.buckets)
    const models = [...new Set(Object.keys(s.buckets).map(k => k.split('|')[1]))]
    const { cost } = bucketCost(s.buckets)
    if (s.agent === 'codex' && !s.title) s.title = titles.get(s.session) || null
    const row = byKey.get(key)
    if (!row) {
      byKey.set(key, { ...s, buckets: undefined, activity: undefined, toolNames: undefined, toolOut: undefined, cost, tokens, models, size, subagents: s.sub ? 1 : 0, file: s.sub ? null : s.id })
      continue
    }
    addTokens(row.tokens, tokens)
    row.cost += cost
    row.toolErrors += s.toolErrors
    row.models = [...new Set([...row.models, ...models])]
    row.size += size
    row.turns += s.turns
    row.tools += s.tools
    row.start = Math.min(row.start ?? Infinity, s.start ?? Infinity)
    row.end = Math.max(row.end ?? 0, s.end ?? 0)
    if (s.sub) row.subagents++
    else Object.assign(row, { id: s.id, file: s.id, title: s.title || row.title, firstPrompt: s.firstPrompt || row.firstPrompt, prompts: s.prompts, project: s.project || row.project, sub: false })
  }
  return [...byKey.values()].filter(r => r.file || r.tokens.output).sort((a, b) => (b.end || 0) - (a.end || 0))
}

export async function usage() {
  await loadPrices()
  const c = await ensureScan()
  const days = {}
  const models = {}
  const projects = {}
  const agents = {}
  const total = { ...emptyTokens(), cost: 0 }
  const add = (target, t, cost) => {
    addTokens(target, t)
    target.cost = (target.cost || 0) + cost
  }
  for (const { summary: s } of Object.values(c.files)) {
    for (const [key, t] of Object.entries(s.buckets)) {
      const [date, model] = key.split('|')
      const cost = costOf(t, model) || 0
      const d = days[date] ??= { date, ...emptyTokens(), byAgent: {}, costByAgent: {} }
      add(d, t, cost)
      d.byAgent[s.agent] = (d.byAgent[s.agent] || 0) + t.input + t.output + t.cacheRead + t.cacheWrite
      d.costByAgent[s.agent] = (d.costByAgent[s.agent] || 0) + cost
      add(models[model] ??= { model, agent: s.agent, priced: costOf(t, model) != null, ...emptyTokens() }, t, cost)
      add(projects[s.project || 'unknown'] ??= { project: s.project || 'unknown', ...emptyTokens() }, t, cost)
      add(agents[s.agent] ??= { agent: s.agent, ...emptyTokens() }, t, cost)
      add(total, t, cost)
    }
  }
  const sum = t => t.input + t.output + t.cacheRead + t.cacheWrite
  const sorted = o => Object.values(o).map(x => ({ ...x, total: sum(x) })).sort((a, b) => b.total - a.total)
  return {
    total: { ...total, total: sum(total) },
    days: Object.values(days).map(x => ({ ...x, total: sum(x) })).sort((a, b) => a.date.localeCompare(b.date)),
    models: sorted(models),
    projects: sorted(projects).map(p => ({ ...p, project: tilde(p.project) })),
    agents: sorted(agents),
    sessions: Object.keys(c.files).length,
    scannedAt: lastScan
  }
}

function resolveSession(agentId, id) {
  const root = ROOTS[agentId]
  if (!root) throw httpError(404, 'Unknown agent')
  const full = path.resolve(root, id)
  if (!full.startsWith(root + path.sep) || !full.endsWith('.jsonl')) throw httpError(400, 'Bad session id')
  if (!fs.existsSync(full)) throw httpError(404, 'Session not found')
  return full
}

const clip = (text, n) => text.length > n ? `${text.slice(0, n)}…` : text

const toolSummary = input => {
  if (!input || typeof input !== 'object') return String(input ?? '')
  return clip(input.command || input.file_path || input.pattern || input.url || input.description || input.prompt || JSON.stringify(input), 400)
}

export async function transcript(agentId, id) {
  const file = resolveSession(agentId, id)
  const items = []
  if (agentId === 'claude') {
    for await (const o of lines(file)) {
      const content = o.message?.content
      if (o.type === 'user' && !o.isMeta) {
        if (typeof content === 'string') items.push({ role: isNoise(content) ? 'meta' : 'user', text: clip(content, 6000), time: o.timestamp })
        else if (Array.isArray(content)) {
          for (const c of content) {
            if (c.type === 'text') items.push({ role: isNoise(c.text) ? 'meta' : 'user', text: clip(c.text, 6000), time: o.timestamp })
            if (c.type === 'tool_result') items.push({ role: 'result', text: clip(promptText(c.content) || String(c.content ?? ''), 1500), error: c.is_error, time: o.timestamp })
          }
        }
      }
      if (o.type === 'assistant' && Array.isArray(content)) {
        for (const c of content) {
          if (c.type === 'text' && c.text.trim()) items.push({ role: 'assistant', text: clip(c.text, 8000), time: o.timestamp, model: o.message.model })
          if (c.type === 'tool_use') items.push({ role: 'tool', name: c.name, text: toolSummary(c.input), time: o.timestamp })
        }
      }
    }
  } else {
    for await (const o of lines(file)) {
      const p = o.payload || {}
      if (o.type !== 'response_item') continue
      if (p.type === 'message' && (p.role === 'user' || p.role === 'assistant')) {
        const text = (p.content || []).map(c => c.text || '').join('\n')
        if (text.trim()) items.push({ role: p.role === 'user' && isNoise(text) ? 'meta' : p.role, text: clip(text, 8000), time: o.timestamp })
      }
      if (/call$/.test(p.type || '')) {
        let args = p.arguments ?? p.input
        try {
          args = JSON.parse(args)
        } catch {}
        items.push({ role: 'tool', name: p.name, text: toolSummary(args), time: o.timestamp })
      }
      if (/call_output$/.test(p.type || '')) {
        const out = typeof p.output === 'string' ? p.output : JSON.stringify(p.output)
        items.push({ role: 'result', text: clip(out || '', 1500), time: o.timestamp })
      }
    }
  }
  return { items: items.slice(-1500), total: items.length, path: tilde(file) }
}

export async function prompts(limit = 400) {
  const out = []
  const claude = expand('~/.claude/history.jsonl')
  if (fs.existsSync(claude)) {
    for await (const o of lines(claude)) out.push({ agent: 'claude', text: o.display, time: o.timestamp, project: o.project && tilde(o.project), session: o.sessionId })
  }
  const codex = expand('~/.codex/history.jsonl')
  if (fs.existsSync(codex)) {
    for await (const o of lines(codex)) out.push({ agent: 'codex', text: o.text, time: o.ts * 1000, session: o.session_id })
  }
  return out.filter(p => p.text).sort((a, b) => b.time - a.time).slice(0, limit).map(p => ({ ...p, text: clip(p.text, 600) }))
}
