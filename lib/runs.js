import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import readline from 'node:readline'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { DATA_DIR, HOME, expand, tilde, httpError, readJson } from './files.js'
import { ENV_PATH } from './manager.js'
import { providerRuntime, listProviders } from './providers.js'
import { getSettings } from './settings.js'
import { costOf, loadPrices } from './pricing.js'
import { broadcast } from './ws.js'
import { killTree, childEnv } from './platform.js'
import { ATTACH_DIR, checkAttachments } from './attachments.js'
import { sessionContext, restoreCost, claudeSpend } from './promptcache.js'
import { startEngine, keepInfo } from './cacheengine.js'

const RUNS_DIR = path.join(DATA_DIR, 'runs')
const PERMISSIONS = {
  claude: ['auto', 'acceptEdits', 'plan', 'bypassPermissions'],
  codex: ['auto', 'read-only', 'workspace-write', 'full']
}
const EFFORTS = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['minimal', 'low', 'medium', 'high', 'xhigh']
}
const CODEX_FIRST = { auto: ['--approve-for-me'], 'read-only': ['-s', 'read-only'], 'workspace-write': ['-s', 'workspace-write'], full: ['--dangerously-bypass-approvals-and-sandbox'] }
const CODEX_RESUME = { auto: ['-c', 'sandbox_mode="workspace-write"'], 'read-only': ['-c', 'sandbox_mode="read-only"'], 'workspace-write': ['-c', 'sandbox_mode="workspace-write"'], full: ['--dangerously-bypass-approvals-and-sandbox'] }
const ACTIVE = new Set(['queued', 'running'])
const MODEL_PATTERN = /^[\w.:/@[\]-]{1,120}$/

const runs = new Map()
const procs = new Map()
const queue = []
const writes = new Map()
const deltas = new Map()
const run$ = promisify(execFile)

const newId = () => `${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`
const clip = (text, n) => (text = String(text ?? '')).length > n ? `${text.slice(0, n)}…` : text
const metaFile = id => path.join(RUNS_DIR, `${id}.json`)
const eventsFile = id => path.join(RUNS_DIR, `${id}.jsonl`)
const emptyTokens = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })

const summary = input => {
  if (!input || typeof input !== 'object') return clip(input, 300)
  return clip(input.command || input.file_path || input.pattern || input.url || input.description || input.prompt || JSON.stringify(input), 300)
}

const cacheInfo = r => r.context?.tokens ? { ...r.context, at: Math.max(r.context.at || 0, r.warmedAt || 0), ...restoreCost(r.context.tokens, r.context.model || r.liveModel || r.model || codexDefault, keepInfo(r).ttl), ...keepInfo(r) } : null
const publicRun = ({ pending, pendingFiles, stopping, pid, failure, context, claudeTotal, costFromLog, costVersion, ...r }) => ({ ...r, cache: cacheInfo({ ...r, context }), running: procs.has(r.id) })

async function refreshContext(run) {
  if (!run.sessionId) return
  const ctx = await sessionContext(run.agent, run.sessionId, run.liveModel || run.model || codexDefault).catch(() => null)
  if (ctx && !ACTIVE.has(run.status)) update(run, { context: { tokens: ctx.tokens, model: ctx.model, ttl: ctx.ttl ?? null, at: ctx.at || run.endedAt } })
}

const COST_VERSION = 2

async function fixCostFromLog(run, since) {
  const spend = await claudeSpend(run.sessionId, since)
  return spend ? spend.cost : 0
}

async function repairCost(run) {
  if (run.agent !== 'claude' || run.costVersion === COST_VERSION) return
  const spend = run.sessionId && await claudeSpend(run.sessionId, run.createdAt)
  update(run, { costVersion: COST_VERSION, ...(spend ? { cost: spend.cost, tokens: spend.tokens } : {}) })
}

function save(run) {
  const prev = writes.get(run.id) || Promise.resolve()
  const next = prev.then(async () => {
    await fsp.mkdir(RUNS_DIR, { recursive: true })
    const { pending, pendingFiles, stopping, ...data } = run
    await fsp.writeFile(metaFile(run.id), JSON.stringify(data))
  }).catch(() => {})
  writes.set(run.id, next)
  return next
}

function update(run, patch) {
  Object.assign(run, patch)
  save(run)
  broadcast({ type: 'run.update', run: publicRun(run) })
}

function flushDelta(id) {
  const d = deltas.get(id)
  if (!d) return
  clearTimeout(d.timer)
  deltas.delete(id)
  broadcast({ type: 'run.event', id, event: { kind: 'delta', text: d.text, t: Date.now() } })
}

