import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { HOME, DATA_DIR, httpError } from './files.js'
import { IS_WIN, IS_MAC, IS_LINUX, sizes, diskInfo } from './platform.js'
import { ENV_PATH } from './manager.js'

const run = promisify(execFile)
const DAY = 86400000
const j = path.join
const LOCAL = process.env.LOCALAPPDATA || j(HOME, 'AppData', 'Local')
const ROAMING = process.env.APPDATA || j(HOME, 'AppData', 'Roaming')
const XDG = process.env.XDG_CACHE_HOME || j(HOME, '.cache')
const TMP = os.tmpdir()
const LIB = j(HOME, 'Library')
const pick = (mac, linux, win) => (IS_MAC ? mac : IS_LINUX ? linux : IS_WIN ? win : null) || []
const codeDir = IS_MAC ? j(LIB, 'Application Support', 'Code') : IS_WIN ? j(ROAMING, 'Code') : j(HOME, '.config', 'Code')

const TARGETS = [
  { id: 'temp', label: 'Temp files', group: 'System', icon: 'clock', risk: 'safe', note: 'Older than a day', paths: [TMP, ...(IS_WIN ? [j(LOCAL, 'Temp')] : [])], olderThan: DAY },
  { id: 'trash', label: IS_WIN ? 'Recycle Bin' : 'Trash', group: 'System', icon: 'trash', risk: 'caution', note: 'Gone for good', paths: pick([j(HOME, '.Trash')], [j(HOME, '.local/share/Trash/files'), j(HOME, '.local/share/Trash/info')], []), cmd: IS_WIN ? ['powershell.exe', ['-NoProfile', '-Command', 'Clear-RecycleBin -Force -ErrorAction SilentlyContinue']] : null },
  { id: 'logs', label: 'User logs', group: 'System', icon: 'file', risk: 'safe', paths: pick([j(LIB, 'Logs')], [], []) },
  { id: 'app-caches', label: 'App caches', group: 'System', icon: 'archive', risk: 'safe', note: 'Apps rebuild them', paths: pick([j(LIB, 'Caches')], [XDG], [j(LOCAL, 'Microsoft', 'Windows', 'INetCache')]), children: true },
  { id: 'npm', label: 'npm cache', group: 'Package managers', icon: 'download', risk: 'redownload', paths: [IS_WIN ? j(LOCAL, 'npm-cache') : j(HOME, '.npm', '_cacache')], cmd: ['npm', ['cache', 'clean', '--force']] },
  { id: 'pnpm', label: 'pnpm store', group: 'Package managers', icon: 'download', risk: 'safe', note: 'Unused packages only', paths: pick([j(LIB, 'pnpm', 'store')], [j(HOME, '.local/share/pnpm/store')], [j(LOCAL, 'pnpm', 'store')]), cmd: ['pnpm', ['store', 'prune']], sizeOnlyWithCmd: true },
  { id: 'yarn', label: 'Yarn cache', group: 'Package managers', icon: 'download', risk: 'redownload', paths: pick([j(LIB, 'Caches', 'Yarn')], [j(XDG, 'yarn')], [j(LOCAL, 'Yarn', 'Cache')]), cmd: ['yarn', ['cache', 'clean']] },
  { id: 'bun', label: 'Bun cache', group: 'Package managers', icon: 'download', risk: 'redownload', paths: [j(HOME, '.bun', 'install', 'cache')] },
  { id: 'pip', label: 'pip cache', group: 'Package managers', icon: 'download', risk: 'redownload', paths: pick([j(LIB, 'Caches', 'pip')], [j(XDG, 'pip')], [j(LOCAL, 'pip', 'Cache')]) },
  { id: 'uv', label: 'uv cache', group: 'Package managers', icon: 'download', risk: 'redownload', paths: pick([j(XDG, 'uv')], [j(XDG, 'uv')], [j(LOCAL, 'uv', 'cache')]), cmd: ['uv', ['cache', 'clean']] },
  { id: 'poetry', label: 'Poetry cache', group: 'Package managers', icon: 'download', risk: 'redownload', paths: pick([j(LIB, 'Caches', 'pypoetry')], [j(XDG, 'pypoetry')], [j(LOCAL, 'pypoetry', 'Cache')]) },
  { id: 'pub', label: 'Flutter pub cache', group: 'Dev tools', icon: 'download', risk: 'redownload', note: 'Run pub get after', paths: IS_WIN ? [j(LOCAL, 'Pub', 'Cache', 'hosted'), j(LOCAL, 'Pub', 'Cache', 'git')] : [j(HOME, '.pub-cache', 'hosted'), j(HOME, '.pub-cache', 'git')] },
  { id: 'gradle', label: 'Gradle caches', group: 'Dev tools', icon: 'download', risk: 'redownload', paths: [j(HOME, '.gradle', 'caches'), j(HOME, '.gradle', 'daemon'), j(HOME, '.gradle', 'wrapper', 'dists')] },
  { id: 'android', label: 'Android build cache', group: 'Dev tools', icon: 'archive', risk: 'safe', paths: [j(HOME, '.android', 'cache'), j(HOME, '.android', 'build-cache')] },
  { id: 'xcode', label: 'Xcode DerivedData', group: 'Dev tools', icon: 'archive', risk: 'safe', paths: pick([j(LIB, 'Developer', 'Xcode', 'DerivedData')], [], []) },
  { id: 'devicesupport', label: 'iOS DeviceSupport', group: 'Dev tools', icon: 'archive', risk: 'redownload', note: 'Rebuilt when a device connects', paths: pick([j(LIB, 'Developer', 'Xcode', 'iOS DeviceSupport')], [], []) },
  { id: 'simulator', label: 'Simulator caches', group: 'Dev tools', icon: 'archive', risk: 'safe', paths: pick([j(LIB, 'Developer', 'CoreSimulator', 'Caches')], [], []) },
  { id: 'cocoapods', label: 'CocoaPods cache', group: 'Dev tools', icon: 'download', risk: 'redownload', paths: pick([j(LIB, 'Caches', 'CocoaPods')], [], []) },
  { id: 'cargo', label: 'Cargo registry cache', group: 'Dev tools', icon: 'download', risk: 'redownload', paths: [j(HOME, '.cargo', 'registry', 'cache'), j(HOME, '.cargo', 'git', 'checkouts')] },
  { id: 'go', label: 'Go build cache', group: 'Dev tools', icon: 'archive', risk: 'safe', paths: pick([j(LIB, 'Caches', 'go-build')], [j(XDG, 'go-build')], [j(LOCAL, 'go-build')]), cmd: ['go', ['clean', '-cache']] },
  { id: 'homebrew', label: 'Homebrew downloads', group: 'Dev tools', icon: 'download', risk: 'safe', paths: pick([j(LIB, 'Caches', 'Homebrew')], [j(XDG, 'Homebrew')], []), cmd: IS_WIN ? null : ['brew', ['cleanup', '--prune=all']] },
  { id: 'vscode', label: 'VS Code caches', group: 'Apps', icon: 'code', risk: 'safe', note: 'Close VS Code first', paths: ['Cache', 'CachedData', 'CachedExtensionVSIXs', 'GPUCache', j('Service Worker', 'CacheStorage')].map(d => j(codeDir, d)) },
  { id: 'docker', label: 'Docker unused data', group: 'Apps', icon: 'archive', risk: 'caution', note: 'Stopped containers, dangling images, build cache', paths: [], cmd: ['docker', ['system', 'prune', '-f']], dockerSize: true },
  { id: 'agent-hub', label: 'Agent Hub trash', group: 'Agent Hub', icon: 'trash', risk: 'caution', note: 'Cannot restore after', paths: [j(DATA_DIR, 'trash')] }
]

