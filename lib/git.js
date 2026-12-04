import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile, spawn } from 'node:child_process'
import fsp from 'node:fs/promises'
import { expand, tilde, httpError, backup, atomicWrite } from './files.js'
import { knownProjects, clearGitCache } from './workspace.js'
import { ENV_PATH } from './manager.js'

// In the desktop app execPath is the Electron binary, which only acts as Node with this flag.
const HELPER = `!${process.versions.electron ? 'ELECTRON_RUN_AS_NODE=1 ' : ''}"${process.execPath}" "${fileURLToPath(new URL('./git-credential.js', import.meta.url))}"`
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

const REMOTE_NAME = /^[\w.-]{1,60}$/
const REMOTE_URL = /^(https?:\/\/[^\s]+|ssh:\/\/[^\s]+|git:\/\/[^\s]+|[\w.-]+@[\w.-]+:[^\s]+|file:\/\/[^\s]+|\/[^\s]+|~\/[^\s]+)$/

function validRemoteName(name) {
  const n = String(name || '').trim()
  if (!REMOTE_NAME.test(n) || n.startsWith('-') || n.startsWith('.')) throw httpError(400, 'Bad remote name')
  return n
}

function validRemoteUrl(url) {
  const u = String(url || '').trim()
  if (!REMOTE_URL.test(u) || u.length > 500) throw httpError(400, 'Use an https, ssh or git@host:path URL')
  return u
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
  if (!fs.existsSync(path.join(root, '.git'))) {
    const top = await git(root, ['rev-parse', '--show-toplevel'], { ok: [0, 128] }).catch(() => null)
    const parent = top?.code === 0 ? top.stdout.trim() : null
    return { repo: false, parent: parent ? tilde(parent) : null, files: (await fsp.readdir(root).catch(() => [])).length }
  }
  const [status, refs, log, stash, remotes, remoteUrls] = await Promise.all([
    git(root, ['--no-optional-locks', 'status', '--porcelain=v2', '--branch', '-z', '--untracked-files=all']),
    git(root, ['for-each-ref', '--format=%(refname)%09%(refname:short)%09%(HEAD)%09%(upstream:short)%09%(committerdate:unix)', 'refs/heads', 'refs/remotes']),
    git(root, ['--no-optional-locks', 'log', '-n', '30', '--format=%H%x1f%h%x1f%s%x1f%an%x1f%ct%x1f%D'], { ok: [0, 128] }),
    git(root, ['stash', 'list', '--format=%gd%x1f%s']),
    git(root, ['remote']),
    git(root, ['remote', '-v'])
  ])
  const s = parseStatus(status.stdout)
  const op = await opState(root)
  const branches = refs.stdout.trim().split('\n').filter(Boolean).map(l => {
    const [ref, name, head, upstream, time] = l.split('\t')
    return { ref, name, remote: ref.startsWith('refs/remotes/'), current: head === '*', upstream: upstream || null, time: Number(time) * 1000 }
  }).filter(b => !b.ref.endsWith('/HEAD'))
  return {
    repo: true,
    ...s,
    op,
    conflicts: s.files.filter(f => f.conflict),
    staged: s.files.filter(f => !f.untracked && f.index !== '.'),
    changes: s.files.filter(f => f.untracked || f.tree !== '.'),
    branches,
    remotes: remotes.stdout.trim().split('\n').filter(Boolean),
    remoteUrls: Object.fromEntries(remoteUrls.stdout.trim().split('\n').filter(l => l.endsWith('(fetch)')).map(l => l.split(/\s+/).slice(0, 2))),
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
      case 'init': {
        if (fs.existsSync(path.join(root, '.git'))) throw httpError(400, 'Already a git repository')
        const branch = await validBranch(root, body.branch || 'main')
        const url = body.url ? validRemoteUrl(body.url) : null
        await git(root, ['init', '-b', branch])
        if (url) await git(root, ['remote', 'add', 'origin', url])
        if (body.commit) {
          await git(root, ['add', '-A'])
          await git(root, ['commit', '-m', 'Initial commit', '--allow-empty'])
        }
        return { ok: true }
      }
      case 'remote-add': {
        const remote = validRemoteName(body.name || 'origin')
        await git(root, ['remote', 'add', remote, validRemoteUrl(body.url)])
        return { ok: true }
      }
      case 'remote-url':
        await git(root, ['remote', 'set-url', validRemoteName(body.name), validRemoteUrl(body.url)])
        return { ok: true }
      case 'remote-remove':
        await git(root, ['remote', 'remove', validRemoteName(body.name)])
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

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'
const WORKTREE = 'WORKTREE'
const FILE_CAP = 400000
const TOTAL_CAP = 6000000

async function resolveRef(root, ref) {
  const r = String(ref || '').trim()
  if (!r || r.startsWith('-') || r.length > 250) throw httpError(400, 'Bad commit')
  const out = await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${r}^{commit}`], { ok: [0, 1, 128] })
  if (out.code) throw httpError(404, `Commit not found: ${r}`)
  return out.stdout.trim()
}

const parseLog = text => text.split('\x1e').map(s => s.trim()).filter(Boolean).map(l => {
  const [hash, short, subject, author, time, refsText, parents, body] = l.split('\x1f')
  return { hash, short, subject, author, time: Number(time) * 1000, refs: refsText ? refsText.split(', ').filter(Boolean) : [], parents: parents ? parents.split(' ') : [], body: (body || '').trim() }
})

const LOG_FORMAT = '--format=%H%x1f%h%x1f%s%x1f%an%x1f%ct%x1f%D%x1f%P%x1f%b%x1e'

export async function history(project, { skip = 0, limit = 100, ref = '' } = {}) {
  const root = await repo(project)
  const n = Math.min(Math.max(Number(limit) || 100, 1), 500)
  const args = ['--no-optional-locks', 'log', LOG_FORMAT, '-n', String(n + 1), `--skip=${Math.max(Number(skip) || 0, 0)}`]
  if (ref) args.push(await resolveRef(root, ref))
  const out = await git(root, args, { ok: [0, 128] })
  const commits = out.code ? [] : parseLog(out.stdout)
  const refs = await git(root, ['for-each-ref', '--format=%(refname:short)%09%(refname)', 'refs/heads', 'refs/remotes', 'refs/tags'])
  return {
    commits: commits.slice(0, n),
    more: commits.length > n,
    refs: refs.stdout.trim().split('\n').filter(Boolean).map(l => {
      const [name, full] = l.split('\t')
      return { name, kind: full.startsWith('refs/tags/') ? 'tag' : full.startsWith('refs/remotes/') ? 'remote' : 'branch' }
    }).filter(r => !r.name.endsWith('/HEAD'))
  }
}

function parseNameStatus(raw) {
  const parts = raw.split('\0')
  const out = []
  for (let i = 0; i < parts.length; i++) {
    const code = parts[i]
    if (!code) continue
    if (code[0] === 'R' || code[0] === 'C') out.push({ status: code[0], score: Number(code.slice(1)) || 0, from: parts[++i], path: parts[++i] })
    else out.push({ status: code[0], path: parts[++i] })
  }
  return out
}

function parseNumstat(raw) {
  const parts = raw.split('\0')
  const out = []
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i]) continue
    const [add, del, file] = parts[i].split('\t')
    const binary = add === '-'
    const item = { add: binary ? 0 : Number(add), del: binary ? 0 : Number(del), binary }
    if (file === '') {
      item.from = parts[++i]
      item.path = parts[++i]
    } else item.path = file
    out.push(item)
  }
  return out
}

function splitPatch(text) {
  const out = []
  let start = -1
  const re = /^diff --git /gm
  for (let m; (m = re.exec(text));) {
    if (start >= 0) out.push(text.slice(start, m.index))
    start = m.index
  }
  if (start >= 0) out.push(text.slice(start))
  return out
}

function attachPatches(files, patches) {
  let total = 0
  files.forEach((f, i) => {
    const p = patches[i] || ''
    if (p.length > FILE_CAP || total + p.length > TOTAL_CAP) {
      f.cut = true
      f.size = p.length
      return
    }
    total += p.length
    f.patch = p
  })
  return files
}

async function untrackedFiles(root) {
  const { stdout } = await git(root, ['--no-optional-locks', 'ls-files', '--others', '--exclude-standard', '-z'])
  const list = stdout.split('\0').filter(Boolean).slice(0, 300)
  const files = []
  for (const p of list) {
    const r = await git(root, ['diff', '--no-color', '--no-index', '--numstat', '--', '/dev/null', p], { ok: [0, 1] })
    const [add = '0', del = '0'] = r.stdout.split('\t')
    const patch = (await git(root, ['diff', '--no-color', '--no-index', '--', '/dev/null', p], { ok: [0, 1] })).stdout
    files.push({ status: 'A', path: p, untracked: true, add: add === '-' ? 0 : Number(add), del: del === '-' ? 0 : Number(del), binary: add === '-', patch })
  }
  return files
}

export async function compare(project, { to = WORKTREE, from = '' } = {}) {
  const root = await repo(project)
  const head = await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { ok: [0, 1, 128] })
  const headHash = head.code ? null : head.stdout.trim()
  const worktree = to === WORKTREE
  const toHash = worktree ? null : await resolveRef(root, to)
  let commit = null
  if (toHash) {
    const meta = await git(root, ['--no-optional-locks', 'log', '-n', '1', LOG_FORMAT, toHash])
    commit = parseLog(meta.stdout)[0]
  }
  let fromHash
  if (from) fromHash = await resolveRef(root, from)
  else if (worktree) fromHash = headHash || EMPTY_TREE
  else fromHash = commit.parents[0] || EMPTY_TREE
  const range = worktree ? [fromHash] : [fromHash, toHash]
  const base = ['--no-optional-locks', 'diff', '--no-color', '-M', '--no-ext-diff']
  const [names, nums, patch] = await Promise.all([
    git(root, [...base, '--name-status', '-z', ...range, '--']),
    git(root, [...base, '--numstat', '-z', ...range, '--']),
    git(root, [...base, '--patch', ...range, '--'])
  ])
  const stats = parseNumstat(nums.stdout)
  let files = parseNameStatus(names.stdout).map((f, i) => ({ ...f, ...stats[i], status: f.status, path: f.path, from: f.from }))
  files = attachPatches(files, splitPatch(patch.stdout))
  if (worktree && !from) files = files.concat(await untrackedFiles(root))
  let fromCommit = null
  if (fromHash !== EMPTY_TREE) fromCommit = parseLog((await git(root, ['--no-optional-locks', 'log', '-n', '1', LOG_FORMAT, fromHash])).stdout)[0]
  return {
    to: worktree ? WORKTREE : toHash,
    from: fromHash === EMPTY_TREE ? null : fromHash,
    custom: Boolean(from),
    commit,
    fromCommit,
    head: headHash,
    files,
    add: files.reduce((s, f) => s + (f.add || 0), 0),
    del: files.reduce((s, f) => s + (f.del || 0), 0)
  }
}

export async function compareFile(project, { to = WORKTREE, from = '', path: file, oldPath } = {}) {
  const root = await repo(project)
  const [p] = cleanPaths(file)
  const paths = oldPath ? [...cleanPaths(oldPath), p] : [p]
  let fromHash = from ? await resolveRef(root, from) : null
  const toHash = to === WORKTREE ? null : await resolveRef(root, to)
  if (!fromHash) {
    if (toHash) fromHash = (await git(root, ['rev-parse', '--verify', '--quiet', `${toHash}^1`], { ok: [0, 1, 128] })).stdout.trim() || EMPTY_TREE
    else fromHash = (await git(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { ok: [0, 1, 128] })).stdout.trim() || EMPTY_TREE
  }
  const out = await git(root, ['--no-optional-locks', 'diff', '--no-color', '-M', fromHash, ...(toHash ? [toHash] : []), '--', ...paths])
  let text = out.stdout
  if (!text && !toHash) text = (await git(root, ['diff', '--no-color', '--no-index', '--', '/dev/null', p], { ok: [0, 1] })).stdout
  return { path: p, patch: text.length > 3000000 ? `${text.slice(0, 3000000)}\n… diff cut at 3 MB` : text }
}

const OPS = [['rebase', 'rebase-merge'], ['rebase', 'rebase-apply'], ['merge', 'MERGE_HEAD'], ['cherry-pick', 'CHERRY_PICK_HEAD'], ['revert', 'REVERT_HEAD']]
const OTHER_HEAD = { merge: 'MERGE_HEAD', 'cherry-pick': 'CHERRY_PICK_HEAD', revert: 'REVERT_HEAD', rebase: 'REBASE_HEAD' }

async function gitDir(root) {
  return (await git(root, ['rev-parse', '--absolute-git-dir'])).stdout.trim()
}

export async function opState(root) {
  const dir = await gitDir(root)
  const hit = OPS.find(([, f]) => fs.existsSync(path.join(dir, f)))
  if (!hit) return null
  const name = async ref => {
    const r = await git(root, ['name-rev', '--name-only', '--always', '--exclude=refs/tags/*', ref], { ok: [0, 128] })
    return r.code ? null : r.stdout.trim().replace(/^remotes\//, '')
  }
  const op = hit[0]
  const branch = (await git(root, ['branch', '--show-current'])).stdout.trim()
  const other = fs.existsSync(path.join(dir, OTHER_HEAD[op])) ? await name(OTHER_HEAD[op]) : null
  let onto = null
  if (op === 'rebase') {
    const head = ['rebase-merge', 'rebase-apply'].map(d => path.join(dir, d, 'head-name')).find(f => fs.existsSync(f))
    onto = head ? fs.readFileSync(head, 'utf8').trim().replace(/^refs\/heads\//, '') : null
  }
  const ours = op === 'rebase' ? await name('HEAD') : branch || await name('HEAD')
  const theirs = op === 'rebase' ? onto || other : other
  return { op, ours: ours || 'HEAD', theirs: theirs || 'incoming' }
}

function insideRoot(root, rel) {
  const [p] = cleanPaths(rel)
  const full = path.resolve(root, p)
  const real = fs.realpathSync(full)
  if (!real.startsWith(fs.realpathSync(root) + path.sep)) throw httpError(400, 'Bad path')
  return { p, full: real }
}

export async function conflict(project, file) {
  const root = await repo(project)
  const { p, full } = insideRoot(root, file)
  const stat = await fs.promises.stat(full)
  if (stat.size > 3000000) throw httpError(400, 'File too large to resolve here')
  const text = await fs.promises.readFile(full, 'utf8')
  if (text.includes('\0')) throw httpError(400, 'Binary file, pick ours or theirs')
  return { path: p, text, state: await opState(root) }
}

export async function resolveFile(project, file, content) {
  const root = await repo(project)
  if (typeof content !== 'string') throw httpError(400, 'Missing content')
  return serial(root, async () => {
    const { p, full } = insideRoot(root, file)
    await backup(full)
    await atomicWrite(full, content)
    await git(root, ['add', '--', p])
    return { ok: true }
  })
}

export async function mergeAction(project, name, body = {}) {
  const root = await repo(project)
  return serial(root, async () => {
    const state = await opState(root)
    switch (name) {
      case 'merge': {
        if (state) throw httpError(400, `Finish the ${state.op} first`)
        const target = String(body.branch || '')
        await resolveRef(root, target)
        const r = await git(root, ['merge', '--no-edit', ...(body.noff ? ['--no-ff'] : []), '--end-of-options', target], { ok: [0, 1] })
        const after = await opState(root)
        if (r.code && !after) throw httpError(400, `${r.stderr || r.stdout}`.trim().split('\n').pop() || 'Merge failed')
        return { ok: true, conflicts: Boolean(after), output: r.stdout.trim().split('\n').pop() }
      }
      case 'abort':
        if (!state) throw httpError(400, 'Nothing to abort')
        await git(root, [state.op, '--abort'])
        return { ok: true }
      case 'continue': {
        if (!state) throw httpError(400, 'Nothing to continue')
        const left = (await git(root, ['diff', '--name-only', '--diff-filter=U'])).stdout.trim()
        if (left) throw httpError(400, 'Resolve every conflict first')
        if (state.op === 'merge') await git(root, ['commit', '--no-edit'])
        else await git(root, [state.op, '--continue'])
        return { ok: true, state: await opState(root) }
      }
      case 'take': {
        const side = body.side === 'theirs' ? '--theirs' : '--ours'
        const paths = cleanPaths(body.paths)
        await git(root, ['checkout', side, '--', ...paths])
        await git(root, ['add', '--', ...paths])
        return { ok: true }
      }
      default:
        throw httpError(404, 'Unknown merge action')
    }
  })
}

export async function mergeBase(project, a, b) {
  const root = await repo(project)
  const [x, y] = await Promise.all([resolveRef(root, a), resolveRef(root, b)])
  const r = await git(root, ['merge-base', x, y], { ok: [0, 1] })
  return { hash: r.stdout.trim() || null }
}
