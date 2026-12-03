import fsp from 'node:fs/promises'
import path from 'node:path'
import { expand, tilde, httpError, writeText, readJson, DATA_DIR } from './files.js'
import { listSessions } from './sessions.js'

const LOG_ROOT = expand('~/.agents/conversations')
const INDEX_LINE = /^- (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) · ([^·]+?) · ([^·]+?) · \[(.+?)\]\((.+?)\) · (.+?)(?: · next: (.*))?$/
const CHECKBOX = /^(\s*[-*] \[)([ xX])(\] )(.+)$/
const DOC_DIRS = ['', 'docs', 'doc', 'Docs', '.github']
const TASK_RX = /^(tasks?|todo|todos|checklist|backlog)\.md$/i
const PLAN_RX = /^(plan|roadmap|development[-_ ]?plan|implementation[-_ ]?plan|dev[-_ ]?plan)\.md$/i
const FOLLOW_FILE_RX = /^(follow[-_ ]?ups?|next[-_ ]?steps?|next)\.md$/i
const FOLLOW_HEAD = /follow[-_ ]?ups?|next steps?/i
const MD_RX = /\.md$/i
const FOLLOW_DIRS = ['', 'docs', 'doc', 'Docs']

async function findDocs(full, rx) {
  const out = []
  for (const d of DOC_DIRS) {
    const names = await fsp.readdir(path.join(full, d)).catch(() => [])
    for (const n of names.filter(n => rx.test(n)).sort()) out.push(path.join(full, d, n))
  }
  return out
}

const read = file => fsp.readFile(file, 'utf8').catch(() => null)

