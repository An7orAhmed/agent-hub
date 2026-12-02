import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { AGENTS } from './registry.js'
import { expand, tilde, readJson, updateJson, httpError } from './files.js'

const SETTINGS = '~/.claude/settings.json'

async function count(dir, test) {
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
  return entries.filter(test).length
}

async function pluginInfo(installPath) {
  const manifest = await readJson(path.join(installPath, '.claude-plugin', 'plugin.json'), {})
  const mcp = await readJson(path.join(installPath, '.mcp.json'), null)
  return {
    description: manifest.description || '',
    author: manifest.author?.name || manifest.author || '',
    homepage: manifest.homepage || manifest.repository || '',
    skills: await count(path.join(installPath, 'skills'), e => e.isDirectory()),
    commands: await count(path.join(installPath, 'commands'), e => e.name.endsWith('.md')),
    agents: await count(path.join(installPath, 'agents'), e => e.name.endsWith('.md')),
    hooks: Boolean(manifest.hooks) || fs.existsSync(path.join(installPath, 'hooks')),
    mcp: Object.keys(mcp?.mcpServers || mcp || {}).length
  }
}

export async function listPlugins() {
  const installed = await readJson('~/.claude/plugins/installed_plugins.json', { plugins: {} })
  const settings = await readJson(SETTINGS, {})
  const enabled = settings.enabledPlugins || {}
  const marketplaces = await readJson('~/.claude/plugins/known_marketplaces.json', {})
  const claude = []
  for (const [id, entries] of Object.entries(installed.plugins || {})) {
    const p = entries[0] || {}
    const [name, marketplace] = id.split('@')
    claude.push({
      id,
      name,
      marketplace,
      version: p.version,
      scope: p.scope,
      installedAt: p.installedAt,
      updatedAt: p.lastUpdated,
      path: p.installPath && tilde(p.installPath),
      enabled: enabled[id] !== false,
      ...(p.installPath ? await pluginInfo(p.installPath) : {})
    })
  }
  const extensions = []
  for (const a of AGENTS.filter(x => x.extensions)) {
    const dir = expand(a.extensions)
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      if (e.name.startsWith('.')) continue
      extensions.push({ agent: a.id, name: e.name.replace(/\.(ts|js|mjs)$/, ''), path: tilde(path.join(dir, e.name)), folder: e.isDirectory() })
    }
  }
  const market = Object.entries(marketplaces).map(([name, m]) => ({
    name,
    source: m.source?.repo || m.source?.url || m.source?.path || '',
    updatedAt: m.lastUpdated
  }))
  return { claude: claude.sort((a, b) => a.name.localeCompare(b.name)), extensions, marketplaces: market }
}

export async function togglePlugin(id, on) {
  const installed = await readJson('~/.claude/plugins/installed_plugins.json', { plugins: {} })
  if (!installed.plugins?.[id]) throw httpError(404, 'Plugin not installed')
  return updateJson(SETTINGS, data => {
    data.enabledPlugins = { ...(data.enabledPlugins || {}), [id]: Boolean(on) }
  })
}
