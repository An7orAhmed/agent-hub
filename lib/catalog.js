import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { expand, readJson, httpError, HOME } from './files.js'
import { ENV_PATH } from './manager.js'

const run = promisify(execFile)
const REGISTRY = 'https://registry.modelcontextprotocol.io/v0/servers'
const cache = new Map()

const npx = (pkg, ...args) => ({ transport: 'stdio', command: 'npx', args: ['-y', pkg, ...args] })
const uvx = (pkg, ...args) => ({ transport: 'stdio', command: 'uvx', args: [pkg, ...args] })
const http = (url, headers = {}) => ({ transport: 'http', url, headers })

export const POPULAR = [
  { name: 'context7', title: 'Context7', description: 'Up to date library docs for any package', ...http('https://mcp.context7.com/mcp') },
  { name: 'playwright', title: 'Playwright', description: 'Drive a real browser: click, type, screenshot', ...npx('@playwright/mcp@latest') },
  { name: 'chrome-devtools', title: 'Chrome DevTools', description: 'Debug pages, network and performance in Chrome', ...npx('chrome-devtools-mcp@latest') },
  { name: 'github', title: 'GitHub', description: 'Issues, pull requests, code search', ...http('https://api.githubcopilot.com/mcp/', { Authorization: 'Bearer ' }) },
  { name: 'filesystem', title: 'Filesystem', description: 'Read and write files in chosen folders', ...npx('@modelcontextprotocol/server-filesystem', '~/MyWork') },
  { name: 'memory', title: 'Memory', description: 'Knowledge graph memory across sessions', ...npx('@modelcontextprotocol/server-memory') },
  { name: 'sequential-thinking', title: 'Sequential Thinking', description: 'Step by step problem solving', ...npx('@modelcontextprotocol/server-sequential-thinking') },
  { name: 'fetch', title: 'Fetch', description: 'Fetch web pages as markdown', ...uvx('mcp-server-fetch') },
  { name: 'git', title: 'Git', description: 'Read, search and edit git repos', ...uvx('mcp-server-git') },
  { name: 'linear', title: 'Linear', description: 'Issues and projects in Linear', ...http('https://mcp.linear.app/mcp') },
  { name: 'notion', title: 'Notion', description: 'Pages and databases in Notion', ...http('https://mcp.notion.com/mcp') },
  { name: 'sentry', title: 'Sentry', description: 'Errors and performance issues', ...http('https://mcp.sentry.dev/mcp') },
  { name: 'stripe', title: 'Stripe', description: 'Payments, customers, billing', ...http('https://mcp.stripe.com') },
  { name: 'supabase', title: 'Supabase', description: 'Database, auth and storage', ...http('https://mcp.supabase.com/mcp') },
  { name: 'figma', title: 'Figma Desktop', description: 'Design context from the Figma app', ...http('http://127.0.0.1:3845/mcp') }
]

function fromPackage(pkg) {
  const env = Object.fromEntries((pkg.environmentVariables || []).map(v => [v.name, v.default || '']))
  const args = (pkg.packageArguments || []).flatMap(a => a.type === 'named' ? [a.name, a.value || a.default || ''].filter(Boolean) : [a.value || a.default || a.valueHint || ''].filter(Boolean))
  const versioned = v => pkg.version && pkg.version !== 'latest' ? v : ''
  if (pkg.registryType === 'npm') return { transport: 'stdio', command: 'npx', args: ['-y', `${pkg.identifier}${versioned(`@${pkg.version}`)}`, ...args], env }
  if (pkg.registryType === 'pypi') return { transport: 'stdio', command: 'uvx', args: [`${pkg.identifier}${versioned(`==${pkg.version}`)}`, ...args], env }
  if (pkg.registryType === 'oci') return { transport: 'stdio', command: 'docker', args: ['run', '-i', '--rm', ...Object.keys(env).flatMap(k => ['-e', k]), pkg.identifier.includes(':') ? pkg.identifier : `${pkg.identifier}:${pkg.version || 'latest'}`, ...args], env }
  return null
}

function fromRemote(r) {
  const headers = Object.fromEntries((r.headers || []).map(h => [h.name, h.value || '']))
  return { transport: r.type === 'sse' ? 'sse' : 'http', url: r.url, headers }
}

const shortName = full => full.split('/').pop().replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/-?mcp(-server)?$/i, '').replace(/^mcp-?/i, '').slice(0, 40) || 'server'