const SAFE_ROOTS = [HOME, TMP, ...(IS_WIN ? [LOCAL, ROAMING] : [])].map(p => path.resolve(p))
const isSafe = p => {
  const full = path.resolve(p)
  return SAFE_ROOTS.some(r => full.startsWith(r + path.sep)) && !SAFE_ROOTS.includes(full) && !full.startsWith(path.resolve(j(HOME, '.agents')) + path.sep)
}

const overlaps = TARGETS.filter(t => !t.children).flatMap(t => t.paths).map(p => path.resolve(p))

async function children(dir, { olderThan, exclude = [] } = {}) {
  const entries = await fsp.readdir(dir).catch(() => [])
  const out = []
  for (const name of entries) {
    const full = j(dir, name)
    if (exclude.some(x => x === full || x.startsWith(full + path.sep))) continue
    if (olderThan) {
      const st = await fsp.lstat(full).catch(() => null)
      if (!st || Date.now() - st.mtimeMs < olderThan) continue
    }
    out.push(full)
  }
  return out
}

async function items(t) {
  if (t.children || t.olderThan) {
    const all = []
    for (const p of t.paths) all.push(...await children(p, { olderThan: t.olderThan, exclude: t.children ? overlaps : [] }))
    return all
  }
  return t.paths
}

