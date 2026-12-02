import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { HOME, expand, tilde, httpError, writeText } from './files.js'
import { agent as findAgent } from './registry.js'
import { moveToTrash } from './trash.js'
import { childEnv } from './platform.js'

const run = promisify(execFile)
const NPM_ROOT = '/opt/homebrew/lib/node_modules'
const CASKROOM = '/opt/homebrew/Caskroom'
const CODE_CLI = '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code'
const SEARCH_PATH = ['~/.local/bin', '/opt/homebrew/bin', '/usr/local/bin', '~/.bun/bin', '~/.npm-global/bin', '~/.cargo/bin', '/usr/bin'].map(expand)
export const ENV_PATH = [...new Set([...SEARCH_PATH, ...(process.env.PATH || '').split(':')])].join(':')
const PROTECTED = new Set([HOME, expand('~/.agents'), expand('~/.agent-hub'), '/Applications', expand('~/Library'), expand('~/.config'), expand('~/.local'), expand('~/.cache')])

const support = name => `~/Library/Application Support/${name}`

export const PACKAGES = {
  claude: { bin: 'claude', npm: '@anthropic-ai/claude-code', cask: 'claude-code', native: ['~/.local/bin/claude', '~/.local/share/claude'], install: 'npm', leftovers: ['~/.claude', '~/.claude.json', '~/.claude.json.backup', '~/.local/state/claude', '~/.cache/claude', '~/Library/Caches/claude-cli-nodejs'] },
  codex: { bin: 'codex', npm: '@openai/codex', cask: 'codex', install: 'cask', leftovers: ['~/.codex'] },
  gemini: { bin: 'gemini', npm: '@google/gemini-cli', formula: 'gemini-cli', install: 'npm', leftovers: ['~/.gemini', support('Antigravity'), '~/.cache/gemini-cli'] },
  opencode: { bin: 'opencode', npm: 'opencode-ai', install: 'npm', leftovers: ['~/.config/opencode', '~/.local/share/opencode', '~/.local/state/opencode', '~/.cache/opencode'] },
  cursor: { bin: 'cursor-agent', app: 'Cursor.app', cask: 'cursor', install: 'cask', leftovers: ['~/.cursor', support('Cursor'), '~/.local/share/cursor-agent'] },
  copilot: { bin: 'copilot', npm: '@github/copilot', install: 'npm', leftovers: ['~/.copilot', '~/Library/Caches/copilot'] },
  windsurf: { app: 'Windsurf.app', cask: 'windsurf', install: 'cask', leftovers: ['~/.codeium/windsurf', '~/.windsurfrules', support('Windsurf')] },
  cline: { vscode: 'saoudrizwan.claude-dev', install: 'vscode', leftovers: ['~/.clinerules', '~/Documents/Cline'] },
  factory: { bin: 'droid', leftovers: ['~/.factory'] },
  trae: { app: 'Trae.app', leftovers: ['~/.trae', support('Trae')] },
  vibe: { bin: 'vibe', leftovers: ['~/.vibe'] },
  pi: { bin: 'pi', npm: '@mariozechner/pi-coding-agent', install: 'npm', leftovers: ['~/.pi'] },
  omp: { bin: 'omp', leftovers: ['~/.omp'] },
  hermes: { bin: 'hermes', leftovers: ['~/.hermes'] }
}

const lexists = p => fsp.lstat(p).then(() => true, () => false)
const readVersion = async dir => JSON.parse(await fsp.readFile(path.join(dir, 'package.json'), 'utf8').catch(() => '{}')).version || null

async function which(bin) {
  for (const dir of SEARCH_PATH) {
    const full = path.join(dir, bin)
    if (await lexists(full)) return full
  }
  return null
}

function classify(real) {
  const npm = real.match(/\/node_modules\/((?:@[^/]+\/)?[^/]+)/)
  if (npm) return { method: real.includes('/.bun/') ? 'bun' : 'npm', name: npm[1] }
  const cellar = real.match(/\/Cellar\/([^/]+)\/([^/]+)/)
  if (cellar) return { method: 'formula', name: cellar[1], version: cellar[2] }
  const cask = real.match(/\/Caskroom\/([^/]+)\/([^/]+)/)
  if (cask) return { method: 'cask', name: cask[1], version: cask[2] }
  return null
}

