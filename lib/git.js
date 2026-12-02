import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile, spawn } from 'node:child_process'
import { expand, httpError } from './files.js'
import { knownProjects, clearGitCache } from './workspace.js'
import { ENV_PATH } from './manager.js'

const HELPER = `!"${process.execPath}" "${fileURLToPath(new URL('./git-credential.js', import.meta.url))}"`
const CREDENTIALS = { GIT_CONFIG_COUNT: '3', GIT_CONFIG_KEY_0: 'credential.helper', GIT_CONFIG_VALUE_0: '', GIT_CONFIG_KEY_1: 'credential.helper', GIT_CONFIG_VALUE_1: HELPER, GIT_CONFIG_KEY_2: 'credential.useHttpPath', GIT_CONFIG_VALUE_2: 'true' }
const ENV = { ...process.env, PATH: ENV_PATH, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_MERGE_AUTOEDIT: 'no', LC_ALL: 'C', ...CREDENTIALS }
const locks = new Map()

function git(cwd, args, { input, timeout = 120000, ok = [0] } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', args, { cwd, env: ENV, timeout, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0
      if (ok.includes(code)) return resolve({ stdout, stderr, code })
      const lines = `${stderr || stdout || err.message}`.trim().split('\n').map(l => l.trim()).filter(Boolean)
      const key = lines.filter(l => /^(error|fatal|!|\[rejected\]|CONFLICT)/i.test(l) || / ! \[/.test(l))
      const msg = (key.length ? key : lines.filter(l => !/^hint:/.test(l))).slice(-3).join('\n')
      reject(httpError(400, msg || `git ${args[0]} failed`))
    })
    if (input != null) child.stdin.end(input)
  })
}

function serial(root, fn) {
  const prev = locks.get(root) || Promise.resolve()
  const next = prev.catch(() => {}).then(fn)
  const tail = next.catch(() => {})
  locks.set(root, tail)
  tail.then(() => locks.get(root) === tail && locks.delete(root))
  return next.finally(() => clearGitCache(root))
}

async function repo(project, { allowMissing = false } = {}) {
  const { list } = await knownProjects()
  if (!list.some(p => p.path === project)) throw httpError(404, 'Unknown project')
  const root = expand(project)
  if (!allowMissing && !fs.existsSync(path.join(root, '.git'))) throw httpError(400, 'Not a git repository')
  return root
}

const cleanPaths = paths => {
  const list = (Array.isArray(paths) ? paths : [paths]).map(String).filter(Boolean)
  if (!list.length) throw httpError(400, 'Pick a file')
  if (list.some(p => path.isAbsolute(p) || p.split(/[\\/]/).includes('..'))) throw httpError(400, 'Bad path')
  return list
}

async function validBranch(root, name) {
  const n = String(name || '').trim()
  if (!n || n.startsWith('-')) throw httpError(400, 'Bad branch name')
  await git(root, ['check-ref-format', '--branch', n]).catch(() => {
    throw httpError(400, 'Bad branch name')
  })
  return n
}

function parseStatus(raw) {
  const out = { branch: null, upstream: null, ahead: 0, behind: 0, oid: null, files: [] }
  const parts = raw.split('\0')
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i]
    if (!line) continue
    if (line.startsWith('# branch.head ')) out.branch = line.slice(14)
    else if (line.startsWith('# branch.upstream ')) out.upstream = line.slice(18)
    else if (line.startsWith('# branch.oid ')) out.oid = line.slice(13)
    else if (line.startsWith('# branch.ab ')) {
      const m = line.match(/\+(\d+) -(\d+)/)
      out.ahead = Number(m?.[1] || 0)
      out.behind = Number(m?.[2] || 0)
    } else if (line[0] === '1' || line[0] === '2') {
      const f = line.split(' ')
      const xy = f[1]
      const file = line[0] === '1' ? f.slice(8).join(' ') : f.slice(9).join(' ')
      const from = line[0] === '2' ? parts[++i] : null
      out.files.push({ path: file, from, index: xy[0], tree: xy[1] })
    } else if (line[0] === 'u') {
      const f = line.split(' ')
      out.files.push({ path: f.slice(10).join(' '), index: 'U', tree: 'U', conflict: true })
    } else if (line[0] === '?') out.files.push({ path: line.slice(2), index: '?', tree: '?', untracked: true })
  }
  if (out.branch === '(detached)') out.branch = null
  return out
}

