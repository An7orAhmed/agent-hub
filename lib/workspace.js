import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { HOME, DATA_DIR, expand, tilde, httpError, readJson, atomicWrite, setProjectRoots } from './files.js'
import { IS_MAC, IS_WIN, IS_LINUX, shellArgs, openCommand, diskInfo } from './platform.js'
import { projects as trackerProjects } from './tracker.js'
import { nodeWeb, PY_WEB } from './web.js'

const run = promisify(execFile)
const WORKSPACE_FILE = path.join(DATA_DIR, 'workspace.json')
const LONG = new Set(['dev', 'start', 'serve', 'preview', 'watch'])
const detectCache = new Map()
const gitCache = new Map()
const gitBusy = new Map()
const gitQueue = []
const GIT_TTL = 15000
const GIT_SLOTS = 4
let gitRunning = 0
export const clearGitCache = dir => gitCache.delete(dir)

async function gitSlot(fn) {
  if (gitRunning >= GIT_SLOTS) await new Promise(resolve => gitQueue.push(resolve))
  gitRunning++
  try {
    return await fn()
  } finally {
    gitRunning--
    gitQueue.shift()?.()
  }
}

const exists = (dir, name) => fs.existsSync(path.join(dir, name))
const readText = file => fsp.readFile(file, 'utf8').catch(() => '')

export async function loadWorkspace() {
  const w = await readJson(WORKSPACE_FILE, {})
  return { pinned: w.pinned || [], hidden: w.hidden || [], custom: w.custom || {} }
}

const saveWorkspace = w => atomicWrite(WORKSPACE_FILE, JSON.stringify(w, null, 2))

const LOCKS = [['pnpm-lock.yaml', 'pnpm'], ['pnpm-workspace.yaml', 'pnpm'], ['bun.lock', 'bun'], ['bun.lockb', 'bun'], ['yarn.lock', 'yarn'], ['.yarnrc.yml', 'yarn'], ['package-lock.json', 'npm'], ['npm-shrinkwrap.json', 'npm'], ['deno.lock', 'deno']]

function detectPm(dir, pkg) {
  const field = String(pkg.packageManager || '').split('@')[0]
  let cur = dir
  for (let i = 0; i < 4; i++) {
    const hit = LOCKS.find(([f]) => exists(cur, f))
    if (hit) return { pm: hit[1], via: i ? `${hit[0]} in parent` : hit[0] }
    if (exists(cur, '.git') || cur === HOME) break
    const up = path.dirname(cur)
    if (up === cur) break
    cur = up
  }
  if (['pnpm', 'yarn', 'bun', 'npm'].includes(field)) return { pm: field, via: 'packageManager' }
  return { pm: 'npm', via: 'default' }
}

function nodeType(pkg) {
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  return deps.next ? 'next' : deps.expo ? 'expo' : deps['react-native'] ? 'react-native' : deps.nuxt ? 'nuxt' : deps['@sveltejs/kit'] ? 'svelte' : deps.astro ? 'astro' : deps.electron ? 'electron' : deps['@nestjs/core'] ? 'nest' : deps.react ? 'react' : deps.vue ? 'vue' : deps.vite ? 'vite' : 'node'
}

const runnerFor = pm => pm === 'deno' ? 'deno task' : `${pm} run`

async function workspaceGlobs(dir, pkg) {
  const list = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages || []
  const yaml = await readText(path.join(dir, 'pnpm-workspace.yaml'))
  const block = yaml.match(/^packages:\s*\n((?:\s+-.*\n?)+)/m)?.[1] || ''
  const fromYaml = [...block.matchAll(/^\s+-\s*['"]?([^'"\n#]+?)['"]?\s*$/gm)].map(m => m[1])
  return [...list, ...fromYaml].filter(g => g && !g.startsWith('!'))
}

