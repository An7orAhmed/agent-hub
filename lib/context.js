import fsp from 'node:fs/promises'
import path from 'node:path'
import { AGENTS } from './registry.js'
import { expand, tilde, exists, HOME, httpError, writeText } from './files.js'
import { moveToTrash } from './trash.js'
import { PACKAGES, detect } from './manager.js'

async function memoryFiles() {
  const root = expand('~/.claude/projects')
  const projects = await fsp.readdir(root).catch(() => [])
  const out = []
  for (const p of projects) {
    const dir = path.join(root, p, 'memory')
    const files = await fsp.readdir(dir).catch(() => [])
    for (const f of files.filter(x => x.endsWith('.md'))) {
      const stat = await fsp.stat(path.join(dir, f)).catch(() => null)
      out.push({
        agent: 'claude',
        group: p.replace(/^-Users-[^-]+-?/, '').replace(/-/g, '/') || '~',
        label: f.replace(/\.md$/, ''),
        path: tilde(path.join(dir, f)),
        size: stat?.size || 0,
        mtime: stat?.mtimeMs
      })
    }
  }
  return out
}

export async function listContext() {
  const global = []
  for (const a of AGENTS) {
    const installed = PACKAGES[a.id] ? (await detect(a.id)).installs.length > 0 : exists(a.root)
    for (const f of a.files.filter(x => x.kind === 'context')) {
      const stat = await fsp.stat(expand(f.path)).catch(() => null)
      if (!stat && !installed) continue
      global.push({ agent: a.id, label: f.label, path: f.path, exists: Boolean(stat), size: stat?.size || 0, mtime: stat?.mtimeMs })
    }
  }
  return { global, memory: await memoryFiles() }
}

const MEMORY_FILE = new RegExp(`^${HOME.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/\\.claude/projects/[^/]+/memory/[^/]+\\.md$`)

export async function deleteMemory(p) {
  const full = path.resolve(expand(String(p || '')))
  if (!MEMORY_FILE.test(full)) throw httpError(400, 'Not a memory file')
  const name = path.basename(full)
  const out = await moveToTrash([full], `Memory ${name.replace(/\.md$/, '')}`)
  if (!out.items.length) throw httpError(404, 'Memory not found')
  let indexUpdated = false
  if (name !== 'MEMORY.md') {
    const index = path.join(path.dirname(full), 'MEMORY.md')
    const text = await fsp.readFile(index, 'utf8').catch(() => null)
    if (text != null) {
      const lines = text.split('\n')
      const kept = lines.filter(l => !l.includes(`(${name})`) && !l.includes(`(./${name})`))
      if (kept.length !== lines.length) {
        await writeText(index, kept.join('\n'), { trusted: true })
        indexUpdated = true
      }
    }
  }
  return { trash: out.stamp, indexUpdated }
}