async function binExists(bin) {
  for (const dir of ENV_PATH.split(path.delimiter)) {
    for (const ext of IS_WIN ? ['.exe', '.cmd', '.bat', ''] : ['']) {
      if (fs.existsSync(j(dir, bin + ext))) return true
    }
  }
  return false
}

async function dockerReclaimable() {
  const { stdout } = await run('docker', ['system', 'df', '--format', '{{.Reclaimable}}'], { timeout: 20000, env: { ...process.env, PATH: ENV_PATH } }).catch(() => ({ stdout: '' }))
  const units = { B: 1, KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 }
  return stdout.split('\n').reduce((sum, line) => {
    const m = line.match(/([\d.]+)\s*([KMGT]?B)/i)
    return sum + (m ? Number(m[1]) * (units[m[2].toUpperCase()] || 1) : 0)
  }, 0)
}

async function measure(t) {
  const hasCmd = t.cmd ? await binExists(t.cmd[0]) : false
  if (t.dockerSize) return { size: hasCmd ? await dockerReclaimable() : 0, available: hasCmd, count: 0 }
  const list = await items(t)
  const map = await sizes(list.filter(isSafe))
  const size = [...map.values()].reduce((a, b) => a + b, 0)
  return { size, available: size > 0 && (!t.sizeOnlyWithCmd || hasCmd), count: map.size, viaCmd: hasCmd }
}

export async function scanCleaner() {
  const results = await Promise.all(TARGETS.map(async t => {
    const m = await measure(t).catch(() => ({ size: 0, available: false }))
    const { paths, cmd, children: _, olderThan, sizeOnlyWithCmd, dockerSize, ...rest } = t
    return { ...rest, ...m }
  }))
  return { platform: process.platform, disk: await diskInfo(HOME), targets: results.filter(t => t.available && t.size >= 1e6) }
}

async function removeAll(list) {
  let errors = 0
  for (const p of list) {
    if (!isSafe(p)) continue
    await fsp.rm(p, { recursive: true, force: true, maxRetries: 2 }).catch(() => errors++)
  }
  return errors
}

async function cleanOne(t) {
  const before = await measure(t).catch(() => ({ size: 0 }))
  let note = ''
  let done = false
  if (t.cmd && await binExists(t.cmd[0])) {
    try {
      await run(t.cmd[0], t.cmd[1], { timeout: 600000, maxBuffer: 16 * 1024 * 1024, env: { ...process.env, PATH: ENV_PATH } })
      done = true
    } catch (e) {
      note = String(e.stderr || e.message).trim().split('\n').pop()
    }
  }
  if (!done && !t.dockerSize) {
    const targets = t.children || t.olderThan ? await items(t) : (await Promise.all(t.paths.map(p => children(p)))).flat()
    const errors = await removeAll(targets)
    note = errors ? `${errors} item${errors > 1 ? 's' : ''} in use` : ''
  }
  const after = await measure(t).catch(() => ({ size: 0 }))
  return { id: t.id, freed: Math.max(0, before.size - after.size), note }
}

export async function runCleaner(ids) {
  const chosen = TARGETS.filter(t => ids?.includes(t.id))
  if (!chosen.length) throw httpError(400, 'Pick something to clean')
  const results = []
  for (const t of chosen) results.push(await cleanOne(t))
  return { results, freed: results.reduce((a, r) => a + r.freed, 0), disk: await diskInfo(HOME) }
}
