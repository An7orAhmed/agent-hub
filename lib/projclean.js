import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { expand, httpError } from './files.js'
import { sizes, sizeOf } from './platform.js'
import { knownProjects } from './workspace.js'

const run = promisify(execFile)

const FIXED = [
  ['node_modules', 'deps', 'Node packages'], ['.next', 'build', 'Next build'], ['.turbo', 'cache', 'Turbo cache'], ['.nuxt', 'build', 'Nuxt build'], ['.output', 'build', 'Nitro output'],
  ['.svelte-kit', 'build', 'SvelteKit build'], ['.astro', 'cache', 'Astro cache'], ['.expo', 'cache', 'Expo cache'], ['.parcel-cache', 'cache', 'Parcel cache'], ['.vite', 'cache', 'Vite cache'],
  ['node_modules/.cache', 'cache', 'Tool cache'], ['.eslintcache', 'cache', 'ESLint cache'], ['coverage', 'build', 'Coverage'], ['storybook-static', 'build', 'Storybook build'],
  ['.venv', 'deps', 'Python venv'], ['venv', 'deps', 'Python venv'], ['env', 'deps', 'Python venv'], ['.pytest_cache', 'cache', 'pytest cache'], ['.mypy_cache', 'cache', 'mypy cache'],
  ['.ruff_cache', 'cache', 'Ruff cache'], ['.tox', 'cache', 'tox envs'], ['.nox', 'cache', 'nox envs'], ['htmlcov', 'build', 'Coverage'],
  ['.dart_tool', 'cache', 'Dart tool'], ['.flutter-plugins', 'cache', 'Flutter plugins'], ['.flutter-plugins-dependencies', 'cache', 'Flutter plugins'],
  ['ios/Pods', 'deps', 'iOS Pods'], ['ios/.symlinks', 'cache', 'iOS symlinks'], ['macos/Pods', 'deps', 'macOS Pods'], ['ios/build', 'build', 'iOS build'],
  ['android/.gradle', 'cache', 'Gradle cache'], ['android/build', 'build', 'Android build'], ['android/app/build', 'build', 'Android build'], ['android/.cxx', 'cache', 'Native build'],
  ['.gradle', 'cache', 'Gradle cache'], ['app/build', 'build', 'Android build'], ['app/.cxx', 'cache', 'Native build'], ['.externalNativeBuild', 'cache', 'Native build'],
  ['DerivedData', 'build', 'Xcode build'], ['.build', 'build', 'Swift build'], ['.angular', 'cache', 'Angular cache'], ['.docusaurus', 'cache', 'Docusaurus cache'], ['.cache', 'cache', 'Cache']
]
const AMBIGUOUS = [['build', 'build', 'Build output'], ['dist', 'build', 'Build output'], ['out', 'build', 'Export output'], ['target', 'build', 'Rust or Maven target'], ['bin', 'build', '.NET bin'], ['obj', 'build', '.NET obj']]
const RECURSIVE = [[/^__pycache__$/, 'cache', 'Python bytecode'], [/\.egg-info$/, 'build', 'Egg info']]
const SKIP = new Set(['node_modules', '.git', '.venv', 'venv', 'env', 'Pods', '.dart_tool', 'build', '.gradle', 'target', 'dist', '.next'])

async function projectRoot(project) {
  const { list } = await knownProjects()
  if (!list.some(p => p.path === project)) throw httpError(404, 'Unknown project')
  return fsp.realpath(expand(project))
}

async function walkRecursive(root, dir, depth, out) {
  if (depth < 0 || out.length > 400) return
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const e of entries) {
    if (!e.isDirectory()) continue
    const full = path.join(dir, e.name)
    const rule = RECURSIVE.find(([rx]) => rx.test(e.name))
    if (rule) out.push([path.relative(root, full), rule[1], rule[2]])
    else if (!SKIP.has(e.name) && !e.name.startsWith('.')) await walkRecursive(root, full, depth - 1, out)
  }
}

async function gitState(root, rels) {
  if (!fs.existsSync(path.join(root, '.git')) || !rels.length) return null
  const opts = { cwd: root, timeout: 15000, maxBuffer: 32 * 1024 * 1024 }
  const [tracked, ignored] = await Promise.all([
    run('git', ['--no-optional-locks', 'ls-files', '-z', '--', ...rels], opts).then(r => r.stdout).catch(() => ''),
    run('git', ['--no-optional-locks', 'check-ignore', '--', ...rels], opts).then(r => r.stdout).catch(e => e.stdout || '')
  ])
  const trackedSet = new Set(rels.filter(rel => tracked.split('\0').some(f => f === rel || f.startsWith(`${rel}/`))))
  const ignoredSet = new Set(ignored.split('\n').map(s => s.trim()).filter(Boolean))
  return { tracked: trackedSet, ignored: ignoredSet }
}

export async function scanProject(project) {
  const root = await projectRoot(project)
  const found = []
  for (const [rel, kind, label] of [...FIXED, ...AMBIGUOUS]) {
    const st = await fsp.lstat(path.join(root, rel)).catch(() => null)
    if (st && (st.isDirectory() || st.isFile())) found.push([rel, kind, label, AMBIGUOUS.some(a => a[0] === rel)])
  }
  const rec = []
  await walkRecursive(root, root, 5, rec)
  found.push(...rec.map(r => [...r, false]))
  const unique = [...new Map(found.map(f => [f[0], f])).values()].filter(([rel]) => !found.some(([other]) => other !== rel && rel.startsWith(`${other}/`) && other !== 'node_modules'))
  const git = await gitState(root, unique.map(f => f[0]))
  const [total, map] = await Promise.all([sizeOf(root), sizes(unique.map(f => path.join(root, f[0])))])
  const items = unique.map(([rel, kind, label, ambiguous]) => {
    const tracked = Boolean(git?.tracked.has(rel))
    const ignored = git ? git.ignored.has(rel) : null
    const safe = !tracked && (!ambiguous || ignored === true)
    return { path: rel, kind, label, size: map.get(path.join(root, rel)) || 0, tracked, ambiguous, safe, checked: safe && kind !== 'deps' }
  }).filter(i => i.size > 0).sort((a, b) => b.size - a.size)
  return { total, cleanable: items.filter(i => i.safe).reduce((a, i) => a + i.size, 0), items }
}

export async function cleanProject(project, paths) {
  const root = await projectRoot(project)
  const scan = await scanProject(project)
  const allowed = new Map(scan.items.filter(i => !i.tracked).map(i => [i.path, i]))
  const chosen = (paths || []).filter(p => allowed.has(p))
  if (!chosen.length) throw httpError(400, 'Pick something to clean')
  let freed = 0
  const errors = []
  for (const rel of chosen) {
    const full = path.resolve(root, rel)
    if (!full.startsWith(root + path.sep)) continue
    const st = await fsp.lstat(full).catch(() => null)
    if (!st) continue
    try {
      if (st.isSymbolicLink()) await fsp.unlink(full)
      else await fsp.rm(full, { recursive: true, force: true, maxRetries: 2 })
      freed += allowed.get(rel).size
    } catch (e) {
      errors.push(`${rel}: ${e.code || e.message}`)
    }
  }
  return { freed, errors, total: await sizeOf(root) }
}
