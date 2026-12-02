import fsp from 'node:fs/promises'
import path from 'node:path'
import { expand, httpError, isSecret, writeText } from './files.js'
import { knownProjects } from './workspace.js'

const MAX_SIZE = 2 * 1024 * 1024
const HEAVY = new Set(['node_modules', '.git', '.next', '.dart_tool', 'build', 'dist', '.venv', 'venv', '__pycache__', 'Pods', '.gradle', 'target', '.turbo', '.cache', 'coverage'])
const IMAGES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' }

async function resolve(project, rel = '') {
  const { list } = await knownProjects()
  if (!list.some(p => p.path === project)) throw httpError(404, 'Unknown project')
  const root = await fsp.realpath(expand(project))
  const target = path.resolve(root, String(rel || '').replace(/^\/+/, ''))
  if (target !== root && !target.startsWith(root + path.sep)) throw httpError(400, 'Path outside project')
  const real = await fsp.realpath(target).catch(() => target)
  if (real !== root && !real.startsWith(root + path.sep)) throw httpError(400, 'Link points outside project')
  return { root, target: real, rel: path.relative(root, real) }
}

export async function listDir(project, rel) {
  const { target, rel: clean } = await resolve(project, rel)
  const entries = await fsp.readdir(target, { withFileTypes: true }).catch(() => {
    throw httpError(404, 'Folder not found')
  })
  const out = await Promise.all(entries.filter(e => e.name !== '.DS_Store').map(async e => {
    const full = path.join(target, e.name)
    const dir = e.isDirectory() || (e.isSymbolicLink() && (await fsp.stat(full).catch(() => null))?.isDirectory())
    const st = dir ? null : await fsp.stat(full).catch(() => null)
    return { name: e.name, dir: Boolean(dir), size: st?.size ?? null, mtime: st?.mtimeMs ?? null, heavy: dir && HEAVY.has(e.name), secret: !dir && isSecret(full) }
  }))
  out.sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
  return { path: clean, entries: out }
}

export async function readFile(project, rel) {
  const { target, rel: clean } = await resolve(project, rel)
  if (isSecret(target)) throw httpError(403, 'Protected file')
  const st = await fsp.stat(target).catch(() => null)
  if (!st?.isFile()) throw httpError(404, 'File not found')
  const ext = path.extname(target).toLowerCase()
  if (IMAGES[ext]) return { path: clean, image: true, size: st.size, mtime: st.mtimeMs }
  if (st.size > MAX_SIZE) return { path: clean, tooLarge: true, size: st.size, mtime: st.mtimeMs }
  const buf = await fsp.readFile(target)
  if (buf.subarray(0, 8000).includes(0)) return { path: clean, binary: true, size: st.size, mtime: st.mtimeMs }
  return { path: clean, content: buf.toString('utf8'), size: st.size, mtime: st.mtimeMs }
}

export async function rawFile(project, rel) {
  const { target } = await resolve(project, rel)
  const type = IMAGES[path.extname(target).toLowerCase()]
  if (!type || isSecret(target)) throw httpError(403, 'Not an image')
  const st = await fsp.stat(target).catch(() => null)
  if (!st?.isFile() || st.size > 10 * MAX_SIZE) throw httpError(404, 'File not found')
  return { type, data: await fsp.readFile(target) }
}

export async function writeFile(project, rel, content) {
  if (typeof content !== 'string') throw httpError(400, 'Content must be text')
  const { target, rel: clean } = await resolve(project, rel)
  if (isSecret(target)) throw httpError(403, 'Protected file')
  if (!clean) throw httpError(400, 'Pick a file')
  const out = await writeText(target, content, { trusted: true })
  return { ...out, path: clean }
}