function emit(run, event) {
  if (event.kind === 'delta') {
    const d = deltas.get(run.id)
    if (d) d.text += event.text
    else deltas.set(run.id, { text: event.text, timer: setTimeout(() => flushDelta(run.id), 60) })
    return
  }
  flushDelta(run.id)
  const e = { ...event, t: Date.now() }
  fs.appendFile(eventsFile(run.id), `${JSON.stringify(e)}\n`, () => {})
  broadcast({ type: 'run.event', id: run.id, event: e })
}

function addUsage(run, tokens, cost) {
  const t = { ...run.tokens }
  for (const k of Object.keys(t)) t[k] += tokens[k] || 0
  return { tokens: t, cost: run.cost + (cost || 0) }
}

const withFiles = (prompt, files) => files.length ? `${prompt}\n\nAttached files, read them:\n${files.map(f => `- ${f.path}`).join('\n')}` : prompt

async function buildCommand(run, prompt, files = []) {
  const runtime = await providerRuntime(run.providerId, run.agent)
  const resume = Boolean(run.sessionId)
  if (run.agent === 'claude') {
    const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-mode', run.permission]
    if (run.model) args.push('--model', run.model)
    if (run.effort) args.push('--effort', run.effort)
    if (resume) args.push('--resume', run.sessionId)
    else if (run.worktree) args.push('--worktree', `hub-${run.id}`)
    if (files.length) args.push('--add-dir', ATTACH_DIR)
    return { bin: 'claude', args, env: runtime.env, input: withFiles(prompt, files) }
  }
  const args = resume ? ['exec', 'resume', '--json', '--skip-git-repo-check', ...CODEX_RESUME[run.permission]] : ['exec', '--json', '--skip-git-repo-check', ...CODEX_FIRST[run.permission]]
  if (run.model) args.push('-m', run.model)
  if (run.effort) args.push('-c', `model_reasoning_effort="${run.effort}"`)
  if (runtime.provider.oss) args.push(...(resume ? ['-c', `model_provider="${runtime.provider.oss}"`] : runtime.args))
  else args.push(...runtime.args)
  for (const f of files.filter(x => x.image)) args.push(`--image=${f.path}`)
  if (resume) args.push(run.sessionId, '-')
  else {
    if (run.worktree) args.push('--worktree')
    args.push('-C', run.cwd, '-')
  }
  return { bin: 'codex', args, env: runtime.env, input: withFiles(prompt, files.filter(f => !f.image)) }
}

function claudeLine(run, o) {
  if (o.type === 'system' && o.subtype === 'compact_boundary') {
    const m = o.compact_metadata || {}
    return emit(run, { kind: 'compact', before: m.pre_tokens || 0, after: m.post_tokens || 0 })
  }
  if (o.type === 'system' && o.subtype === 'init') {
    update(run, { sessionId: o.session_id, cwdActual: o.cwd, liveModel: o.model })
    return emit(run, { kind: 'init', model: o.model, cwd: tilde(o.cwd || '') })
  }
  if (o.type === 'stream_event' && !o.parent_tool_use_id) {
    const e = o.event
    if (e?.type === 'content_block_delta' && e.delta?.type === 'text_delta') emit(run, { kind: 'delta', text: e.delta.text })
    return
  }
  if (o.type === 'assistant' && Array.isArray(o.message?.content)) {
    const sub = Boolean(o.parent_tool_use_id)
    for (const c of o.message.content) {
      if (c.type === 'text' && c.text.trim() && !sub) emit(run, { kind: 'text', text: clip(c.text, 20000) })
      if (c.type === 'tool_use') emit(run, { kind: 'tool', name: c.name, text: summary(c.input), sub })
    }
    return
  }
  if (o.type === 'user' && Array.isArray(o.message?.content) && !o.parent_tool_use_id) {
    for (const c of o.message.content) {
      if (c.type !== 'tool_result') continue
      const text = Array.isArray(c.content) ? c.content.map(x => x.text || '').join('\n') : c.content
      emit(run, { kind: 'result', text: clip(text, 2000), error: Boolean(c.is_error) })
    }
    return
  }
  if (o.type === 'result') {
    const u = o.usage || {}
    const tokens = { input: u.input_tokens || 0, output: u.output_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, cacheWrite: u.cache_creation_input_tokens || 0 }
    const total = o.total_cost_usd || 0
    const base = run.claudeTotal ?? (run.turns === 1 && !run.resumed ? 0 : null)
    const cost = base == null ? null : Math.max(0, total - base)
    run.claudeTotal = total
    run.costFromLog = cost == null
    update(run, addUsage(run, tokens, cost))
    if (o.is_error) run.failure = clip(o.result || o.subtype, 500)
    emit(run, { kind: 'done', cost, error: o.is_error ? run.failure : null, ms: o.duration_ms })
  }
}