export async function detect(id) {
  const spec = PACKAGES[id]
  if (!spec) return { installs: [], canInstall: false }
  const installs = []
  const add = item => {
    if (!installs.some(i => i.method === item.method && i.name === item.name)) installs.push(item)
  }
  if (spec.bin) {
    const bin = await which(spec.bin)
    if (bin) {
      const real = await fsp.realpath(bin).catch(() => bin)
      const kind = classify(real)
      const nativeRoot = spec.native && expand(spec.native[1])
      if (kind) add({ ...kind, path: tilde(bin) })
      else if (nativeRoot && real.startsWith(nativeRoot + path.sep)) add({ method: 'native', name: spec.bin, version: path.basename(real), path: tilde(bin) })
      else add({ method: 'binary', name: spec.bin, path: tilde(bin) })
    }
  }
  if (spec.npm && fs.existsSync(path.join(NPM_ROOT, spec.npm))) add({ method: 'npm', name: spec.npm, version: await readVersion(path.join(NPM_ROOT, spec.npm)) })
  for (const i of installs) if (i.method === 'npm' && !i.version) i.version = await readVersion(path.join(NPM_ROOT, i.name))
  if (spec.cask && fs.existsSync(path.join(CASKROOM, spec.cask))) {
    const versions = await fsp.readdir(path.join(CASKROOM, spec.cask)).catch(() => [])
    add({ method: 'cask', name: spec.cask, version: versions.filter(v => !v.startsWith('.')).pop() })
  }
  if (spec.app && fs.existsSync(path.join('/Applications', spec.app)) && !installs.some(i => i.method === 'cask')) add({ method: 'app', name: spec.app, path: path.join('/Applications', spec.app) })
  if (spec.vscode) {
    const exts = await fsp.readdir(expand('~/.vscode/extensions')).catch(() => [])
    const hit = exts.find(e => e.startsWith(`${spec.vscode}-`))
    if (hit) add({ method: 'vscode', name: spec.vscode, version: hit.slice(spec.vscode.length + 1) })
  }
  return { installs, canInstall: Boolean(spec.install), installWith: spec.install || null }
}

export async function leftovers(id) {
  const a = findAgent(id)
  const spec = PACKAGES[id]
  if (!a) throw httpError(404, 'Unknown agent')
  const candidates = [...new Set([a.root, ...(a.extraRoots || []), ...(spec?.leftovers || [])].map(p => path.resolve(expand(p))))]
  const out = []
  for (const full of candidates) {
    if (PROTECTED.has(full) || !await lexists(full)) continue
    const { stdout } = await run('du', ['-sk', full], { timeout: 20000 }).catch(() => ({ stdout: '0' }))
    out.push({ path: tilde(full), size: Number(stdout.split('\t')[0]) * 1024 })
  }
  return out
}

const jobs = new Map()
let jobSeq = 0

export function startJob(agentId, action, steps, { onDone } = {}) {
  const id = String(++jobSeq)
  const job = { id, agent: agentId, action, status: 'running', log: '', started: Date.now(), ended: null }
  jobs.set(id, job)
  const write = text => {
    job.log = (job.log + text).slice(-60000)
  }
  ;(async () => {
    for (const step of steps) {
      if (typeof step === 'function') {
        try {
          write(`${await step()}\n`)
        } catch (e) {
          write(`${e.message}\n`)
          job.status = 'failed'
          break
        }
        continue
      }
      const [cmd, args, stepOpts = {}] = step
      write(`$ ${stepOpts.label || [cmd, ...args].join(' ')}\n`)
      const code = await new Promise(resolve => {
        const child = spawn(cmd, args, { env: childEnv({ PATH: ENV_PATH, HOMEBREW_NO_AUTO_UPDATE: '1', NONINTERACTIVE: '1', CI: '1', ...stepOpts.env }), cwd: stepOpts.cwd || HOME, stdio: ['ignore', 'pipe', 'pipe'] })
        child.stdout.on('data', d => write(d.toString()))
        child.stderr.on('data', d => write(d.toString()))
        child.on('error', e => {
          write(`${e.message}\n`)
          resolve(1)
        })
        child.on('close', resolve)
      })
      if (code !== 0) {
        write(`exit ${code}\n`)
        job.status = 'failed'
        break
      }
    }
    if (job.status === 'running') job.status = 'done'
    job.ended = Date.now()
    await Promise.resolve(onDone?.(job)).catch(() => {})
  })()
  return job
}

