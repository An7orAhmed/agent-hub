import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { expand, httpError } from './files.js'
import { priceFor, loadPrices } from './pricing.js'

const ROOTS = { claude: expand('~/.claude/projects'), codex: expand('~/.codex/sessions') }
const TAIL_BYTES = 512 * 1024
const ID_PATTERN = /^[\w-]{6,80}$/
const found = new Map()

const sortedDirs = async dir => (await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])).filter(d => d.isDirectory()).map(d => d.name).sort().reverse()

async function findClaude(id) {
  for (const dir of await sortedDirs(ROOTS.claude)) {
    const file = path.join(ROOTS.claude, dir, `${id}.jsonl`)
    if (fs.existsSync(file)) return file
  }
  return null
}

async function findCodex(id, dir = ROOTS.codex, depth = 0) {
  if (depth === 3) {
    const name = (await fsp.readdir(dir).catch(() => [])).find(f => f.endsWith(`${id}.jsonl`))
    return name ? path.join(dir, name) : null
  }
  for (const sub of await sortedDirs(dir)) {
    const file = await findCodex(id, path.join(dir, sub), depth + 1)
    if (file) return file
  }
  return null
}

async function sessionFile(agent, id) {
  const key = `${agent}:${id}`
  if (found.has(key) && fs.existsSync(found.get(key))) return found.get(key)
  const file = agent === 'claude' ? await findClaude(id) : await findCodex(id)
  if (file) found.set(key, file)
  return file
}

async function tailLines(file) {
  const handle = await fsp.open(file, 'r')
  try {
    const { size } = await handle.stat()
    const length = Math.min(size, TAIL_BYTES)
    const buf = Buffer.alloc(length)
    await handle.read(buf, 0, length, size - length)
    const lines = buf.toString('utf8').split('\n')
    if (length < size) lines.shift()
    return lines.reverse()
  } finally {
    await handle.close()
  }
}

const parse = line => {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

function claudeLast(lines) {
  for (const o of lines.map(parse)) {
    const u = o?.type === 'assistant' && !o.isSidechain && o.message?.model !== '<synthetic>' && o.message?.usage
    if (!u) continue
    const tokens = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0)
    return { tokens, model: o.message.model, at: Date.parse(o.timestamp) || null }
  }
  return null
}

function codexLast(lines) {
  let last = null
  for (const o of lines.map(parse)) {
    if (!last && o?.type === 'event_msg' && o.payload?.type === 'token_count' && o.payload.info?.last_token_usage) {
      const u = o.payload.info.last_token_usage
      last = { tokens: (u.input_tokens || 0) + (u.output_tokens || 0), model: null, at: Date.parse(o.timestamp) || null }
    }
    if (last && o?.type === 'turn_context' && o.payload?.model) return { ...last, model: o.payload.model }
  }
  return last
}

export function restoreCost(tokens, model) {
  const p = priceFor(model)
  if (!p || !tokens) return { warm: null, cold: null }
  return { warm: tokens * p.cacheRead / 1e6, cold: tokens * (p.cacheWrite || p.input) / 1e6 }
}

export async function sessionContext(agent, id, fallbackModel = '') {
  if (!ROOTS[agent]) throw httpError(400, 'Unknown agent')
  if (!ID_PATTERN.test(String(id || ''))) throw httpError(400, 'Bad session id')
  await loadPrices()
  const file = await sessionFile(agent, id)
  if (!file) return null
  const last = (agent === 'claude' ? claudeLast : codexLast)(await tailLines(file))
  if (!last?.tokens) return null
  const model = last.model || fallbackModel
  return { ...last, model, ...restoreCost(last.tokens, model) }
}