let codexDefault = null

function codexLine(run, o) {
  if (o.type === 'thread.started') {
    update(run, { sessionId: o.thread_id })
    return emit(run, { kind: 'init', model: run.model || codexDefault, cwd: run.project })
  }
  const item = o.item || {}
  if (o.type === 'item.started') {
    if (item.type === 'command_execution') emit(run, { kind: 'tool', name: 'shell', text: clip(item.command, 300) })
    if (item.type === 'mcp_tool_call') emit(run, { kind: 'tool', name: `${item.server}.${item.tool}`, text: summary(item.arguments) })
    if (item.type === 'web_search') emit(run, { kind: 'tool', name: 'search', text: clip(item.query, 300) })
    return
  }
  if (o.type === 'item.completed') {
    if (item.type === 'agent_message') emit(run, { kind: 'text', text: clip(item.text, 20000) })
    if (item.type === 'command_execution') emit(run, { kind: 'result', text: clip(item.aggregated_output, 2000), error: item.exit_code != null && item.exit_code !== 0 })
    if (item.type === 'file_change') emit(run, { kind: 'tool', name: 'edit', text: clip((item.changes || []).map(c => `${c.kind} ${tilde(c.path)}`).join(', '), 300) })
    if (item.type === 'todo_list') emit(run, { kind: 'plan', items: (item.items || []).map(i => ({ text: i.text, done: i.completed })) })
    if (item.type === 'error') emit(run, { kind: 'error', text: clip(item.message, 1000) })
    return
  }
  if (o.type === 'turn.completed') {
    const u = o.usage || {}
    const cached = u.cached_input_tokens || 0
    const tokens = { input: Math.max(0, (u.input_tokens || 0) - cached), output: u.output_tokens || 0, cacheRead: cached, cacheWrite: u.cache_write_input_tokens || 0 }
    const cost = costOf(tokens, run.model || codexDefault) || 0
    update(run, addUsage(run, tokens, cost))
    return emit(run, { kind: 'done', cost, error: null })
  }
  if (o.type === 'turn.failed' || o.type === 'error') {
    run.failure = clip(o.error?.message || o.message || 'Turn failed', 1000)
    emit(run, { kind: 'error', text: run.failure })
  }
}

async function start(run) {
  const prompt = run.pending
  const files = run.pendingFiles || []
  run.pending = null
  run.pendingFiles = null
  run.failure = null
  let cmd
  try {
    cmd = await buildCommand(run, prompt, files)
  } catch (e) {
    emit(run, { kind: 'error', text: e.message })
    update(run, { status: 'failed', error: e.message, endedAt: Date.now() })
    return pump()
  }
  const child = spawn(cmd.bin, cmd.args, {
    cwd: run.cwdActual && fs.existsSync(run.cwdActual) ? run.cwdActual : run.cwd,
    env: childEnv({ PATH: ENV_PATH, ...cmd.env }),
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe']
  })
  procs.set(run.id, child)
  run.pid = child.pid
  update(run, { status: 'running', startedAt: run.startedAt || Date.now(), turnStartedAt: Date.now(), turns: run.turns + 1, error: null })
  child.stdin.on('error', () => {})
  child.stdin.end(cmd.input)
  let stderr = ''
  child.stderr.on('data', d => {
    stderr = (stderr + d).slice(-4000)
  })
  const parse = run.agent === 'claude' ? claudeLine : codexLine
  readline.createInterface({ input: child.stdout }).on('line', line => {
    if (!line.trim()) return
    try {
      parse(run, JSON.parse(line))
    } catch {
      emit(run, { kind: 'log', text: clip(line, 1000) })
    }
  })
  child.on('error', e => {
    run.failure = e.code === 'ENOENT' ? `${cmd.bin} is not installed` : e.message
  })
  child.on('close', code => {
    procs.delete(run.id)
    const tail = stderr.trim().split('\n').slice(-6).join('\n')
    if (run.stopping) {
      run.stopping = false
      emit(run, { kind: 'status', text: 'Stopped' })
      update(run, { status: 'stopped', endedAt: Date.now() })
    } else if (code === 0 && !run.failure) {
      update(run, { status: 'done', endedAt: Date.now() })
    } else {
      const error = run.failure || tail || `Exited with code ${code}`
      emit(run, { kind: 'error', text: clip(error, 2000) })
      update(run, { status: 'failed', error: clip(error, 500), endedAt: Date.now() })
    }
    if (run.costFromLog) {
      run.costFromLog = false
      fixCostFromLog(run, run.turnStartedAt).then(cost => update(run, { cost: run.cost + cost }))
    }
    refreshContext(run)
    pump()
  })
}

