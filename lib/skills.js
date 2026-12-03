import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { AGENTS, agent } from './registry.js'
import { expand, tilde, httpError, readJson, atomicWrite } from './files.js'

const SKILL_NAME_RX = /^[a-z0-9][a-z0-9-]{0,63}$/

export function frontmatter(text) {
  const m = /^---\n([\s\S]*?)\n---/.exec(text)
  const meta = {}
  if (!m) return meta
  let lastKey = null
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z_-]+):\s*(.*)$/.exec(line)
    if (kv) {
      lastKey = kv[1]
      meta[lastKey] = /^[>|][+-]?$/.test(kv[2].trim()) ? '' : kv[2].replace(/^["']|["']$/g, '')
    } else if (lastKey && /^\s+/.test(line)) {
      meta[lastKey] = `${meta[lastKey]} ${line.trim()}`.trim()
    }
  }
  return meta
}

async function findSkillFiles(dir, depth = 4) {
  const out = []
  async function walk(d, level) {
    const entries = await fsp.readdir(d, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      const full = path.join(d, e.name)
      if (e.isFile() && e.name === 'SKILL.md') out.push(full)
      else if ((e.isDirectory() || e.isSymbolicLink()) && level < depth && e.name !== 'node_modules' && !e.name.startsWith('.')) await walk(full, level + 1)
    }
  }
  await walk(expand(dir), 0)
  return out
}

async function describe(file, extra) {
  const text = await fsp.readFile(file, 'utf8').catch(() => '')
  const meta = frontmatter(text)
  return {
    name: meta.name || path.basename(path.dirname(file)),
    description: meta.description || '',
    path: tilde(file),
    dir: tilde(path.dirname(file)),
    size: text.length,
    ...extra
  }
}

export async function listSkills() {
  const out = []
  for (const a of AGENTS.filter(x => x.skills)) {
    for (const f of await findSkillFiles(a.skills)) {
      out.push(await describe(f, { agent: a.id, source: f.includes('/synced/') ? 'synced' : 'user' }))
    }
  }
  const installed = await readJson('~/.claude/plugins/installed_plugins.json', { plugins: {} })
  for (const [id, entries] of Object.entries(installed.plugins || {})) {
    const p = entries[0]
    if (!p?.installPath) continue
    for (const f of await findSkillFiles(p.installPath, 3)) {
      out.push(await describe(f, { agent: 'claude', source: 'plugin', plugin: id, readonly: true }))
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

export async function createSkill(agentId, name, description) {
  const a = agent(agentId)
  if (!a?.skills) throw httpError(404, 'Agent has no skills folder')
  if (!SKILL_NAME_RX.test(name)) throw httpError(400, 'Use lowercase letters, numbers and dashes')
  const dir = path.join(expand(a.skills), name)
  if (fs.existsSync(dir)) throw httpError(409, 'Skill exists')
  const body = `---\nname: ${name}\ndescription: ${(description || name).replace(/\n/g, ' ')}\n---\n\n# ${name}\n`
  await atomicWrite(path.join(dir, 'SKILL.md'), body)
  return { path: tilde(path.join(dir, 'SKILL.md')) }
}

export async function copySkill(dir, targets) {
  const src = path.resolve(expand(dir))
  if (!fs.existsSync(path.join(src, 'SKILL.md'))) throw httpError(404, 'Skill not found')
  const results = []
  for (const t of targets) {
    const a = agent(t)
    if (!a?.skills) {
      results.push({ agent: t, ok: false, error: 'No skills folder' })
      continue
    }
    const dest = path.join(expand(a.skills), path.basename(src))
    if (fs.existsSync(dest)) {
      results.push({ agent: t, ok: false, error: 'Already exists' })
      continue
    }
    await fsp.cp(src, dest, { recursive: true })
    results.push({ agent: t, ok: true })
  }
  return results
}

export async function deleteSkill(dir) {
  const full = path.resolve(expand(dir))
  const owner = AGENTS.find(a => a.skills && full.startsWith(path.resolve(expand(a.skills)) + path.sep))
  if (!owner || !fs.existsSync(path.join(full, 'SKILL.md'))) throw httpError(403, 'Not a user skill')
  const trash = path.join(expand('~/.agent-hub/trash'), `${Date.now()}-${path.basename(full)}`)
  await fsp.mkdir(path.dirname(trash), { recursive: true })
  await fsp.rename(full, trash)
  return { trash: tilde(trash) }
}