export function getJob(id) {
  const job = jobs.get(String(id))
  if (!job) throw httpError(404, 'Job not found')
  return job
}

export function listJobs() {
  return [...jobs.values()].slice(-20).reverse().map(({ log, ...j }) => j)
}

function installSteps(spec) {
  if (spec.install === 'npm') return [['npm', ['install', '-g', spec.npm]]]
  if (spec.install === 'cask') return [['brew', ['install', '--cask', spec.cask]]]
  if (spec.install === 'formula') return [['brew', ['install', spec.formula]]]
  if (spec.install === 'vscode') return [[CODE_CLI, ['--install-extension', spec.vscode]]]
  throw httpError(400, 'No installer for this agent')
}

function uninstallSteps(id, item) {
  const spec = PACKAGES[id]
  if (item.method === 'npm') return [['npm', ['uninstall', '-g', item.name]]]
  if (item.method === 'bun') return [['bun', ['remove', '-g', item.name]]]
  if (item.method === 'formula') return [['brew', ['uninstall', item.name]]]
  if (item.method === 'cask') return [['brew', ['uninstall', '--cask', item.name]]]
  if (item.method === 'vscode') return [[CODE_CLI, ['--uninstall-extension', item.name]]]
  if (item.method === 'native') return [async () => `Moved to trash: ${(await moveToTrash(spec.native.map(expand), `${id} binary`)).items.join(', ')}`]
  if (item.method === 'app') return [async () => `Moved to trash: ${(await moveToTrash([item.path], `${id} app`)).items.join(', ')}`]
  throw httpError(400, 'Remove this binary by hand')
}

export async function install(id) {
  const spec = PACKAGES[id]
  if (!spec?.install) throw httpError(400, 'No installer for this agent')
  return startJob(id, 'install', installSteps(spec))
}

export async function uninstall(id, method) {
  const { installs } = await detect(id)
  const targets = installs.filter(i => !method || i.method === method)
  if (!targets.length) throw httpError(404, 'Nothing installed')
  const steps = targets.flatMap(i => uninstallSteps(id, i))
  const kept = installs.find(i => !targets.includes(i) && i.path)
  if (kept) {
    const link = expand(kept.path)
    const target = await fsp.realpath(link).catch(() => null)
    if (target && !targets.some(t => classify(target)?.name === t.name)) {
      steps.push(async () => {
        if (await lexists(link) || !fs.existsSync(target)) return `Kept ${tilde(link)}`
        await fsp.symlink(target, link)
        return `Relinked ${tilde(link)} → ${tilde(target)}`
      })
    }
  }
  return startJob(id, 'uninstall', steps)
}

const configFiles = a => a.files.filter(f => f.kind === 'config').map(f => path.resolve(expand(f.path)))

const defaultContent = full => /\.jsonc?$/i.test(full) ? '{}\n' : ''

export async function resetConfig(id) {
  const a = findAgent(id)
  if (!a) throw httpError(404, 'Unknown agent')
  const reset = []
  for (const full of configFiles(a)) {
    if (!fs.existsSync(full)) continue
    await writeText(full, defaultContent(full), { trusted: true })
    reset.push(tilde(full))
  }
  return { reset }
}

export async function clearConfig(id) {
  const a = findAgent(id)
  if (!a) throw httpError(404, 'Unknown agent')
  const root = path.resolve(expand(a.root))
  if (PROTECTED.has(root)) throw httpError(400, 'Protected folder')
  return moveToTrash([root, ...configFiles(a).filter(f => !f.startsWith(root + path.sep))], `${a.name} config`)
}

export async function removeLeftovers(id, picked) {
  const found = await leftovers(id)
  const allowed = new Set(found.map(f => f.path))
  const chosen = (picked?.length ? picked : [...allowed]).filter(p => allowed.has(p))
  if (!chosen.length) throw httpError(404, 'No leftovers')
  return moveToTrash(chosen.map(expand), `${findAgent(id).name} leftovers`)
}

export async function agentStatus(id) {
  const [d, left] = await Promise.all([detect(id), leftovers(id)])
  return { ...d, leftovers: left, jobs: listJobs().filter(j => j.agent === id) }
}