const PING_PROMPT = 'Cache keep-alive ping. Reply with only: ok'
const PING_TIMEOUT_MS = 120000

const idleClaudeRuns = () => [...runs.values()].filter(r => r.agent === 'claude' && r.sessionId && r.context?.tokens && !ACTIVE.has(r.status) && !procs.has(r.id))

async function pingRun(run) {
  const runtime = await providerRuntime(run.providerId, run.agent)
  const args = ['-p', '--output-format', 'json', '--permission-mode', run.permission, '--resume', run.sessionId, '--fork-session', '--no-session-persistence', '--max-turns', '1']
  if (run.model) args.push('--model', run.model)
  const { stdout } = await new Promise((resolve, reject) => {
    const child = spawn('claude', args, {
      cwd: run.cwdActual && fs.existsSync(run.cwdActual) ? run.cwdActual : run.cwd,
      env: childEnv({ PATH: ENV_PATH, ...runtime.env }),
      stdio: ['pipe', 'pipe', 'pipe']
    })
    let out = ''
    let err = ''
    const timer = setTimeout(() => child.kill('SIGTERM'), PING_TIMEOUT_MS)
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (err = (err + d).slice(-2000)))
    child.on('error', reject)
    child.on('close', code => {
      clearTimeout(timer)
      if (code === 0 || out.trim()) resolve({ stdout: out })
      else reject(new Error(err.trim() || `Exited with code ${code}`))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(PING_PROMPT)
  })
  return JSON.parse(stdout.trim().split('\n').pop())
}

async function pump() {
  const { maxParallel } = await getSettings()
  while (queue.length && procs.size < maxParallel) {
    const run = runs.get(queue.shift())
    if (run?.status === 'queued') await start(run)
  }
}

async function validDir(dir) {
  const full = path.resolve(expand(String(dir || '')))
  if (full !== HOME && !full.startsWith(HOME + path.sep)) throw httpError(400, 'Project must be inside your home folder')
  const st = await fsp.stat(full).catch(() => null)
  if (!st?.isDirectory()) throw httpError(400, 'Project folder not found')
  return full
}

export async function createRun(body) {
  const agent = body?.agent
  if (!PERMISSIONS[agent]) throw httpError(400, 'Pick Claude or Codex')
  const files = await checkAttachments(body.attachments)
  const prompt = String(body.prompt || '').trim() || (files.length ? 'Look at the attached files.' : '')
  if (!prompt) throw httpError(400, 'Write a prompt')
  if (prompt.length > 100000) throw httpError(400, 'Prompt is too long')
  const permission = PERMISSIONS[agent].includes(body.permission) ? body.permission : 'auto'
  const model = body.model ? String(body.model).trim() : ''
  const effort = EFFORTS[agent].includes(body.effort) ? body.effort : ''
  if (model && !MODEL_PATTERN.test(model)) throw httpError(400, 'Bad model name')
  const resume = body.resume ? String(body.resume) : null
  if (resume && !/^[\w-]{6,80}$/.test(resume)) throw httpError(400, 'Bad session id')
  const cwd = await validDir(body.project)
  const { providers } = await listProviders()
  const provider = providers.find(p => p.id === body.providerId && p.agent === agent) || providers.find(p => p.agent === agent && p.builtin && !p.local)
  const run = {
    id: newId(),
    agent,
    providerId: provider.id,
    providerName: provider.name,
    model,
    effort,
    permission,
    worktree: Boolean(body.worktree) && !resume,
    cwd,
    project: tilde(cwd),
    title: clip(String(body.title || prompt).split('\n')[0], 90),
    source: body.source && typeof body.source === 'object' ? { kind: String(body.source.kind || ''), label: clip(body.source.label, 200), file: body.source.file || null, line: body.source.line ?? null } : null,
    status: 'queued',
    sessionId: resume,
    resumed: Boolean(resume),
    costVersion: COST_VERSION,
    cwdActual: null,
    turns: 0,
    cost: 0,
    tokens: emptyTokens(),
    createdAt: Date.now(),
    startedAt: null,
    endedAt: null,
    error: null,
    pending: prompt,
    pendingFiles: files
  }
  runs.set(run.id, run)
  emit(run, { kind: 'user', text: clip(prompt, 20000), files: files.map(({ name, path: p, image }) => ({ name, path: p, image })) })
  update(run, {})
  queue.push(run.id)
  pump()
  return publicRun(run)
}

export async function reply(id, text, attachments) {
  const run = runs.get(id)
  if (!run) throw httpError(404, 'Run not found')
  if (ACTIVE.has(run.status)) throw httpError(409, 'Run is busy')
  if (!run.sessionId) throw httpError(409, 'No session to continue')
  const files = await checkAttachments(attachments)
  const prompt = String(text || '').trim() || (files.length ? 'Look at the attached files.' : '')
  if (!prompt) throw httpError(400, 'Write a message')
  emit(run, { kind: 'user', text: clip(prompt, 20000), files: files.map(({ name, path: p, image }) => ({ name, path: p, image })) })
  run.pending = prompt
  run.pendingFiles = files
  update(run, { status: 'queued', error: null, endedAt: null })
  queue.push(run.id)
  pump()
  return publicRun(run)
}

const killGroup = killTree

export function stopRun(id) {
  const run = runs.get(id)
  if (!run) throw httpError(404, 'Run not found')
  if (run.status === 'queued') {
    queue.splice(queue.indexOf(id), 1)
    emit(run, { kind: 'status', text: 'Stopped' })
    update(run, { status: 'stopped', endedAt: Date.now() })
    return publicRun(run)
  }
  const child = procs.get(id)
  if (!child) throw httpError(409, 'Run is not running')
  run.stopping = true
  killGroup(child.pid, 'SIGINT')
  setTimeout(() => procs.has(id) && killGroup(child.pid, 'SIGTERM'), 4000).unref()
  setTimeout(() => procs.has(id) && killGroup(child.pid, 'SIGKILL'), 10000).unref()
  return publicRun(run)
}

export async function deleteRun(id) {
  const run = runs.get(id)
  if (!run) throw httpError(404, 'Run not found')
  if (ACTIVE.has(run.status)) throw httpError(409, 'Stop the run first')
  runs.delete(id)
  await writes.get(id)
  await Promise.all([fsp.rm(metaFile(id), { force: true }), fsp.rm(eventsFile(id), { force: true })])
  broadcast({ type: 'run.delete', id })
  return { ok: true }
}

export function listRuns() {
  return [...runs.values()].sort((a, b) => b.createdAt - a.createdAt).map(publicRun)
}

export async function getRun(id) {
  const run = runs.get(id)
  if (!run) throw httpError(404, 'Run not found')
  const raw = await fsp.readFile(eventsFile(id), 'utf8').catch(() => '')
  const events = raw.split('\n').filter(Boolean).slice(-3000).map(l => {
    try {
      return JSON.parse(l)
    } catch {
      return null
    }
  }).filter(Boolean)
  return { run: publicRun(run), events }
}

export const runOptions = async () => ({ permissions: PERMISSIONS, efforts: EFFORTS, ...(await listProviders()), maxParallel: (await getSettings()).maxParallel })

async function isAgentProcess(pid) {
  const { stdout } = await run$('ps', ['-p', String(pid), '-o', 'command=']).catch(() => ({ stdout: '' }))
  return /\b(claude|codex)\b/.test(stdout)
}

export async function initRuns() {
  await fsp.mkdir(RUNS_DIR, { recursive: true })
  await loadPrices()
  codexDefault = (await listProviders()).defaults.codex
  const files = await fsp.readdir(RUNS_DIR).catch(() => [])
  for (const f of files.filter(f => f.endsWith('.json'))) {
    const run = await readJson(path.join(RUNS_DIR, f), null)
    if (!run?.id) continue
    if (ACTIVE.has(run.status)) {
      if (run.pid && await isAgentProcess(run.pid)) killGroup(run.pid, 'SIGTERM')
      run.status = 'interrupted'
      run.endedAt = Date.now()
      save(run)
    }
    runs.set(run.id, run)
  }
  for (const run of runs.values()) repairCost(run).catch(() => {})
  for (const run of [...runs.values()].filter(r => r.sessionId && r.context?.ttl === undefined).sort((a, b) => b.createdAt - a.createdAt).slice(0, 30)) refreshContext(run)
  await startEngine({ targets: idleClaudeRuns, ping: pingRun, patch: update })
}