async function workspaceDirs(dir, pkg) {
  const dirs = []
  for (const glob of await workspaceGlobs(dir, pkg)) {
    const clean = glob.replace(/\/\*\*?$/, '')
    if (clean === glob) {
      dirs.push(clean)
      continue
    }
    const kids = await fsp.readdir(path.join(dir, clean), { withFileTypes: true }).catch(() => [])
    dirs.push(...kids.filter(k => k.isDirectory()).map(k => `${clean}/${k.name}`))
  }
  return [...new Set(dirs)].slice(0, 20)
}

async function workspaceCommands(dir, pkg, pm) {
  const commands = []
  for (const rel of await workspaceDirs(dir, pkg)) {
    const sub = await readJson(path.join(dir, rel, 'package.json'), null)
    const script = ['dev', 'start'].find(s => sub?.scripts?.[s])
    if (!script) continue
    const name = (sub.name || rel).replace(/^@[^/]+\//, '')
    const web = nodeWeb(nodeType(sub), script, sub.scripts[script], pm)
    commands.push({ id: `ws:${rel}:${script}`, label: `${name} ${script}`, cmd: `cd "${rel}" && ${runnerFor(pm)} ${script}`, long: true, group: 'serve', web: web?.style === 'env' ? null : web })
  }
  return commands.slice(0, 8)
}

function nodeInfo(dir, pkg) {
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  const { pm, via } = detectPm(dir, pkg)
  const type = nodeType(pkg)
  const scripts = Object.keys(pkg.scripts || {})
  const order = ['dev', 'start', 'serve', 'preview', 'watch', 'build', 'test', 'lint', 'typecheck', 'format']
  const picked = [...order.filter(s => scripts.includes(s)), ...scripts.filter(s => !order.includes(s))].slice(0, 12)
  const runner = runnerFor(pm)
  const commands = picked.map(s => ({ id: `script:${s}`, label: s, cmd: `${runner} ${s}`, long: LONG.has(s), group: LONG.has(s) ? 'serve' : 'task', web: LONG.has(s) ? nodeWeb(type, s, pkg.scripts[s], pm) : null }))
  const hasDeps = Object.keys(deps).length > 0
  commands.push({ id: 'install', label: `${pm} install`, cmd: `${pm} install`, group: 'setup', needed: hasDeps && !exists(dir, 'node_modules') })
  return { type, commands, tool: { name: pm, via } }
}

async function flutterInfo(dir, pubspec) {
  const flutter = /^\s*flutter:/m.test(pubspec) || /sdk:\s*flutter/.test(pubspec)
  const fvm = exists(dir, '.fvmrc') || exists(dir, '.fvm')
  const bin = flutter ? (fvm ? 'fvm flutter' : 'flutter') : 'dart'
  const commands = flutter ? [
    { id: 'flutter:run', label: 'run', cmd: `${bin} run`, long: true, interactive: true, device: true, group: 'serve' },
    { id: 'flutter:pub-get', label: 'pub get', cmd: `${bin} pub get`, group: 'setup', needed: !exists(dir, '.dart_tool') },
    { id: 'flutter:analyze', label: 'analyze', cmd: `${bin} analyze`, group: 'task' },
    { id: 'flutter:test', label: 'test', cmd: `${bin} test`, group: 'task' },
    { id: 'flutter:build-web', label: 'build web', cmd: `${bin} build web`, group: 'task' },
    { id: 'flutter:clean', label: 'clean', cmd: `${bin} clean`, group: 'setup' }
  ] : [
    { id: 'dart:run', label: 'run', cmd: 'dart run', long: true, group: 'serve' },
    { id: 'dart:pub-get', label: 'pub get', cmd: 'dart pub get', group: 'setup' },
    { id: 'dart:test', label: 'test', cmd: 'dart test', group: 'task' }
  ]
  return { type: flutter ? 'flutter' : 'dart', commands, bin, tool: { name: fvm ? 'fvm' : bin, via: fvm ? '.fvmrc' : 'pubspec.yaml' } }
}

async function pythonInfo(dir) {
  const deps = `${await readText(path.join(dir, 'pyproject.toml'))}\n${await readText(path.join(dir, 'requirements.txt'))}`.toLowerCase()
  const binDir = IS_WIN ? 'Scripts' : 'bin'
  const venv = ['.venv', 'venv', 'env'].find(v => exists(dir, path.join(v, 'pyvenv.cfg')))
  const manager = exists(dir, 'uv.lock') ? 'uv' : exists(dir, 'poetry.lock') ? 'poetry' : exists(dir, 'pdm.lock') ? 'pdm' : exists(dir, 'Pipfile') ? 'pipenv' : exists(dir, 'pixi.toml') ? 'pixi' : venv ? 'venv' : 'pip'
  const prefix = ['uv', 'poetry', 'pdm', 'pipenv', 'pixi'].includes(manager) ? `${manager} run ` : venv ? `${venv}/${binDir}/` : ''
  const py = prefix.endsWith('/') ? `${prefix}python` : `${prefix}${IS_WIN ? 'python' : 'python3'}`
  const tool = name => `${prefix}${name}`
  const entry = ['main.py', 'app.py', 'app/main.py', 'src/main.py', 'server.py'].find(f => exists(dir, f))
  const module = entry?.replace(/\.py$/, '').replace(/\//g, '.')
  const commands = []
  let type = 'python'
  if (exists(dir, 'manage.py')) {
    type = 'django'
    commands.push({ id: 'py:django', label: 'runserver', cmd: `${py} manage.py runserver`, long: true, group: 'serve' })
  } else if (/fastapi/.test(deps) && module) {
    type = 'fastapi'
    commands.push({ id: 'py:uvicorn', label: 'uvicorn', cmd: `${tool('uvicorn')} ${module}:app --reload`, long: true, group: 'serve' })
  } else if (/streamlit/.test(deps) && entry) {
    type = 'streamlit'
    commands.push({ id: 'py:streamlit', label: 'streamlit', cmd: `${tool('streamlit')} run ${entry}`, long: true, group: 'serve' })
  } else if (/flask/.test(deps)) {
    type = 'flask'
    commands.push({ id: 'py:flask', label: 'flask run', cmd: `${tool('flask')} run --debug`, long: true, group: 'serve' })
  } else if (entry) {
    commands.push({ id: 'py:main', label: entry, cmd: `${py} ${entry}`, long: true, group: 'serve' })
  }
  for (const c of commands) c.web = PY_WEB[c.id] || null
  if (/pytest/.test(deps) || exists(dir, 'tests')) commands.push({ id: 'py:test', label: 'pytest', cmd: `${tool('pytest')}`, group: 'task' })
  const setup = { uv: 'uv sync', poetry: 'poetry install', pdm: 'pdm install', pipenv: 'pipenv install', pixi: 'pixi install' }[manager]
  if (setup) commands.push({ id: 'py:setup', label: setup, cmd: setup, group: 'setup' })
  else if (exists(dir, 'requirements.txt')) commands.push({ id: 'py:install', label: 'pip install', cmd: venv ? `${venv}/${binDir}/pip install -r requirements.txt` : `${IS_WIN ? 'python' : 'python3'} -m venv .venv && .venv/${binDir}/pip install -r requirements.txt`, group: 'setup', needed: !venv })
  return { type, commands, tool: { name: manager, via: manager === 'venv' ? venv : manager === 'pip' ? 'requirements' : `${manager} lock` } }
}

async function makeTargets(dir) {
  const text = await readText(path.join(dir, 'Makefile'))
  return [...text.matchAll(/^([a-zA-Z][\w-]*):(?!=)/gm)].map(m => m[1]).filter((t, i, a) => a.indexOf(t) === i).slice(0, 8)
}

async function detectFresh(dir) {
  const types = []
  const commands = []
  const tools = []
  const pkg = await readJson(path.join(dir, 'package.json'), null)
  if (pkg) {
    const n = nodeInfo(dir, pkg)
    types.push(n.type)
    commands.push(...n.commands, ...await workspaceCommands(dir, pkg, n.tool.name))
    tools.push(n.tool)
  }
  const pubspec = await readText(path.join(dir, 'pubspec.yaml'))
  if (pubspec) {
    const f = await flutterInfo(dir, pubspec)
    types.unshift(f.type)
    commands.unshift(...f.commands)
    tools.unshift(f.tool)
  }
  if (['pyproject.toml', 'requirements.txt', 'manage.py', 'main.py', 'app.py'].some(f => exists(dir, f))) {
    const p = await pythonInfo(dir)
    if (p.commands.length) {
      types.push(p.type)
      commands.push(...p.commands)
      tools.push(p.tool)
    }
  }
  if (exists(dir, 'go.mod')) {
    types.push('go')
    commands.push({ id: 'go:run', label: 'go run', cmd: 'go run .', long: true, group: 'serve' }, { id: 'go:test', label: 'go test', cmd: 'go test ./...', group: 'task' })
  }
  if (exists(dir, 'Cargo.toml')) {
    types.push('rust')
    commands.push({ id: 'cargo:run', label: 'cargo run', cmd: 'cargo run', long: true, group: 'serve' }, { id: 'cargo:test', label: 'cargo test', cmd: 'cargo test', group: 'task' })
  }
  if (exists(dir, 'Package.swift')) {
    types.push('swift')
    commands.push({ id: 'swift:run', label: 'swift run', cmd: 'swift run', group: 'task' }, { id: 'swift:build', label: 'swift build', cmd: 'swift build', group: 'task' }, { id: 'swift:test', label: 'swift test', cmd: 'swift test', group: 'task' }, { id: 'swift:xcode', label: 'open in Xcode', cmd: 'open Package.swift', group: 'setup' })
    tools.push({ name: 'swiftpm', via: 'Package.swift' })
  }
  const xcproj = fs.readdirSync(dir).find(f => /\.xcworkspace$|\.xcodeproj$/.test(f))
  if (xcproj && !types.includes('flutter')) {
    types.push('xcode')
    const flag = xcproj.endsWith('.xcworkspace') ? '-workspace' : '-project'
    commands.push({ id: 'xcode:list', label: 'schemes', cmd: `xcodebuild -list ${flag} "${xcproj}"`, group: 'task' }, { id: 'xcode:build', label: 'build', cmd: `xcodebuild ${flag} "${xcproj}" -scheme "${xcproj.replace(/\.(xcworkspace|xcodeproj)$/, '')}" -destination 'generic/platform=iOS Simulator' build`, group: 'task' }, { id: 'xcode:open', label: 'open in Xcode', cmd: `open "${xcproj}"`, group: 'setup' })
  }
  const gradleRoot = ['settings.gradle', 'settings.gradle.kts'].some(f => exists(dir, f)) && exists(dir, 'app/src/main/AndroidManifest.xml')
  if (gradleRoot && !types.includes('flutter')) {
    const gw = IS_WIN ? 'gradlew.bat' : './gradlew'
    types.push('android')
    commands.push({ id: 'android:assemble', label: 'build apk', cmd: `${gw} assembleDebug`, group: 'task' }, { id: 'android:install', label: 'install on device', cmd: `${gw} installDebug`, group: 'task' }, { id: 'android:test', label: 'test', cmd: `${gw} test`, group: 'task' }, { id: 'android:clean', label: 'clean', cmd: `${gw} clean`, group: 'setup' })
    tools.push({ name: 'gradle', via: 'gradlew' })
  }
  const compose = ['compose.yml', 'compose.yaml', 'docker-compose.yml', 'docker-compose.yaml'].find(f => exists(dir, f))
  if (compose) {
    types.push('docker')
    commands.push({ id: 'docker:up', label: 'compose up', cmd: 'docker compose up', long: true, group: 'serve' }, { id: 'docker:down', label: 'compose down', cmd: 'docker compose down', group: 'task' })
  }
  if (exists(dir, 'Makefile')) {
    if (!types.length) types.push('make')
    for (const t of await makeTargets(dir)) commands.push({ id: `make:${t}`, label: `make ${t}`, cmd: `make ${t}`, long: /^(dev|run|serve|start|watch)$/.test(t), group: /^(dev|run|serve|start|watch)$/.test(t) ? 'serve' : 'task' })
  }
  if (exists(dir, 'study.json')) types.unshift('research')
  if (!types.length) types.push(exists(dir, '.git') ? 'repo' : 'folder')
  return { types, commands, tools }
}

async function detect(dir) {
  const markers = ['package.json', 'pubspec.yaml', 'pyproject.toml', 'requirements.txt', 'go.mod', 'Cargo.toml', 'Makefile', 'node_modules', '.dart_tool', '.venv', 'venv', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'package-lock.json', 'uv.lock', 'poetry.lock', 'pdm.lock', 'Pipfile', '.fvmrc', 'Package.swift', 'settings.gradle.kts', 'settings.gradle', 'study.json']
  const stamp = markers.map(m => fs.statSync(path.join(dir, m), { throwIfNoEntry: false })?.mtimeMs || 0).join(',')
  const hit = detectCache.get(dir)
  if (hit?.stamp === stamp) return hit.value
  const value = await detectFresh(dir)
  detectCache.set(dir, { stamp, value })
  return value
}

function gitStatus(dir) {
  if (!exists(dir, '.git')) return null
  const hit = gitCache.get(dir)
  if (hit && Date.now() - hit.at < GIT_TTL) return hit.value
  if (!gitBusy.has(dir)) gitBusy.set(dir, gitSlot(() => readGit(dir, hit)).finally(() => gitBusy.delete(dir)))
  return hit ? hit.value : gitBusy.get(dir)
}

async function readGit(dir, hit) {
  const opts = { cwd: dir, timeout: 15000, maxBuffer: 4 * 1024 * 1024 }
  const [status, log] = await Promise.all([
    run('git', ['--no-optional-locks', 'status', '--porcelain=v2', '--branch'], opts).catch(() => null),
    run('git', ['--no-optional-locks', 'log', '-1', '--format=%s%x1f%ct'], opts).catch(() => null)
  ])
  if (!status) return hit?.value || null
  const lines = status.stdout.split('\n')
  const head = lines.find(l => l.startsWith('# branch.head '))?.slice(14) || null
  const ab = lines.find(l => l.startsWith('# branch.ab '))?.match(/\+(\d+) -(\d+)/)
  const changed = lines.filter(l => /^[12u?] /.test(l)).length
  const [subject, time] = (log?.stdout.trim() || '').split('\x1f')
  const value = { branch: head, ahead: Number(ab?.[1] || 0), behind: Number(ab?.[2] || 0), changed, last: subject ? { subject, time: Number(time) * 1000 } : null }
  gitCache.set(dir, { at: Date.now(), value })
  return value
}

export async function knownProjects() {
  const [tracked, w] = await Promise.all([trackerProjects(), loadWorkspace()])
  const hidden = new Set(w.hidden)
  const map = new Map()
  for (const p of tracked) if (p.exists !== false) map.set(p.path, p)
  for (const pin of w.pinned) if (!map.has(pin)) map.set(pin, { path: pin, name: path.basename(pin), pinned: true, agents: {}, sessions: 0, cost: 0, tokens: 0, open: 0, last: 0 })
  const list = [...map.values()].filter(p => !hidden.has(p.path) && fs.existsSync(expand(p.path)))
  setProjectRoots(list.map(p => p.path))
  return { list, w }
}

export async function workspace() {
  const { list, w } = await knownProjects()
  const projects = await Promise.all(list.map(async p => {
    const dir = expand(p.path)
    const [info, git] = await Promise.all([detect(dir), gitStatus(dir)])
    const custom = (w.custom[p.path] || []).map((c, i) => ({ id: `custom:${i}`, label: c.label, cmd: c.cmd, long: Boolean(c.long), group: c.long ? 'serve' : 'task', custom: true }))
    return {
      path: p.path,
      name: p.name,
      pinned: w.pinned.includes(p.path),
      types: info.types,
      tools: info.tools || [],
      commands: [...info.commands, ...custom],
      git,
      tasks: p.tasks ? { done: p.tasks.done, total: p.tasks.total } : null,
      sessions: p.sessions,
      cost: p.cost,
      open: p.open,
      last: Math.max(p.last || 0, git?.last?.time || 0)
    }
  }))
  return { projects: projects.sort((a, b) => b.last - a.last), hidden: w.hidden }
}

export async function findCommand(projectPath, commandId) {
  const { projects } = await workspace()
  const p = projects.find(x => x.path === projectPath)
  if (!p) throw httpError(404, 'Unknown project')
  const c = p.commands.find(x => x.id === commandId)
  if (!c) throw httpError(404, 'Unknown command')
  return { project: p, command: c }
}

export async function pinProject(dir) {
  const full = path.resolve(expand(String(dir || '')))
  if (full === HOME || !full.startsWith(HOME + path.sep)) throw httpError(400, 'Pick a folder inside your home folder')
  if (!(await fsp.stat(full).catch(() => null))?.isDirectory()) throw httpError(404, 'Folder not found')
  const w = await loadWorkspace()
  const key = tilde(full)
  w.pinned = [...new Set([...w.pinned, key])]
  w.hidden = w.hidden.filter(h => h !== key)
  await saveWorkspace(w)
  return { path: key }
}

export async function hideProject(dir, hidden) {
  const w = await loadWorkspace()
  const key = tilde(path.resolve(expand(String(dir || ''))))
  w.hidden = hidden ? [...new Set([...w.hidden, key])] : w.hidden.filter(h => h !== key)
  if (hidden) w.pinned = w.pinned.filter(p => p !== key)
  await saveWorkspace(w)
  return { ok: true }
}

export async function forgetProjects(keys) {
  const drop = new Set(keys)
  const w = await loadWorkspace()
  w.pinned = w.pinned.filter(p => !drop.has(p))
  w.hidden = w.hidden.filter(p => !drop.has(p))
  w.custom = Object.fromEntries(Object.entries(w.custom).filter(([k]) => !drop.has(k)))
  await saveWorkspace(w)
}

export async function saveCustomCommand(project, body) {
  const { list } = await knownProjects()
  if (!list.some(p => p.path === project)) throw httpError(404, 'Unknown project')
  const label = String(body?.label || '').trim().slice(0, 40)
  const cmd = String(body?.cmd || '').trim().slice(0, 1000)
  if (!label || !cmd) throw httpError(400, 'Name and command are required')
  const w = await loadWorkspace()
  w.custom[project] = [...(w.custom[project] || []).filter(c => c.label !== label), { label, cmd, long: Boolean(body.long) }]
  await saveWorkspace(w)
  return { ok: true }
}

export async function deleteCustomCommand(project, label) {
  const w = await loadWorkspace()
  w.custom[project] = (w.custom[project] || []).filter(c => c.label !== label)
  await saveWorkspace(w)
  return { ok: true }
}

const APPS = ['finder', 'vscode', 'terminal']

export async function openProject(project, app) {
  const { list } = await knownProjects()
  if (!list.some(p => p.path === project)) throw httpError(404, 'Unknown project')
  if (!APPS.includes(app)) throw httpError(400, 'Unknown app')
  const [bin, args] = openCommand(expand(project), app)
  await run(bin, args, { timeout: 8000 }).catch(e => {
    throw httpError(500, e.code === 'ENOENT' ? `${bin} not found` : e.message)
  })
  return { ok: true }
}

let flutterDevices = { at: 0, list: [] }

export async function devices() {
  if (Date.now() - flutterDevices.at < 60000) return flutterDevices.list
  const [sh, args] = shellArgs('flutter devices --machine')
  const { stdout } = await run(sh, args, { timeout: 30000, maxBuffer: 2 * 1024 * 1024 }).catch(() => ({ stdout: '[]' }))
  const json = stdout.slice(stdout.indexOf('['))
  let list = []
  try {
    list = JSON.parse(json).map(d => ({ id: d.id, name: d.name, platform: d.targetPlatform, emulator: d.emulator }))
  } catch {}
  flutterDevices = { at: Date.now(), list }
  return list
}

let systemCache = { at: 0, value: null }
let staticInfo = null

async function osName() {
  if (IS_MAC) return `macOS ${await run('sw_vers', ['-productVersion']).then(r => r.stdout.trim()).catch(() => os.release())}`
  if (IS_LINUX) return (await fsp.readFile('/etc/os-release', 'utf8').catch(() => '')).match(/PRETTY_NAME="?([^"\n]+)/)?.[1] || `Linux ${os.release()}`
  return os.version?.() || `Windows ${os.release()}`
}

