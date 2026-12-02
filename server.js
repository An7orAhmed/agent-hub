import http from 'node:http'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { summary, agent, allowedRoots } from './lib/registry.js'
import { setAllowedRoots, readText, writeText, listTree, listBackups, readBackup, restoreBackup, httpError } from './lib/files.js'
import { listMcp, addMcp, removeMcp, copyMcp, toggleMcp } from './lib/mcp.js'
import { listSkills, createSkill, copySkill, deleteSkill } from './lib/skills.js'
import { listPlugins, togglePlugin } from './lib/plugins.js'
import { listSessions, usage, transcript, prompts, ensureScan } from './lib/sessions.js'
import { listContext } from './lib/context.js'
import { saversStatus, setCavemanMode } from './lib/savers.js'
import { insights, budgets, live } from './lib/insights.js'
import { logs, projects, toggleFollowup, toggleTask } from './lib/tracker.js'
import { getSettings, setSettings } from './lib/settings.js'
import { getPrices, setPrices } from './lib/pricing.js'
import { PACKAGES, detect, agentStatus, install, uninstall, resetConfig, clearConfig, removeLeftovers, getJob, listJobs } from './lib/manager.js'
import { listTrash, restoreTrash, purgeTrash } from './lib/trash.js'

const PORT = Number(process.env.PORT || 9999)
const HOST = '127.0.0.1'
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public')
const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`])
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' }

setAllowedRoots(allowedRoots())

const routes = []
const route = (method, pattern, handler) => routes.push({ method, pattern, handler })

route('GET', '/api/agents', async () => Promise.all(summary().map(async a => {
  if (!PACKAGES[a.id]) return a
  const { installs } = await detect(a.id)
  return { ...a, installed: installs.length > 0, leftover: !installs.length && a.installed }
})))
route('GET', '/api/agents/:id/files', ({ params }) => {
  const a = agent(params.id)
  if (!a) throw httpError(404, 'Unknown agent')
  return listTree(a.root, { depth: 4, skip: a.skip || [] })
})
route('GET', '/api/file', ({ query }) => readText(query.get('path') || ''))
route('PUT', '/api/file', ({ body }) => writeText(body.path, body.content))

route('GET', '/api/mcp', () => listMcp())
route('POST', '/api/mcp', ({ body }) => addMcp(body.agent, body.server))
route('DELETE', '/api/mcp', ({ body }) => removeMcp(body.agent, body.name, body.project))
route('POST', '/api/mcp/copy', ({ body }) => copyMcp(body.from, body.name, body.targets || [], body.project))
route('POST', '/api/mcp/toggle', ({ body }) => toggleMcp(body.agent, body.name, body.enabled))

route('GET', '/api/plugins', () => listPlugins())
route('POST', '/api/plugins/toggle', ({ body }) => togglePlugin(body.id, body.enabled))

route('GET', '/api/skills', () => listSkills())
route('POST', '/api/skills', ({ body }) => createSkill(body.agent, body.name, body.description))
route('POST', '/api/skills/copy', ({ body }) => copySkill(body.dir, body.targets || []))
route('DELETE', '/api/skills', ({ body }) => deleteSkill(body.dir))

route('GET', '/api/context', () => listContext())
route('GET', '/api/sessions', () => listSessions())
route('GET', '/api/sessions/:agent/transcript', ({ params, query }) => transcript(params.agent, query.get('id') || ''))
route('GET', '/api/prompts', () => prompts())
route('GET', '/api/usage', () => usage())
route('POST', '/api/rescan', async () => {
  await ensureScan(true)
  return { ok: true }
})
route('GET', '/api/savers', () => saversStatus())
route('POST', '/api/caveman/mode', ({ body }) => setCavemanMode(body.mode))

route('GET', '/api/insights', () => insights())
route('GET', '/api/budgets', () => budgets())
route('GET', '/api/live', () => live())
route('GET', '/api/tracker', () => logs())
route('POST', '/api/tracker/toggle', ({ body }) => toggleFollowup(body.file, body.line, body.done))
route('GET', '/api/projects', () => projects())
route('POST', '/api/projects/task', ({ body }) => toggleTask(body.project, body.line, body.done))
route('GET', '/api/settings', () => getSettings())
route('PUT', '/api/settings', ({ body }) => setSettings(body))
route('GET', '/api/prices', () => getPrices())
route('PUT', '/api/prices', ({ body }) => setPrices(body.custom))

route('GET', '/api/manage', async () => Object.fromEntries(await Promise.all(Object.keys(PACKAGES).map(async id => [id, await detect(id)]))))
route('GET', '/api/manage/:id', ({ params }) => agentStatus(params.id))
route('POST', '/api/manage/:id/install', ({ params }) => install(params.id))
route('POST', '/api/manage/:id/uninstall', ({ params, body }) => uninstall(params.id, body.method))
route('POST', '/api/manage/:id/reset', ({ params }) => resetConfig(params.id))
route('POST', '/api/manage/:id/clear', ({ params }) => clearConfig(params.id))
route('POST', '/api/manage/:id/leftovers', ({ params, body }) => removeLeftovers(params.id, body.paths))
route('GET', '/api/jobs', () => listJobs())
route('GET', '/api/jobs/:id', ({ params }) => getJob(params.id))

route('GET', '/api/trash', () => listTrash())
route('POST', '/api/trash/restore', ({ body }) => restoreTrash(body.id))
route('POST', '/api/trash/purge', ({ body }) => purgeTrash(body.id))

route('GET', '/api/backups', () => listBackups())
route('GET', '/api/backups/view', ({ query }) => readBackup(query.get('id') || ''))
route('POST', '/api/backups/restore', ({ body }) => restoreBackup(body.id))

function match(pattern, pathname) {
  const p = pattern.split('/')
  const u = pathname.split('/')
  if (p.length !== u.length) return null
  const params = {}
  for (let i = 0; i < p.length; i++) {
    if (p[i].startsWith(':')) params[p[i].slice(1)] = decodeURIComponent(u[i])
    else if (p[i] !== u[i]) return null
  }
  return params
}

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 4 * 1024 * 1024) throw httpError(413, 'Body too large')
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw httpError(400, 'Invalid JSON body')
  }
}

function send(res, status, data, type = 'application/json') {
  res.writeHead(status, {
    'content-type': type,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'"
  })
  res.end(type === 'application/json' ? JSON.stringify(data) : data)
}

async function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1)
  const full = path.resolve(PUBLIC, rel)
  if (!full.startsWith(PUBLIC + path.sep)) return send(res, 403, { error: 'Forbidden' })
  const data = await fsp.readFile(full).catch(() => null)
  if (!data) return send(res, 200, await fsp.readFile(path.join(PUBLIC, 'index.html')), MIME['.html'])
  send(res, 200, data, MIME[path.extname(full)] || 'application/octet-stream')
}

const server = http.createServer(async (req, res) => {
  try {
    if (!ALLOWED_HOSTS.has(req.headers.host || '')) throw httpError(421, 'Bad host')
    const url = new URL(req.url, `http://${req.headers.host}`)
    if (req.method !== 'GET') {
      const origin = req.headers.origin
      if (origin && !ALLOWED_HOSTS.has(origin.replace(/^https?:\/\//, ''))) throw httpError(403, 'Bad origin')
      if (req.headers['x-agent-hub'] !== '1') throw httpError(403, 'Missing header')
    }
    if (!url.pathname.startsWith('/api/')) return await serveStatic(res, url.pathname)
    for (const r of routes) {
      const params = r.method === req.method && match(r.pattern, url.pathname)
      if (!params) continue
      const body = req.method === 'GET' ? {} : await readBody(req)
      return send(res, 200, await r.handler({ params, query: url.searchParams, body }))
    }
    throw httpError(404, 'Not found')
  } catch (e) {
    if (!e.status) console.error(e)
    send(res, e.status || 500, { error: e.message })
  }
})

server.listen(PORT, HOST, () => {
  console.log(`Agent Hub on http://localhost:${PORT}`)
  ensureScan().catch(e => console.error(e))
})
