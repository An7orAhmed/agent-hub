import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

export const HOME = os.homedir()
export const DATA_DIR = path.join(HOME, '.agent-hub')
export const BACKUP_DIR = path.join(DATA_DIR, 'backups')
const MAX_SIZE = 2 * 1024 * 1024

const SECRET_PATTERNS = [
  /auth\.json$/i,
  /credentials/i,
  /oauth/i,
  /token/i,
  /\.pem$/i,
  /\.key$/i,
  /\.env$/i,
  /\/\.claude\.json$/
]

const TEXT_EXT = new Set(['.json', '.jsonc', '.toml', '.yaml', '.yml', '.md', '.txt', '.ts', '.js', '.mjs', '.sh', '.py', ''])

let allowedRoots = []
let projectRoots = []

export function setProjectRoots(roots) {
  projectRoots = roots.map(r => path.resolve(expand(r)))
}

export const expand = p => p.startsWith('~') ? path.join(HOME, p.slice(1)) : p
export const tilde = p => p.startsWith(HOME) ? '~' + p.slice(HOME.length) : p

export function setAllowedRoots(roots) {
  allowedRoots = [...new Set(roots.map(r => path.resolve(expand(r))))]
}

export function isSecret(p) {
  return SECRET_PATTERNS.some(rx => rx.test(p))
}

export function checkPath(p) {
  const full = path.resolve(expand(p))
  if (isSecret(full)) throw httpError(403, 'Protected file')
  const ok = [...allowedRoots, ...projectRoots].some(root => full === root || full.startsWith(root + path.sep))
  if (!ok) throw httpError(403, 'Path outside agent folders')
  return full
}

export function httpError(status, message) {
  return Object.assign(new Error(message), { status })
}

export const exists = p => fs.existsSync(expand(p))

export async function readText(p) {
  const full = checkPath(p)
  const stat = await fsp.stat(full).catch(() => null)
  if (!stat) return { path: tilde(full), exists: false, content: '' }
  if (stat.size > MAX_SIZE) throw httpError(413, 'File too large')
  return { path: tilde(full), exists: true, content: await fsp.readFile(full, 'utf8'), mtime: stat.mtimeMs, size: stat.size }
}

export async function readJson(p, fallback = null) {
  try {
    return JSON.parse(await fsp.readFile(expand(p), 'utf8'))
  } catch {
    return fallback
  }
}

export function validate(full, content) {
  if (/\.json$/i.test(full) && content.trim()) {
    try {
      JSON.parse(content)
    } catch (e) {
      throw httpError(400, 'Invalid JSON: ' + e.message)
    }
  }
}

export async function backup(full) {
  if (!fs.existsSync(full)) return null
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dest = path.join(BACKUP_DIR, stamp, path.relative(HOME, full))
  await fsp.mkdir(path.dirname(dest), { recursive: true })
  await fsp.copyFile(full, dest)
  return dest
}

export async function atomicWrite(full, content) {
  await fsp.mkdir(path.dirname(full), { recursive: true })
  const tmp = `${full}.agent-hub-${process.pid}.tmp`
  await fsp.writeFile(tmp, content)
  await fsp.rename(tmp, full)
}

export async function writeText(p, content, { trusted = false } = {}) {
  const full = trusted ? path.resolve(expand(p)) : checkPath(p)
  validate(full, content)
  const saved = await backup(full)
  await atomicWrite(full, content)
  return { path: tilde(full), backup: saved && tilde(saved) }
}

export async function updateJson(p, mutate) {
  const full = path.resolve(expand(p))
  const raw = fs.existsSync(full) ? await fsp.readFile(full, 'utf8') : '{}'
  const data = raw.trim() ? JSON.parse(raw) : {}
  mutate(data)
  return writeText(full, JSON.stringify(data, null, 2) + '\n', { trusted: true })
}

export async function listTree(root, { depth = 3, skip = [] } = {}) {
  const base = expand(root)
  const out = []
  async function walk(dir, level) {
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (skip.includes(e.name) || e.name.startsWith('.DS_Store')) continue
      if (e.isDirectory()) {
        if (level < depth) await walk(full, level + 1)
        continue
      }
      if (!e.isFile() || isSecret(full)) continue
      if (!TEXT_EXT.has(path.extname(e.name).toLowerCase())) continue
      const stat = await fsp.stat(full).catch(() => null)
      if (!stat || stat.size > MAX_SIZE) continue
      out.push({ path: tilde(full), name: path.relative(base, full), size: stat.size, mtime: stat.mtimeMs })
    }
  }
  await walk(base, 0)
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

export async function listBackups() {
  const stamps = await fsp.readdir(BACKUP_DIR).catch(() => [])
  const out = []
  for (const stamp of stamps.sort().reverse().slice(0, 300)) {
    const files = await listAll(path.join(BACKUP_DIR, stamp))
    for (const f of files) {
      out.push({ id: path.relative(BACKUP_DIR, f), stamp, original: '~/' + path.relative(path.join(BACKUP_DIR, stamp), f) })
    }
  }
  return out
}

async function listAll(dir) {
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
  const nested = await Promise.all(entries.map(e => {
    const full = path.join(dir, e.name)
    return e.isDirectory() ? listAll(full) : [full]
  }))
  return nested.flat()
}

function backupFile(id) {
  const full = path.resolve(BACKUP_DIR, id)
  if (!full.startsWith(BACKUP_DIR + path.sep)) throw httpError(400, 'Bad backup id')
  return full
}

export async function readBackup(id) {
  const full = backupFile(id)
  if (isSecret(full)) throw httpError(403, 'Protected file')
  return { content: await fsp.readFile(full, 'utf8') }
}

export async function restoreBackup(id) {
  const src = backupFile(id)
  const [stamp, ...rest] = path.relative(BACKUP_DIR, src).split(path.sep)
  const target = path.join(HOME, ...rest)
  if (!stamp) throw httpError(400, 'Bad backup id')
  return writeText(target, await fsp.readFile(src, 'utf8'), { trusted: true })
}