async function memoryUsed() {
  if (IS_MAC) {
    const vm = await run('vm_stat').then(r => r.stdout).catch(() => '')
    const pageSize = Number(vm.match(/page size of (\d+)/)?.[1] || 16384)
    const pages = key => Number(vm.match(new RegExp(`${key}:\\s+(\\d+)`))?.[1] || 0)
    if (vm) return Math.min(1, ((pages('Pages active') + pages('Pages wired down') + pages('Pages occupied by compressor')) * pageSize) / os.totalmem())
  }
  if (IS_LINUX) {
    const avail = (await fsp.readFile('/proc/meminfo', 'utf8').catch(() => '')).match(/MemAvailable:\s+(\d+)/)
    if (avail) return 1 - (Number(avail[1]) * 1024) / os.totalmem()
  }
  return 1 - os.freemem() / os.totalmem()
}

async function battery() {
  if (IS_MAC) {
    const b = await run('pmset', ['-g', 'batt']).then(r => r.stdout).catch(() => '')
    const pct = b.match(/(\d+)%/)
    return pct ? { pct: Number(pct[1]) / 100, charging: /charging|AC Power/i.test(b) && !/discharging/i.test(b) } : null
  }
  if (IS_LINUX) {
    const dirs = await fsp.readdir('/sys/class/power_supply').catch(() => [])
    const bat = dirs.find(d => /^BAT/.test(d))
    if (!bat) return null
    const cap = Number(await fsp.readFile(`/sys/class/power_supply/${bat}/capacity`, 'utf8').catch(() => 'NaN'))
    const status = await fsp.readFile(`/sys/class/power_supply/${bat}/status`, 'utf8').catch(() => '')
    return Number.isFinite(cap) ? { pct: cap / 100, charging: /charging|full/i.test(status) && !/discharging/i.test(status) } : null
  }
  return null
}