const refreshing = new Map()

export async function searchRegistry(query = '', cursor = '') {
  const key = `${query}|${cursor}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < 10 * 60000) return hit.value
  if (!refreshing.has(key)) refreshing.set(key, fetchRegistry(key, query, cursor).finally(() => refreshing.delete(key)))
  if (hit) {
    refreshing.get(key).catch(() => {})
    return hit.value
  }
  return refreshing.get(key)
}

async function fetchRegistry(key, query, cursor) {
  const url = new URL(REGISTRY)
  url.searchParams.set('limit', '60')
  if (query) url.searchParams.set('search', query)
  if (cursor) url.searchParams.set('cursor', cursor)
  const res = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { accept: 'application/json' } }).catch(e => {
    throw httpError(502, `Registry unreachable: ${e.message}`)
  })
  if (!res.ok) throw httpError(502, `Registry error ${res.status}`)
  const json = await res.json()
  const seen = new Map()
  for (const entry of json.servers || []) {
    const s = entry.server
    const meta = entry._meta?.['io.modelcontextprotocol.registry/official']
    if (meta?.status && meta.status !== 'active') continue
    const configs = [...(s.packages || []).map(fromPackage), ...(s.remotes || []).map(fromRemote)].filter(Boolean)
    if (!configs.length) continue
    const item = {
      id: s.name,
      name: shortName(s.name),
      title: s.title || s._meta?.['io.modelcontextprotocol.registry/publisher-provided']?.title || s.name.split('/').pop(),
      description: s.description || '',
      version: s.version,
      website: s.websiteUrl || s.repository?.url || '',
      configs,
      latest: meta?.isLatest !== false
    }
    const prev = seen.get(s.name)
    if (!prev || (item.latest && !prev.latest)) seen.set(s.name, item)
  }
  const value = { servers: [...seen.values()], next: json.metadata?.nextCursor || null }
  cache.set(key, { at: Date.now(), value })
  return value
}

async function claudeCli(args, timeout = 180000) {
  try {
    const { stdout, stderr } = await run('claude', args, { cwd: HOME, timeout, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, PATH: ENV_PATH } })
    return { ok: true, output: `${stdout}${stderr}`.trim() }
  } catch (e) {
    throw httpError(500, `${e.stderr || e.stdout || e.message}`.trim().split('\n').slice(-4).join('\n'))
  }
}

export async function availablePlugins() {
  const known = await readJson('~/.claude/plugins/known_marketplaces.json', {})
  const installed = await readJson('~/.claude/plugins/installed_plugins.json', { plugins: {} })
  const out = []
  for (const [market, m] of Object.entries(known)) {
    const file = path.join(m.installLocation || expand(`~/.claude/plugins/marketplaces/${market}`), '.claude-plugin', 'marketplace.json')
    const data = await readJson(file, { plugins: [] })
    for (const p of data.plugins || []) {
      const id = `${p.name}@${market}`
      out.push({ id, name: p.name, title: p.displayName || p.name, marketplace: market, description: p.description || '', category: p.category || 'other', author: p.author?.name || p.author || '', homepage: p.homepage || '', installed: Boolean(installed.plugins?.[id]) })
    }
  }
  const markets = Object.entries(known).map(([name, m]) => ({ name, source: m.source?.repo || m.source?.url || m.source?.path || '', updatedAt: m.lastUpdated }))
  return { plugins: out.sort((a, b) => b.installed - a.installed || a.name.localeCompare(b.name)), marketplaces: markets }
}

const PLUGIN_ID = /^[\w.-]+@[\w.-]+$/

export function installPlugin(id) {
  if (!PLUGIN_ID.test(String(id))) throw httpError(400, 'Bad plugin id')
  return claudeCli(['plugin', 'install', id])
}

export function uninstallPlugin(id) {
  if (!PLUGIN_ID.test(String(id))) throw httpError(400, 'Bad plugin id')
  return claudeCli(['plugin', 'uninstall', id])
}

export function addMarketplace(source) {
  const s = String(source || '').trim()
  if (!/^([\w.-]+\/[\w.-]+|https?:\/\/\S+|git@\S+)$/.test(s)) throw httpError(400, 'Use owner/repo or a URL')
  return claudeCli(['plugin', 'marketplace', 'add', s])
}

export function updateMarketplaces() {
  return claudeCli(['plugin', 'marketplace', 'update'])
}
