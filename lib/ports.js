import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { expand, httpError } from './files.js'
import { IS_WIN, IS_LINUX } from './platform.js'

const run = promisify(execFile)
const opts = { timeout: 8000, maxBuffer: 8 * 1024 * 1024 }
let cache = { at: 0, list: [] }

async function viaLsof() {
  const { stdout } = await run('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpcn'], opts).catch(e => ({ stdout: e.stdout || '' }))
  const byPid = new Map()
  let cur = null
  for (const line of stdout.split('\n')) {
    const tag = line[0]
    const val = line.slice(1)
    if (tag === 'p') {
      cur = byPid.get(val) || { pid: Number(val), command: '', ports: new Set() }
      byPid.set(val, cur)
    } else if (tag === 'c' && cur) cur.command = val
    else if (tag === 'n' && cur) {
      const port = Number(val.split(':').pop())
      if (port) cur.ports.add(port)
    }
  }
  const pids = [...byPid.keys()]
  if (!pids.length) return []
  const { stdout: cwdOut } = await run('lsof', ['-a', '-p', pids.join(','), '-d', 'cwd', '-Fpn'], opts).catch(e => ({ stdout: e.stdout || '' }))
  let pid = null
  for (const line of cwdOut.split('\n')) {
    if (line[0] === 'p') pid = line.slice(1)
    else if (line[0] === 'n' && pid && byPid.has(pid)) byPid.get(pid).cwd = line.slice(1)
  }
  return [...byPid.values()]
}

async function viaSs() {
  const { stdout } = await run('ss', ['-ltnpH'], opts).catch(() => ({ stdout: '' }))
  const byPid = new Map()
  for (const line of stdout.split('\n')) {
    const port = Number(line.split(/\s+/)[3]?.split(':').pop())
    for (const m of line.matchAll(/\("([^"]+)",pid=(\d+)/g)) {
      const p = byPid.get(m[2]) || { pid: Number(m[2]), command: m[1], ports: new Set() }
      if (port) p.ports.add(port)
      byPid.set(m[2], p)
    }
  }
  for (const p of byPid.values()) p.cwd = await fsp.readlink(`/proc/${p.pid}/cwd`).catch(() => null)
  return [...byPid.values()]
}

async function viaNetstat() {
  const { stdout } = await run('netstat', ['-ano', '-p', 'tcp'], opts).catch(() => ({ stdout: '' }))
  const byPid = new Map()
  for (const line of stdout.split('\n')) {
    const cols = line.trim().split(/\s+/)
    if (cols[3] !== 'LISTENING') continue
    const port = Number(cols[1].split(':').pop())
    const p = byPid.get(cols[4]) || { pid: Number(cols[4]), command: '', ports: new Set(), cwd: null }
    p.ports.add(port)
    byPid.set(cols[4], p)
  }
  return [...byPid.values()]
}

export async function listeners() {
  if (Date.now() - cache.at < 4000) return cache.list
  let list = IS_WIN ? await viaNetstat() : await viaLsof()
  if (!list.length && IS_LINUX) list = await viaSs()
  cache = {
    at: Date.now(),
    list: list.map(p => ({ pid: p.pid, command: p.command, cwd: p.cwd || null, ports: [...p.ports].sort((a, b) => a - b), self: p.pid === process.pid }))
  }
  return cache.list
}

export async function projectListeners(projects, ownPids = new Set()) {
  const roots = projects.map(p => ({ path: p.path, full: path.resolve(expand(p.path)) })).sort((a, b) => b.full.length - a.full.length)
  const out = []
  for (const l of await listeners()) {
    if (!l.cwd || ownPids.has(l.pid)) continue
    const hit = roots.find(r => l.cwd === r.full || l.cwd.startsWith(r.full + path.sep))
    if (hit) out.push({ ...l, project: hit.path, urls: l.ports.map(port => `http://localhost:${port}`) })
  }
  return out
}

export async function stopListener(pid) {
  const target = (await listeners()).find(l => l.pid === Number(pid))
  if (!target) throw httpError(404, 'Process is not listening anymore')
  if (target.self) throw httpError(400, 'This is Agent Hub itself')
  try {
    process.kill(target.pid, 'SIGTERM')
  } catch (e) {
    throw httpError(500, e.code === 'EPERM' ? 'Not allowed to stop this process' : e.message)
  }
  cache.at = 0
  return { ok: true }
}