export async function system() {
  if (systemCache.value && Date.now() - systemCache.at < 5000) return systemCache.value
  staticInfo ??= await Promise.all([
    IS_MAC ? run('sysctl', ['-n', 'hw.model']).then(r => r.stdout.trim()).catch(() => '') : Promise.resolve(os.arch()),
    osName(),
    IS_MAC ? run('scutil', ['--get', 'ComputerName']).then(r => r.stdout.trim()).catch(() => os.hostname()) : Promise.resolve(os.hostname())
  ]).then(([model, osLabel, name]) => ({ model, os: osLabel, platform: process.platform, name, cpu: os.cpus()[0]?.model || '', cores: os.cpus().length }))
  const [disk, mem, batt] = await Promise.all([diskInfo(HOME), memoryUsed(), battery()])
  const value = {
    ...staticInfo,
    load: IS_WIN ? null : os.loadavg()[0] / staticInfo.cores,
    memUsed: mem,
    memTotal: os.totalmem(),
    disk,
    battery: batt,
    uptime: os.uptime()
  }
  systemCache = { at: Date.now(), value }
  return value
}

const MARKERS = ['package.json', 'pubspec.yaml', 'pyproject.toml', 'requirements.txt', 'go.mod', 'Cargo.toml', 'manage.py', '.git']
const SEARCH_ROOTS = ['~/MyWork', '~/Projects', '~/projects', '~/Developer', '~/Code', '~/code', '~/dev', '~/src', '~/Documents/GitHub', '~/Desktop']

