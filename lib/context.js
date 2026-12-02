import fsp from 'node:fs/promises'
import path from 'node:path'
import { AGENTS } from './registry.js'
import { expand, tilde, exists } from './files.js'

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
    for (const f of a.files.filter(x => x.kind === 'context')) {
      const stat = await fsp.stat(expand(f.path)).catch(() => null)
      global.push({ agent: a.id, label: f.label, path: f.path, exists: exists(f.path), size: stat?.size || 0, mtime: stat?.mtimeMs })
    }
  }
  return { global, memory: await memoryFiles() }
}