export async function overview(project) {
  const root = await repo(project, { allowMissing: true })
  if (!fs.existsSync(path.join(root, '.git'))) return { repo: false }
  const [status, refs, log, stash, remotes] = await Promise.all([
    git(root, ['--no-optional-locks', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']),
    git(root, ['for-each-ref', '--format=%(refname)%09%(refname:short)%09%(HEAD)%09%(upstream:short)%09%(committerdate:unix)', 'refs/heads', 'refs/remotes']),
    git(root, ['--no-optional-locks', 'log', '-n', '30', '--format=%H%x1f%h%x1f%s%x1f%an%x1f%ct%x1f%D'], { ok: [0, 128] }),
    git(root, ['stash', 'list', '--format=%gd%x1f%s']),
    git(root, ['remote'])
  ])
  const s = parseStatus(status.stdout)
  const branches = refs.stdout.trim().split('\n').filter(Boolean).map(l => {
    const [ref, name, head, upstream, time] = l.split('\t')
    return { ref, name, remote: ref.startsWith('refs/remotes/'), current: head === '*', upstream: upstream || null, time: Number(time) * 1000 }
  }).filter(b => !b.ref.endsWith('/HEAD'))
  return {
    repo: true,
    ...s,
    staged: s.files.filter(f => !f.untracked && f.index !== '.'),
    changes: s.files.filter(f => f.untracked || f.tree !== '.'),
    branches,
    remotes: remotes.stdout.trim().split('\n').filter(Boolean),
    log: log.stdout.trim().split('\n').filter(Boolean).map(l => {
      const [hash, short, subject, author, time, refsText] = l.split('\x1f')
      return { hash, short, subject, author, time: Number(time) * 1000, refs: refsText ? refsText.split(', ').filter(Boolean) : [] }
    }),
    stashes: stash.stdout.trim().split('\n').filter(Boolean).map(l => {
      const [ref, subject] = l.split('\x1f')
      return { ref, subject }
    })
  }
}

export async function diff(project, file, staged) {
  const root = await repo(project)
  const [p] = cleanPaths(file)
  let out = await git(root, ['--no-optional-locks', 'diff', '--no-color', ...(staged ? ['--cached'] : []), '--', p])
  if (!out.stdout && !staged) {
    const tracked = await git(root, ['ls-files', '--error-unmatch', '--', p], { ok: [0, 1] })
    if (tracked.code) out = await git(root, ['diff', '--no-color', '--no-index', '--', '/dev/null', p], { ok: [0, 1] })
  }
  const text = out.stdout
  return { path: p, diff: text.length > 300000 ? `${text.slice(0, 300000)}\n… diff cut at 300 KB` : text }
}

export async function action(project, name, body = {}) {
  const root = await repo(project, { allowMissing: name === 'init' })
  return serial(root, async () => {
    switch (name) {
      case 'init':
        if (fs.existsSync(path.join(root, '.git'))) throw httpError(400, 'Already a git repository')
        await git(root, ['init', '-b', 'main'])
        return { ok: true }
      case 'stage':
        await git(root, ['add', '--', ...cleanPaths(body.paths)])
        return { ok: true }
      case 'stage-all':
        await git(root, ['add', '-A'])
        return { ok: true }
      case 'unstage':
        await git(root, ['restore', '--staged', '--', ...cleanPaths(body.paths)])
        return { ok: true }
      case 'unstage-all':
        await git(root, ['restore', '--staged', '--', '.'])
        return { ok: true }
      case 'discard': {
        const paths = cleanPaths(body.paths)
        const tracked = []
        const untracked = []
        for (const p of paths) {
          const r = await git(root, ['ls-files', '--error-unmatch', '--', p], { ok: [0, 1] })
          ;(r.code ? untracked : tracked).push(p)
        }
        if (tracked.length) await git(root, ['restore', '--staged', '--worktree', '--source=HEAD', '--', ...tracked])
        if (untracked.length) await git(root, ['clean', '-f', '-q', '--', ...untracked])
        return { ok: true }
      }
      case 'commit': {
        const message = String(body.message || '').trim()
        if (!message) throw httpError(400, 'Write a commit message')
        if (body.all) await git(root, ['add', '-A'])
        const r = await git(root, ['commit', '-F', '-'], { input: `${message}\n` })
        return { ok: true, output: r.stdout.trim().split('\n')[0] }
      }
      case 'checkout': {
        const target = String(body.branch || '')
        const { stdout } = await git(root, ['for-each-ref', '--format=%(refname)', `refs/heads/${target}`, `refs/remotes/${target}`])
        const ref = stdout.trim().split('\n').find(r => r === `refs/heads/${target}` || r === `refs/remotes/${target}`)
        if (!ref) throw httpError(404, 'Branch not found')
        if (ref.startsWith('refs/remotes/')) {
          const local = target.split('/').slice(1).join('/')
          const exists = await git(root, ['show-ref', '--verify', '--quiet', `refs/heads/${local}`], { ok: [0, 1] })
          await git(root, exists.code ? ['switch', '--track', target] : ['switch', local])
        } else await git(root, ['switch', target])
        return { ok: true }
      }
      case 'branch': {
        const n = await validBranch(root, body.name)
        await git(root, ['switch', '-c', n])
        return { ok: true }
      }
      case 'delete-branch': {
        const n = await validBranch(root, body.name)
        await git(root, ['branch', body.force ? '-D' : '-d', n])
        return { ok: true }
      }
      case 'fetch': {
        const r = await git(root, ['fetch', '--all', '--prune'])
        return { ok: true, output: r.stderr.trim() }
      }
      case 'pull': {
        const r = await git(root, ['pull', '--ff-only'])
        return { ok: true, output: r.stdout.trim().split('\n').pop() }
      }
      case 'pull-rebase': {
        const r = await git(root, ['pull', '--rebase', '--autostash'])
        return { ok: true, output: r.stdout.trim().split('\n').pop() }
      }
      case 'push': {
        const { stdout } = await git(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], { ok: [0, 128] })
        let args = ['push']
        if (!stdout.trim()) {
          const branch = (await git(root, ['branch', '--show-current'])).stdout.trim()
          const remote = (await git(root, ['remote'])).stdout.trim().split('\n')[0]
          if (!remote) throw httpError(400, 'No remote to push to')
          args = ['push', '-u', remote, branch]
        }
        const r = await git(root, args)
        return { ok: true, output: r.stderr.trim().split('\n').pop() }
      }
      case 'stash':
        await git(root, ['stash', 'push', '-u', '-m', String(body.message || 'Agent Hub stash').slice(0, 200)])
        return { ok: true }
      case 'unstash':
        await git(root, ['stash', 'pop'])
        return { ok: true }
      default:
        throw httpError(404, 'Unknown git action')
    }
  })
}

export async function suggestMessage(project) {
  const root = await repo(project)
  let { stdout } = await git(root, ['--no-optional-locks', 'diff', '--cached', '--no-color', '--stat', '--patch'])
  if (!stdout.trim()) stdout = (await git(root, ['--no-optional-locks', 'diff', '--no-color', '--stat', '--patch'])).stdout
  if (!stdout.trim()) throw httpError(400, 'No changes to describe')
  const prompt = 'Write a git commit message for this diff. First line under 60 characters, imperative, no trailing period. Add a short body only if it helps. Plain text only, no quotes, no markdown, no code fences.\n\n'
  return new Promise((resolve, reject) => {
    const child = spawn('claude', ['-p', '--model', 'claude-haiku-5-5', '--output-format', 'text', '--permission-mode', 'plan'], { cwd: root, env: ENV, stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const timer = setTimeout(() => child.kill('SIGTERM'), 90000)
    child.stdout.on('data', d => {
      out += d
    })
    child.stderr.on('data', d => {
      err += d
    })
    child.on('error', e => reject(httpError(500, e.code === 'ENOENT' ? 'Claude Code is not installed' : e.message)))
    child.on('close', code => {
      clearTimeout(timer)
      if (code !== 0 || !out.trim()) return reject(httpError(500, err.trim().split('\n').pop() || 'Could not write a message'))
      resolve({ message: out.trim().replace(/^```\w*\n?|```$/g, '').trim() })
    })
    child.stdin.end(prompt + stdout.slice(0, 40000))
  })
}
