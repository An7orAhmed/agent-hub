import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import fsp from 'node:fs/promises'
import { expand, readJson, updateJson, httpError } from './files.js'

const CAVEMAN_CONFIG = '~/.config/caveman/config.json'
export const CAVEMAN_MODES = ['off', 'lite', 'full', 'ultra', 'wenyan-lite', 'wenyan', 'wenyan-ultra']

const run = promisify(execFile)

async function rtk(args) {
  const { stdout } = await run('rtk', args, { timeout: 15000, maxBuffer: 8 * 1024 * 1024, cwd: process.env.HOME })
  return stdout
}

export async function rtkStatus() {
  try {
    const version = (await rtk(['--version'])).trim()
    const gain = JSON.parse(await rtk(['gain', '--format', 'json', '--daily']).catch(() => rtk(['gain', '--format', 'json'])))
    const config = await rtk(['init', '--show']).catch(() => '')
    return { installed: true, version, gain, config }
  } catch (e) {
    return { installed: false, error: e.code === 'ENOENT' ? 'rtk not found' : e.message }
  }
}

export async function cavemanStatus() {
  const installed = await readJson('~/.claude/plugins/installed_plugins.json', { plugins: {} })
  const id = Object.keys(installed.plugins || {}).find(k => k.startsWith('caveman@'))
  if (!id) return { installed: false }
  const settings = await readJson('~/.claude/settings.json', {})
  const lastMode = (await fsp.readFile(expand('~/.claude/.caveman-active'), 'utf8').catch(() => '')).trim() || null
  const config = await readJson(CAVEMAN_CONFIG, {})
  const envMode = process.env.CAVEMAN_DEFAULT_MODE?.toLowerCase()
  const mode = String(envMode || config?.defaultMode || 'full').toLowerCase()
  const log = (await fsp.readFile(expand('~/.claude/.caveman-mode-log.jsonl'), 'utf8').catch(() => '')).split('\n').filter(Boolean)
  const sessions = new Set()
  let last = null
  for (const line of log) {
    try {
      const o = JSON.parse(line)
      sessions.add(o.session_id)
      last = o.ts
    } catch {}
  }
  return { installed: true, id, enabled: settings.enabledPlugins?.[id] !== false, mode, lastMode, modes: CAVEMAN_MODES, sessions: sessions.size, lastUsed: last }
}

export async function saversStatus() {
  const [rtk, caveman] = await Promise.all([rtkStatus(), cavemanStatus()])
  return { rtk, caveman }
}

export async function setCavemanMode(mode) {
  if (!CAVEMAN_MODES.includes(mode)) throw httpError(400, 'Unknown mode')
  await updateJson(CAVEMAN_CONFIG, data => {
    data.defaultMode = mode
  })
  return cavemanStatus()
}
