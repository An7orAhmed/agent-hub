import fsp from 'node:fs/promises'
import path from 'node:path'
import { resolve } from './fsbrowse.js'
import { readJson, httpError } from './files.js'

const SKIP = new Set(['.git', 'node_modules', '.DS_Store'])
const MAX_FILES = 400

const readSafe = file => fsp.readFile(file, 'utf8').catch(() => '')

async function walk(root, rel, depth = 2, out = []) {
  const entries = await fsp.readdir(path.join(root, rel), { withFileTypes: true }).catch(() => [])
  for (const e of entries) {
    if (SKIP.has(e.name) || e.name.startsWith('.') || out.length >= MAX_FILES) continue
    const child = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) {
      if (depth > 0) await walk(root, child, depth - 1, out)
      continue
    }
    const st = await fsp.stat(path.join(root, child)).catch(() => null)
    if (st) out.push({ path: child, name: e.name, size: st.size, mtime: st.mtimeMs })
  }
  return out
}

async function titled(root, files) {
  return Promise.all(files.map(async f => {
    if (!/\.(md|markdown|txt)$/i.test(f.name)) return { ...f, title: f.name }
    const head = (await readSafe(path.join(root, f.path))).slice(0, 2000)
    const title = head.match(/^#\s+(.+)$/m)?.[1]?.trim() || f.name.replace(/\.(md|markdown|txt)$/i, '').replace(/[-_]+/g, ' ')
    return { ...f, title }
  }))
}

async function filled(root, files) {
  const links = files.find(f => f.path === 'inbox/links.md')
  if (!links || /https?:\/\//.test(await readSafe(path.join(root, links.path)))) return files
  return files.filter(f => f !== links)
}

const byRecent = list => list.sort((a, b) => b.mtime - a.mtime)
const groupOf = rel => rel.split('/').length > 2 ? rel.split('/')[1] : null

export async function studyOverview(project) {
  const { root } = await resolve(project, '')
  const meta = await readJson(path.join(root, 'study.json'), null)
  if (!meta) throw httpError(404, 'Not a research project')
  const [inbox, sources, notes, cards, questions, glossary, tasks, index] = await Promise.all([
    walk(root, 'inbox', 1).then(l => filled(root, l)),
    walk(root, 'sources', 0).then(l => titled(root, l)),
    walk(root, 'notes', 2).then(l => titled(root, l)),
    readSafe(path.join(root, 'study', 'flashcards.md')),
    readSafe(path.join(root, 'study', 'questions.md')),
    readSafe(path.join(root, 'glossary.md')),
    readSafe(path.join(root, 'TASKS.md')),
    readSafe(path.join(root, 'INDEX.md'))
  ])
  const checks = text => [...text.matchAll(/^\s*[-*] \[( |x|X)\]/gm)].map(m => m[1] !== ' ')
  const plan = checks(tasks)
  const open = checks(questions)
  return {
    topic: meta.topic || path.basename(root),
    goal: meta.goal || '',
    inbox: byRecent(inbox),
    sources: byRecent(sources),
    notes: byRecent(notes).map(n => ({ ...n, group: groupOf(n.path) })),
    flashcards: (cards.match(/^\s*(?:[-*]\s*)?Q:/gm) || []).length,
    questions: { open: open.filter(d => !d).length, total: open.length },
    terms: (glossary.match(/^\s*[-*]\s+\*\*[^*]+\*\*/gm) || []).length,
    plan: { done: plan.filter(Boolean).length, total: plan.length },
    index: index.trim()
  }
}