function checkboxes(text, { section } = {}) {
  const items = []
  let inside = !section
  text.split('\n').forEach((line, i) => {
    if (section && /^#{1,6} /.test(line)) inside = section.test(line)
    if (!inside) return
    const m = line.match(CHECKBOX)
    if (m) items.push({ line: i, text: m[4].trim(), done: m[2] !== ' ' })
  })
  return items
}

export async function logs() {
  const index = await read(path.join(LOG_ROOT, 'INDEX.md'))
  if (!index) return { logs: [], followups: [] }
  const entries = index.split('\n').map(l => l.match(INDEX_LINE)).filter(Boolean).map(m => ({
    time: Date.parse(m[1].replace(' ', 'T')),
    tool: m[2].trim(),
    status: m[3].trim(),
    title: m[4],
    file: path.join(LOG_ROOT, m[5]),
    project: m[6].trim(),
    next: m[7]?.trim() || ''
  }))
  const seen = new Set()
  const unique = entries.filter(e => !seen.has(e.file) && seen.add(e.file))
  const followups = []
  await Promise.all(unique.map(async e => {
    const text = await read(e.file)
    if (!text) return
    e.exists = true
    const items = checkboxes(text, { section: /follow-?ups/i })
    e.open = items.filter(i => !i.done).length
    e.closed = items.length - e.open
    for (const item of items) followups.push({ ...item, file: tilde(e.file), title: e.title, project: e.project, time: e.time, tool: e.tool })
  }))
  return {
    logs: unique.map(e => ({ ...e, file: tilde(e.file) })).sort((a, b) => b.time - a.time),
    followups: followups.sort((a, b) => a.done - b.done || b.time - a.time)
  }
}

async function toggleLine(full, line, done) {
  const text = await read(full)
  if (text == null) throw httpError(404, 'File not found')
  const lines = text.split('\n')
  const m = lines[line]?.match(CHECKBOX)
  if (!m) throw httpError(409, 'File changed, refresh and try again')
  lines[line] = `${m[1]}${done ? 'x' : ' '}${m[3]}${m[4]}`
  return writeText(full, lines.join('\n'), { trusted: true })
}

export async function toggleFollowup(file, line, done) {
  const full = path.resolve(expand(String(file || '')))
  if (!full.startsWith(LOG_ROOT + path.sep) || !full.endsWith('.md')) throw httpError(400, 'Not a conversation log')
  return toggleLine(full, Number(line), Boolean(done))
}

async function docFollowups(full, taskFile) {
  const out = []
  const seen = new Set()
  for (const d of FOLLOW_DIRS) {
    const real = await fsp.realpath(path.join(full, d)).catch(() => null)
    if (!real || seen.has(real)) continue
    seen.add(real)
    const names = (await fsp.readdir(real).catch(() => [])).filter(n => MD_RX.test(n)).sort()
    for (const n of names) {
      const file = path.join(full, d, n)
      if (file === taskFile) continue
      const text = await read(file)
      if (!text) continue
      const whole = PLAN_RX.test(n) || FOLLOW_FILE_RX.test(n)
      const items = whole ? checkboxes(text) : FOLLOW_HEAD.test(text) ? checkboxes(text, { section: FOLLOW_HEAD }) : []
      for (const item of items) out.push({ ...item, file: tilde(file), doc: path.join(d, n) })
    }
  }
  return out
}

async function projectInfo(dir) {
  const full = expand(dir)
  const stat = await fsp.stat(full).catch(() => null)
  if (!stat?.isDirectory()) return { exists: false }
  let tasks = null
  for (const file of await findDocs(full, TASK_RX)) {
    const text = await read(file)
    if (text == null) continue
    const items = checkboxes(text)
    if (!tasks || (!tasks.total && items.length)) tasks = { file: tilde(file), total: items.length, done: items.filter(i => i.done).length, items }
    if (items.length) break
  }
  const head = (await read(path.join(full, '.git', 'HEAD')))?.trim()
  const branch = head?.startsWith('ref: ') ? head.replace('ref: refs/heads/', '') : head ? head.slice(0, 7) : null
  const planFile = (await findDocs(full, PLAN_RX))[0]
  const plan = planFile ? tilde(planFile) : null
  const followups = await docFollowups(full, tasks && expand(tasks.file))
  return { exists: true, tasks, branch, plan, followups }
}

export async function projects() {
  const [sessions, { logs: entries }] = await Promise.all([listSessions(), logs()])
  const map = new Map()
  const get = dir => {
    const key = tilde(dir)
    if (!map.has(key)) map.set(key, { path: key, name: path.basename(key), sessions: 0, prompts: 0, tokens: 0, cost: 0, agents: {}, last: 0, logs: 0, open: 0 })
    return map.get(key)
  }
  for (const s of sessions) {
    if (!s.project) continue
    const p = get(s.project)
    p.sessions++
    p.prompts += s.prompts || 0
    p.tokens += s.tokens.input + s.tokens.output + s.tokens.cacheRead + s.tokens.cacheWrite
    p.cost += s.cost || 0
    p.agents[s.agent] = (p.agents[s.agent] || 0) + 1
    p.last = Math.max(p.last, s.end || 0)
  }
  const workspace = await readJson(path.join(DATA_DIR, 'workspace.json'), {})
  for (const pin of workspace.pinned || []) get(pin)
  for (const e of entries) {
    if (!e.project.startsWith('/') && !e.project.startsWith('~')) continue
    const p = get(e.project)
    p.logs++
    p.open += e.open || 0
    p.last = Math.max(p.last, e.time || 0)
    p.agents[e.tool] ??= 0
  }
  const home = tilde(expand('~'))
  const list = [...map.values()].filter(p => p.path !== home && p.path !== '~')
  await Promise.all(list.map(async p => {
    Object.assign(p, await projectInfo(p.path))
    p.open += (p.followups || []).filter(f => !f.done).length
  }))
  return list.sort((a, b) => b.last - a.last)
}

export async function toggleTask(project, line, done) {
  const known = (await projects()).find(p => p.path === project)
  if (!known?.tasks) throw httpError(404, 'No task file for this project')
  return toggleLine(expand(known.tasks.file), Number(line), Boolean(done))
}

export async function toggleDocFollowup(project, file, line, done) {
  const known = (await projects()).find(p => p.path === project)
  const target = tilde(path.resolve(expand(String(file || ''))))
  if (!known?.followups?.some(f => f.file === target && f.line === Number(line))) throw httpError(409, 'File changed, refresh and try again')
  return toggleLine(expand(target), Number(line), Boolean(done))
}
