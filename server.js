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
import { listContext, deleteMemory } from './lib/context.js'
import { POPULAR, searchRegistry, availablePlugins, installPlugin, uninstallPlugin, addMarketplace, updateMarketplaces } from './lib/catalog.js'
import { saversStatus, setCavemanMode } from './lib/savers.js'
import { insights, budgets, live } from './lib/insights.js'
import { logs, projects, toggleFollowup, toggleTask, toggleDocFollowup } from './lib/tracker.js'
import { getSettings, setSettings } from './lib/settings.js'
import { engineStatus } from './lib/cacheengine.js'
import { getPrices, setPrices } from './lib/pricing.js'
import { PACKAGES, detect, agentStatus, install, uninstall, resetConfig, clearConfig, removeLeftovers, getJob, listJobs } from './lib/manager.js'
import { listTrash, restoreTrash, purgeTrash } from './lib/trash.js'
import { saveProvider, deleteProvider } from './lib/providers.js'
import { createRun, reply, stopRun, deleteRun, listRuns, getRun, runOptions, initRuns } from './lib/runs.js'
import { handleUpgrade, broadcast, clientCount } from './lib/ws.js'
import { workspace, suggest, scanComputer, importProjects, system, knownProjects, pinProject, hideProject, saveCustomCommand, deleteCustomCommand, openProject, devices } from './lib/workspace.js'
import { startProc, stopProc, inputProc, removeProc, listProcs, getProc, stopAll, cleanupOrphans } from './lib/procs.js'
import { burn } from './lib/burn.js'
import { sessionContext } from './lib/promptcache.js'
import { saveAttachment, rawAttachment, pruneAttachments } from './lib/attachments.js'
import { listDir, readFile, rawFile, writeFile, searchFiles } from './lib/fsbrowse.js'
import { scanProject, cleanProject, deleteProjectFolder } from './lib/projclean.js'
import { scanCleaner, runCleaner } from './lib/cleaner.js'
import { pickFolder } from './lib/platform.js'
import { projectListeners, stopListener } from './lib/ports.js'
import { listTemplates, createFromTemplate } from './lib/templates.js'
import { overview as gitOverview, diff as gitDiff, action as gitAction, suggestMessage, history as gitHistory, compare as gitCompare, compareFile as gitCompareFile, conflict as gitConflict, mergeBase as gitMergeBase, resolveFile as gitResolve, mergeAction as gitMerge } from './lib/git.js'
import { startWatchers } from './lib/watch.js'
import { listLayouts, saveLayout, deleteLayout } from './lib/layouts.js'
import { studyOverview } from './lib/study.js'

