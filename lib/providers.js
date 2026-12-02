import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { DATA_DIR, readJson, httpError, expand } from './files.js'
import { parseToml } from './toml.js'

const PROVIDERS_FILE = path.join(DATA_DIR, 'providers.json')
const KEYS_FILE = path.join(DATA_DIR, 'credentials.json')
const AGENTS = ['claude', 'codex']

const CLAUDE_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2']

const BUILTIN = [
  { id: 'anthropic', agent: 'claude', name: 'Anthropic', builtin: true },
  { id: 'openai', agent: 'codex', name: 'OpenAI', builtin: true },
  { id: 'ollama', agent: 'codex', name: 'Ollama', builtin: true, oss: 'ollama', local: true },
  { id: 'lmstudio', agent: 'codex', name: 'LM Studio', builtin: true, oss: 'lmstudio', local: true }
]

const slug = v => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)

async function writePrivate(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
  await fsp.rename(tmp, file)
}

const loadCustom = () => readJson(PROVIDERS_FILE, [])
const loadKeys = () => readJson(KEYS_FILE, {})

async function codexModels() {
  const cache = await readJson('~/.codex/models_cache.json', {})
  const list = (cache.models || []).map(m => m.slug || m.id).filter(m => m && !/auto-review|reserve/.test(m))
  return list
}

async function defaults() {
  const settings = await readJson('~/.claude/settings.json', {})
  const toml = fs.existsSync(expand('~/.codex/config.toml')) ? parseToml(await fsp.readFile(expand('~/.codex/config.toml'), 'utf8')) : {}
  return { claude: settings.model || null, codex: toml.model || null, codexEffort: toml.model_reasoning_effort || null }
}

export async function listProviders() {
  const [custom, keys, codex, def] = await Promise.all([loadCustom(), loadKeys(), codexModels(), defaults()])
  const all = [...BUILTIN, ...custom].map(p => {
    const base = p.builtin ? (p.agent === 'claude' ? CLAUDE_MODELS : p.local ? [] : codex) : []
    return { ...p, models: [...new Set([...base, ...(p.models || [])])], hasKey: Boolean(keys[p.id]) }
  })
  return { providers: all, defaults: def }
}

export async function saveProvider(body) {
  const agent = body?.agent
  if (!AGENTS.includes(agent)) throw httpError(400, 'Pick Claude or Codex')
  const name = String(body.name || '').trim()
  const baseUrl = String(body.baseUrl || '').trim()
  if (!name) throw httpError(400, 'Name is required')
  if (!/^https?:\/\/[^\s]+$/.test(baseUrl)) throw httpError(400, 'Base URL must start with http:// or https://')
  const id = body.id && !BUILTIN.some(b => b.id === body.id) ? body.id : `${agent}-${slug(name)}`
  if (BUILTIN.some(b => b.id === id)) throw httpError(400, 'Name is taken')
  const provider = {
    id,
    agent,
    name,
    baseUrl,
    models: String(body.models || '').split(/[\s,]+/).map(s => s.trim()).filter(Boolean),
    authHeader: body.authHeader === 'x-api-key' ? 'x-api-key' : 'bearer',
    wireApi: body.wireApi === 'chat' ? 'chat' : 'responses'
  }
  const list = (await loadCustom()).filter(p => p.id !== id)
  await writePrivate(PROVIDERS_FILE, [...list, provider])
  if (typeof body.key === 'string' && body.key.trim()) {
    const keys = await loadKeys()
    keys[id] = body.key.trim()
    await writePrivate(KEYS_FILE, keys)
  }
  return listProviders()
}

export async function deleteProvider(id) {
  if (BUILTIN.some(b => b.id === id)) throw httpError(400, 'Built in provider')
  await writePrivate(PROVIDERS_FILE, (await loadCustom()).filter(p => p.id !== id))
  const keys = await loadKeys()
  delete keys[id]
  await writePrivate(KEYS_FILE, keys)
  return listProviders()
}

export async function providerRuntime(id, agent) {
  const { providers } = await listProviders()
  const p = providers.find(x => x.id === id) || providers.find(x => x.agent === agent && x.builtin && !x.local)
  if (!p || p.agent !== agent) throw httpError(400, 'Provider does not match agent')
  if (p.builtin && !p.oss) return { provider: p, env: {}, args: [] }
  if (p.oss) return { provider: p, env: {}, args: ['--oss', '--local-provider', p.oss] }
  const key = (await loadKeys())[p.id] || ''
  if (agent === 'claude') {
    const env = { ANTHROPIC_BASE_URL: p.baseUrl }
    if (key) env[p.authHeader === 'x-api-key' ? 'ANTHROPIC_API_KEY' : 'ANTHROPIC_AUTH_TOKEN'] = key
    return { provider: p, env, args: [] }
  }
  const section = `model_providers.${p.id.replace(/[^a-z0-9_-]/gi, '_')}`
  const args = ['-c', `${section}.name="${p.name.replace(/"/g, '')}"`, '-c', `${section}.base_url="${p.baseUrl}"`, '-c', `${section}.wire_api="${p.wireApi}"`, '-c', `model_provider="${section.split('.')[1]}"`]
  if (key) args.push('-c', `${section}.env_key="AGENT_HUB_PROVIDER_KEY"`)
  return { provider: p, env: key ? { AGENT_HUB_PROVIDER_KEY: key } : {}, args }
}
