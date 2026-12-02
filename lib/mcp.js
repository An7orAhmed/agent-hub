import fsp from 'node:fs/promises'
import { AGENTS, agent } from './registry.js'
import { expand, readJson, updateJson, writeText, httpError, exists } from './files.js'
import { parseToml, tomlTable, removeTomlTable } from './toml.js'

const NAME_RX = /^[A-Za-z0-9_.@-]{1,64}$/

function normalize(name, c, format) {
  if (format === 'opencode') {
    const local = c.type === 'local' || Array.isArray(c.command)
    return local
      ? { name, transport: 'stdio', command: c.command?.[0] || '', args: c.command?.slice(1) || [], env: c.environment || {}, enabled: c.enabled !== false }
      : { name, transport: 'http', url: c.url || '', headers: c.headers || {}, enabled: c.enabled !== false }
  }
  const url = c.url || c.httpUrl || c.serverUrl
  if (url) return { name, transport: c.type === 'sse' ? 'sse' : 'http', url, headers: c.headers || c.http_headers || {}, enabled: c.disabled !== true && c.enabled !== false }
  return { name, transport: 'stdio', command: c.command || '', args: c.args || [], env: c.env || {}, enabled: c.disabled !== true && c.enabled !== false }
}

function toFormat(s, format) {
  const http = s.transport !== 'stdio'
  const env = s.env && Object.keys(s.env).length ? s.env : undefined
  const headers = s.headers && Object.keys(s.headers).length ? s.headers : undefined
  if (format === 'opencode') {
    return http
      ? clean({ type: 'remote', url: s.url, headers, enabled: true })
      : clean({ type: 'local', command: [s.command, ...(s.args || [])], environment: env, enabled: true })
  }
  if (format === 'toml') {
    return http ? clean({ url: s.url, http_headers: headers }) : clean({ command: s.command, args: s.args?.length ? s.args : undefined, env })
  }
  return http ? clean({ type: s.transport, url: s.url, headers }) : clean({ command: s.command, args: s.args || [], env })
}

const clean = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))

async function readServers(a) {
  const { format, path, key } = a.mcp
  if (format === 'toml') {
    const src = await fsp.readFile(expand(path), 'utf8').catch(() => '')
    const table = parseToml(src)[key] || {}
    return Object.entries(table).map(([n, c]) => ({ ...normalize(n, c, format), scope: 'user' }))
  }
  const data = await readJson(path, {})
  const list = Object.entries(data?.[key] || {}).map(([n, c]) => ({ ...normalize(n, c, format), scope: 'user' }))
  if (a.id === 'claude') {
    for (const [project, p] of Object.entries(data?.projects || {})) {
      for (const [n, c] of Object.entries(p.mcpServers || {})) list.push({ ...normalize(n, c, format), scope: 'project', project })
    }
  }
  return list
}

export async function listMcp() {
  const out = []
  for (const a of AGENTS.filter(x => x.mcp)) {
    const servers = await readServers(a).catch(() => [])
    out.push({ agent: a.id, name: a.name, color: a.color, file: a.mcp.path, fileExists: exists(a.mcp.path), servers })
  }
  return out
}

function validServer(s) {
  if (!NAME_RX.test(s.name || '')) throw httpError(400, 'Name: letters, numbers, dash, dot, underscore')
  if (s.transport === 'stdio' && !s.command) throw httpError(400, 'Command required')
  if (s.transport !== 'stdio' && !/^https?:\/\//.test(s.url || '')) throw httpError(400, 'Valid URL required')
}

export async function addMcp(agentId, server) {
  const a = agent(agentId)
  if (!a?.mcp) throw httpError(404, 'Agent has no MCP config')
  validServer(server)
  const { format, path, key } = a.mcp
  const config = toFormat(server, format)
  if (format === 'toml') {
    const src = await fsp.readFile(expand(path), 'utf8').catch(() => '')
    const without = removeTomlTable(src, [key, server.name]).trimEnd()
    return writeText(path, `${without}\n\n${tomlTable([key, server.name], config)}\n`, { trusted: true })
  }
  return updateJson(path, data => {
    data[key] = { ...(data[key] || {}), [server.name]: config }
  })
}

export async function removeMcp(agentId, name, project) {
  const a = agent(agentId)
  if (!a?.mcp) throw httpError(404, 'Agent has no MCP config')
  const { format, path, key } = a.mcp
  if (format === 'toml') {
    const src = await fsp.readFile(expand(path), 'utf8')
    return writeText(path, removeTomlTable(src, [key, name]).trimEnd() + '\n', { trusted: true })
  }
  return updateJson(path, data => {
    const holder = project ? data.projects?.[project]?.mcpServers : data[key]
    if (!holder?.[name]) throw httpError(404, 'Server not found')
    delete holder[name]
  })
}

export async function toggleMcp(agentId, name, enabled) {
  const a = agent(agentId)
  if (a?.mcp?.format !== 'opencode') throw httpError(400, 'Toggle not supported here')
  return updateJson(a.mcp.path, data => {
    const c = data[a.mcp.key]?.[name]
    if (!c) throw httpError(404, 'Server not found')
    c.enabled = enabled
  })
}

export async function copyMcp(fromId, name, targets, project) {
  const from = agent(fromId)
  const servers = await readServers(from)
  const server = servers.find(s => s.name === name && (s.project || null) === (project || null))
  if (!server) throw httpError(404, 'Server not found')
  const results = []
  for (const t of targets) {
    try {
      await addMcp(t, server)
      results.push({ agent: t, ok: true })
    } catch (e) {
      results.push({ agent: t, ok: false, error: e.message })
    }
  }
  return results
}
