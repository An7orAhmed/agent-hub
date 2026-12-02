import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { HOME, DATA_DIR, tilde, httpError, readJson, atomicWrite } from './files.js'

export const TRASH_DIR = path.join(DATA_DIR, 'trash')
const MANIFEST = 'manifest.json'

const storedPath = (stamp, full) => path.join(TRASH_DIR, stamp, full.startsWith(HOME + path.sep) ? path.relative(HOME, full) : path.join('_root', full))

export async function moveToTrash(paths, label) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const items = []
  for (const p of paths) {
    const full = path.resolve(p)
    if (!await fsp.lstat(full).catch(() => null)) continue
    const dest = storedPath(stamp, full)
    await fsp.mkdir(path.dirname(dest), { recursive: true })
    try {
      await fsp.rename(full, dest)
    } catch (e) {
      if (e.code !== 'EXDEV') throw e
      await fsp.cp(full, dest, { recursive: true, verbatimSymlinks: true })
      await fsp.rm(full, { recursive: true, force: true })
    }
    items.push({ original: full, stored: dest })
  }
  if (items.length) await atomicWrite(path.join(TRASH_DIR, stamp, MANIFEST), JSON.stringify({ label, time: Date.now(), items }, null, 2))
  return { stamp, items: items.map(i => tilde(i.original)) }
}

async function sizeOf(p) {
  const st = await fsp.lstat(p).catch(() => null)
  if (!st) return 0
  if (!st.isDirectory()) return st.size
  const entries = await fsp.readdir(p).catch(() => [])
  let total = 0
  for (const e of entries) total += await sizeOf(path.join(p, e))
  return total
}

export async function listTrash() {
  const entries = await fsp.readdir(TRASH_DIR, { withFileTypes: true }).catch(() => [])
  const out = []
  for (const e of entries) {
    const full = path.join(TRASH_DIR, e.name)
    const manifest = e.isDirectory() ? await readJson(path.join(full, MANIFEST), null) : null
    out.push({
      id: e.name,
      label: manifest?.label || e.name.replace(/^\d+-/, ''),
      time: manifest?.time || (await fsp.stat(full)).mtimeMs,
      items: manifest?.items.map(i => tilde(i.original)) || [],
      restorable: Boolean(manifest),
      size: await sizeOf(full)
    })
  }
  return out.sort((a, b) => b.time - a.time)
}

function entryDir(id) {
  const full = path.resolve(TRASH_DIR, String(id || ''))
  if (path.dirname(full) !== TRASH_DIR) throw httpError(400, 'Bad trash id')
  return full
}

export async function restoreTrash(id) {
  const dir = entryDir(id)
  const manifest = await readJson(path.join(dir, MANIFEST), null)
  if (!manifest) throw httpError(400, 'This entry has no restore info')
  const blocked = manifest.items.filter(i => fs.existsSync(i.original))
  if (blocked.length) throw httpError(409, `Already exists: ${blocked.map(i => tilde(i.original)).join(', ')}`)
  for (const i of manifest.items) {
    await fsp.mkdir(path.dirname(i.original), { recursive: true })
    await fsp.rename(i.stored, i.original)
  }
  await fsp.rm(dir, { recursive: true, force: true })
  return { restored: manifest.items.map(i => tilde(i.original)) }
}

export async function purgeTrash(id) {
  if (id === '*') {
    await fsp.rm(TRASH_DIR, { recursive: true, force: true })
    return { ok: true }
  }
  await fsp.rm(entryDir(id), { recursive: true, force: true })
  return { ok: true }
}