export async function suggest() {
  const [{ list }, w] = await Promise.all([knownProjects(), loadWorkspace()])
  const known = new Set(list.map(p => p.path))
  const out = []
  async function scan(dir, depth) {
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
    if (entries.some(e => MARKERS.includes(e.name))) {
      const key = tilde(dir)
      if (!known.has(key)) out.push({ path: key, types: (await detect(dir)).types, hidden: w.hidden.includes(key) })
      return
    }
    if (depth <= 0) return
    for (const e of entries) {
      if (e.isDirectory() && !e.name.startsWith('.') && !['node_modules', 'Library'].includes(e.name)) await scan(path.join(dir, e.name), depth - 1)
    }
  }
  for (const root of SEARCH_ROOTS) {
    const full = expand(root)
    if (fs.existsSync(full)) await scan(full, 3)
  }
  return out.sort((a, b) => a.path.localeCompare(b.path)).slice(0, 200)
}

const SCAN_MARKERS = new Set([...MARKERS, 'Package.swift', 'settings.gradle', 'settings.gradle.kts', 'composer.json', 'Gemfile', 'mix.exs', 'deno.json', 'CMakeLists.txt', 'platformio.ini'])
const SCAN_SKIP = new Set(['Library', 'Applications', 'Music', 'Movies', 'Pictures', 'Photos Library.photoslibrary', 'node_modules', 'Pods', 'build', 'dist', 'target', 'vendor', 'venv', 'AppData', 'Android', 'flutter', 'go', 'snap', 'OneDrive', 'Dropbox', 'Google Drive', 'iCloud Drive', 'Creative Cloud Files', 'Parallels', 'Virtual Machines.localized', 'VirtualBox VMs'])