const PORT = Number(process.env.PORT || 9999)
const HOST = '127.0.0.1'
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public')
const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`])
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png' }

// Under the desktop app we run as Electron in Node mode. Keep that flag away from child processes,
// or any Electron app they start (VS Code, other tools) would boot as plain Node.
delete process.env.ELECTRON_RUN_AS_NODE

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
route('DELETE', '/api/memory', ({ body }) => deleteMemory(body.path))
route('GET', '/api/catalog/mcp', async ({ query }) => query.get('q') || query.get('cursor') ? searchRegistry(query.get('q') || '', query.get('cursor') || '') : { popular: POPULAR, ...(await searchRegistry('').catch(e => ({ servers: [], error: e.message }))) })
route('GET', '/api/catalog/plugins', () => availablePlugins())
route('POST', '/api/catalog/plugins/install', ({ body }) => installPlugin(body.id))
route('POST', '/api/catalog/plugins/uninstall', ({ body }) => uninstallPlugin(body.id))
route('POST', '/api/catalog/marketplaces', ({ body }) => addMarketplace(body.source))
route('POST', '/api/catalog/marketplaces/update', () => updateMarketplaces())
route('GET', '/api/sessions', () => listSessions())
route('GET', '/api/sessions/:agent/transcript', ({ params, query }) => transcript(params.agent, query.get('id') || ''))
route('GET', '/api/sessions/:agent/context', ({ params, query }) => sessionContext(params.agent, query.get('id') || ''))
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
route('GET', '/api/burn', () => burn())
route('GET', '/api/live', () => live())
route('GET', '/api/tracker', () => logs())
route('POST', '/api/tracker/toggle', ({ body }) => toggleFollowup(body.file, body.line, body.done))
route('GET', '/api/projects', () => projects())
route('GET', '/api/projects/known', async () => (await knownProjects()).list)
route('POST', '/api/projects/followup', ({ body }) => toggleDocFollowup(body.project, body.file, body.line, body.done))
route('POST', '/api/projects/task', ({ body }) => toggleTask(body.project, body.line, body.done))
route('GET', '/api/settings', () => getSettings())
route('PUT', '/api/settings', ({ body }) => setSettings(body))
route('GET', '/api/cache-engine', () => engineStatus())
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

route('GET', '/api/runs', () => listRuns())
route('GET', '/api/runs/options', () => runOptions())
route('POST', '/api/runs', async ({ body }) => Promise.all((Array.isArray(body.agents) ? body.agents : [body]).slice(0, 8).map(a => createRun({ ...body, ...a }))))
route('GET', '/api/runs/:id', ({ params }) => getRun(params.id))
route('POST', '/api/runs/:id/reply', ({ params, body }) => reply(params.id, body.text, body.attachments))
route('POST', '/api/attachments', ({ body }) => saveAttachment(body))
route('GET', '/api/attachments/raw', async ({ query }) => ({ __raw: await rawAttachment(query.get('path')) }))
route('POST', '/api/runs/:id/stop', ({ params }) => stopRun(params.id))
route('DELETE', '/api/runs/:id', ({ params }) => deleteRun(params.id))
route('POST', '/api/providers', ({ body }) => saveProvider(body))
route('DELETE', '/api/providers', ({ body }) => deleteProvider(body.id))

async function external(projects) {
  const own = new Set(listProcs().filter(p => p.status === 'running').flatMap(p => p.urls.map(u => Number(u.split(':').pop().split('/')[0]))))
  return (await projectListeners(projects).catch(() => [])).filter(l => !l.ports.some(port => own.has(port)))
}

route('GET', '/api/workspace', async () => {
  const w = await workspace()
  return { ...w, system: await system(), procs: listProcs(), external: await external(w.projects) }
})
route('GET', '/api/layouts', () => listLayouts())
route('POST', '/api/layouts', ({ body }) => saveLayout(body))
route('DELETE', '/api/layouts/:id', ({ params }) => deleteLayout(params.id))
route('GET', '/api/study', ({ query }) => studyOverview(query.get('project')))
route('POST', '/api/listeners/stop', ({ body }) => stopListener(body.pid))
route('GET', '/api/templates', () => listTemplates())
route('POST', '/api/templates', ({ body }) => createFromTemplate(body))
route('GET', '/api/git', ({ query }) => gitOverview(query.get('project')))
route('GET', '/api/git/diff', ({ query }) => gitDiff(query.get('project'), query.get('path'), query.get('staged') === '1'))
route('GET', '/api/git/log', ({ query }) => gitHistory(query.get('project'), { skip: query.get('skip'), limit: query.get('limit'), ref: query.get('ref') || '' }))
route('GET', '/api/git/compare', ({ query }) => gitCompare(query.get('project'), { to: query.get('to') || 'WORKTREE', from: query.get('from') || '' }))
route('GET', '/api/git/compare/file', ({ query }) => gitCompareFile(query.get('project'), { to: query.get('to') || 'WORKTREE', from: query.get('from') || '', path: query.get('path'), oldPath: query.get('old') || '' }))
route('GET', '/api/git/mergebase', ({ query }) => gitMergeBase(query.get('project'), query.get('a'), query.get('b')))
route('GET', '/api/git/conflict', ({ query }) => gitConflict(query.get('project'), query.get('path')))
route('POST', '/api/git/resolve', ({ body }) => gitResolve(body.project, body.path, body.content))
route('POST', '/api/git/merge/:action', ({ params, body }) => gitMerge(body.project, params.action, body))
route('POST', '/api/git/message', ({ body }) => suggestMessage(body.project))
route('POST', '/api/git/:action', ({ params, body }) => gitAction(body.project, params.action, body))
route('GET', '/api/system', () => system())
route('GET', '/api/workspace/suggest', () => suggest())
route('GET', '/api/workspace/scan', () => scanComputer())
route('POST', '/api/workspace/import', ({ body }) => importProjects(body.paths))
route('GET', '/api/workspace/disk', ({ query }) => scanProject(query.get('project')))
route('POST', '/api/workspace/clean', ({ body }) => cleanProject(body.project, body.paths))
route('POST', '/api/workspace/delete', ({ body }) => deleteProjectFolder(body.project, body))
route('POST', '/api/pick-folder', () => pickFolder())
route('GET', '/api/cleaner', () => scanCleaner())
route('POST', '/api/cleaner', ({ body }) => runCleaner(body.ids))
route('POST', '/api/workspace/pin', ({ body }) => pinProject(body.path))
route('POST', '/api/workspace/hide', ({ body }) => hideProject(body.path, body.hidden !== false))
route('POST', '/api/workspace/command', ({ body }) => saveCustomCommand(body.project, body))
route('DELETE', '/api/workspace/command', ({ body }) => deleteCustomCommand(body.project, body.label))
route('POST', '/api/workspace/open', ({ body }) => openProject(body.project, body.app))
route('GET', '/api/flutter/devices', () => devices())
route('GET', '/api/procs', () => listProcs())
route('POST', '/api/procs', ({ body }) => startProc(body))
route('GET', '/api/procs/:id', ({ params }) => getProc(params.id))
route('POST', '/api/procs/:id/stop', ({ params }) => stopProc(params.id))
route('POST', '/api/procs/:id/input', ({ params, body }) => inputProc(params.id, body.text))
route('DELETE', '/api/procs/:id', ({ params }) => removeProc(params.id))
route('GET', '/api/fs/list', ({ query }) => listDir(query.get('project'), query.get('path')))
route('GET', '/api/fs/search', ({ query }) => searchFiles(query.get('project'), query.get('q')))
route('GET', '/api/fs/read', ({ query }) => readFile(query.get('project'), query.get('path')))
route('GET', '/api/fs/raw', async ({ query }) => ({ __raw: await rawFile(query.get('project'), query.get('path')) }))
route('PUT', '/api/fs/write', ({ body }) => writeFile(body.project, body.path, body.content))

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

async function readBody(req, limit = 4 * 1024 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw httpError(413, 'Body too large')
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
    'content-security-policy': `default-src 'self'; connect-src 'self' ws://localhost:${PORT} ws://127.0.0.1:${PORT}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'`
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
      const body = req.method === 'GET' ? {} : await readBody(req, url.pathname === '/api/attachments' ? 30 * 1024 * 1024 : undefined)
      const out = await r.handler({ params, query: url.searchParams, body })
      if (out?.__raw) return send(res, 200, out.__raw.data, out.__raw.type)
      return send(res, 200, out)
    }
    throw httpError(404, 'Not found')
  } catch (e) {
    if (!e.status) console.error(e)
    send(res, e.status || 500, { error: e.message })
  }
})

server.on('upgrade', (req, socket) => {
  if (new URL(req.url, 'http://x').pathname !== '/ws') return socket.destroy()
  handleUpgrade(req, socket, { allowed: ALLOWED_HOSTS, onConnect: send => send({ type: 'hello', runs: listRuns(), procs: listProcs() }) })
})

await initRuns()
listTemplates().catch(() => {})
pruneAttachments().catch(() => {})
await cleanupOrphans()
const shutdown = () => {
  stopAll()
  setTimeout(() => process.exit(0), 300)
}
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, shutdown)
// Desktop app: it asks us to stop over IPC (works on Windows too), and we stop if it goes away.
process.on('message', m => m === 'shutdown' && shutdown())
process.on('disconnect', shutdown)
setInterval(async () => {
  if (!clientCount()) return
  broadcast({ type: 'system', system: await system().catch(() => null) })
  const { list } = await knownProjects().catch(() => ({ list: [] }))
  broadcast({ type: 'external', list: await external(list) })
}, 10000).unref()
server.listen(PORT, HOST, () => {
  console.log(`Agent Hub on http://localhost:${PORT}`)
  ensureScan().catch(e => console.error(e))
  knownProjects().catch(() => {})
  startWatchers()
})
