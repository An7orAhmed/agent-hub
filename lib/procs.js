import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { DATA_DIR, expand, httpError, readJson } from './files.js'
import { findCommand } from './workspace.js'
import { broadcast } from './ws.js'
import { shellArgs, killTree, childEnv } from './platform.js'
import { webCommand } from './web.js'

const run = promisify(execFile)
const PIDS_FILE = path.join(DATA_DIR, 'procs.json')
const MAX_LINES = 3000
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\x1b[=>()][0-9A-Za-z]?|\r/g
const URL_RE = /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]|[\w-]+\.local)(?::\d+)?(?:\/[^\s'")\]]*)?/g
const DEVICE = /^[\w.:-]{1,80}$/

const procs = new Map()
let seq = 0

const publicProc = ({ child, log, pending, flush, partial, stopping, ...p }) => p

function persist() {
  const list = [...procs.values()].filter(p => p.status === 'running').map(p => ({ pid: p.pid, cmd: p.cmd }))
  fsp.writeFile(PIDS_FILE, JSON.stringify(list)).catch(() => {})
}

function changed(p) {
  broadcast({ type: 'proc.update', proc: publicProc(p) })
  persist()
}

function push(p, chunk) {
  const text = (p.partial + chunk.toString()).replace(ANSI, '')
  const lines = text.split('\n')
  p.partial = lines.pop()
  if (p.partial.length > 4000) {
    lines.push(p.partial)
    p.partial = ''
  }
  if (!lines.length) return
  for (const line of lines) {
    p.log.push(line)
    if (/in use|already used|EADDRINUSE|trying another/i.test(line)) continue
    for (const url of line.match(URL_RE) || []) {
      const clean = url.replace(/0\.0\.0\.0|\[::1?\]/, 'localhost').replace(/[.,;:]+$/, '')
      if (!p.urls.includes(clean) && p.urls.length < 6) {
        p.urls.push(clean)
        changed(p)
      }
    }
  }
  if (p.log.length > MAX_LINES) p.log.splice(0, p.log.length - MAX_LINES)
  p.pending.push(...lines)
  p.flush ??= setTimeout(() => {
    broadcast({ type: 'proc.log', id: p.id, lines: p.pending.splice(0) })
    p.flush = null
  }, 120)
}

const killGroup = killTree

export async function startProc(body) {
  const { project, command } = await findCommand(body?.project, body?.commandId)
  const busy = [...procs.values()].find(p => p.project === project.path && p.commandId === command.id && p.status === 'running')
  if (busy) throw httpError(409, 'Already running')
  const web = webCommand(command, body.port, Boolean(body.lan))
  let cmd = web.cmd
  if (command.device && body.device) {
    if (!DEVICE.test(body.device)) throw httpError(400, 'Bad device id')
    cmd += ` -d ${body.device}`
  }
  const id = `p${(++seq).toString(36)}${Date.now().toString(36).slice(-4)}`
  const [shell, shellFlags] = shellArgs(cmd)
  const child = spawn(shell, shellFlags, {
    cwd: expand(project.path),
    env: childEnv({ BROWSER: 'none', FORCE_COLOR: '0', NO_COLOR: '1', TERM: 'dumb', ...web.env }),
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe']
  })
  const p = { id, project: project.path, name: project.name, commandId: command.id, label: command.label, cmd, long: Boolean(command.long), interactive: Boolean(command.interactive), pid: child.pid, status: 'running', code: null, startedAt: Date.now(), endedAt: null, urls: [], lanUrl: web.lanUrl, child, log: [`$ ${cmd}`], partial: '', pending: [], flush: null }
  procs.set(id, p)
  child.stdout.on('data', d => push(p, d))
  child.stderr.on('data', d => push(p, d))
  child.stdin.on('error', () => {})
  child.on('error', e => push(p, `${e.message}\n`))
  child.on('close', code => {
    if (p.partial) push(p, '\n')
    p.child = null
    p.code = code
    p.endedAt = Date.now()
    p.status = p.stopping ? 'stopped' : code === 0 ? 'done' : 'failed'
    push(p, `\n[${p.status}${code != null ? ` · exit ${code}` : ''}]\n`)
    changed(p)
  })
  changed(p)
  return publicProc(p)
}

export function stopProc(id) {
  const p = procs.get(id)
  if (!p) throw httpError(404, 'Process not found')
  if (p.status !== 'running') return publicProc(p)
  p.stopping = true
  if (p.interactive && p.child) p.child.stdin.write('q')
  setTimeout(() => p.status === 'running' && killGroup(p.pid, 'SIGINT'), p.interactive ? 1500 : 0).unref()
  setTimeout(() => p.status === 'running' && killGroup(p.pid, 'SIGTERM'), 5000).unref()
  setTimeout(() => p.status === 'running' && killGroup(p.pid, 'SIGKILL'), 10000).unref()
  return publicProc(p)
}

export function inputProc(id, text) {
  const p = procs.get(id)
  if (!p?.child) throw httpError(409, 'Process is not running')
  const value = String(text ?? '')
  if (value.length > 4000) throw httpError(400, 'Input too long')
  p.child.stdin.write(value)
  return { ok: true }
}

export function removeProc(id) {
  const p = procs.get(id)
  if (!p) throw httpError(404, 'Process not found')
  if (p.status === 'running') throw httpError(409, 'Stop it first')
  procs.delete(id)
  broadcast({ type: 'proc.delete', id })
  return { ok: true }
}

export const listProcs = () => [...procs.values()].sort((a, b) => b.startedAt - a.startedAt).map(publicProc)

export function getProc(id) {
  const p = procs.get(id)
  if (!p) throw httpError(404, 'Process not found')
  return { ...publicProc(p), log: p.log.slice(-MAX_LINES) }
}

export function stopAll() {
  for (const p of procs.values()) if (p.status === 'running') killGroup(p.pid, 'SIGTERM')
}

export async function cleanupOrphans() {
  const list = await readJson(PIDS_FILE, [])
  for (const { pid, cmd } of list) {
    const { stdout } = await run('ps', ['-p', String(pid), '-o', 'command=']).catch(() => ({ stdout: '' }))
    if (stdout.includes(cmd)) killGroup(pid, 'SIGTERM')
  }
  await fsp.writeFile(PIDS_FILE, '[]').catch(() => {})
}