export async function scanComputer({ maxDepth = 6, budgetMs = 20000 } = {}) {
  const started = Date.now()
  const [{ list }, w] = await Promise.all([knownProjects(), loadWorkspace()])
  const known = new Set(list.map(p => p.path))
  const found = []
  let dirs = 0
  let truncated = false
  const queue = [[HOME, 0]]
  while (queue.length) {
    if (Date.now() - started > budgetMs || found.length >= 500) {
      truncated = true
      break
    }
    const [dir, depth] = queue.shift()
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
    dirs++
    if (dir !== HOME && entries.some(e => SCAN_MARKERS.has(e.name))) {
      const key = tilde(dir)
      const stat = await fsp.stat(dir).catch(() => null)
      const gitHead = entries.some(e => e.name === '.git') ? await fsp.stat(path.join(dir, '.git', 'HEAD')).catch(() => null) : null
      found.push({ path: key, name: path.basename(dir), types: (await detect(dir)).types, known: known.has(key), hidden: w.hidden.includes(key), git: Boolean(gitHead), mtime: Math.max(stat?.mtimeMs || 0, gitHead?.mtimeMs || 0) })
      continue
    }
    if (depth >= maxDepth) continue
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || SCAN_SKIP.has(e.name) || e.name.endsWith('.app')) continue
      queue.push([path.join(dir, e.name), depth + 1])
    }
  }
  return { found: found.sort((a, b) => a.known - b.known || b.mtime - a.mtime), dirs, ms: Date.now() - started, truncated }
}

export async function importProjects(paths) {
  const list = Array.isArray(paths) ? paths.slice(0, 300) : []
  if (!list.length) throw httpError(400, 'Pick at least one project')
  const added = []
  const failed = []
  for (const p of list) {
    try {
      added.push((await pinProject(p)).path)
    } catch (e) {
      failed.push(`${p}: ${e.message}`)
    }
  }
  return { added, failed }
}
