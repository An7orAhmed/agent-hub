import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

export const IS_WIN = process.platform === 'win32'

export function childEnv(extra = {}) {
  const { PORT, ...rest } = process.env
  return { ...rest, ...extra }
}
export const IS_MAC = process.platform === 'darwin'
export const IS_LINUX = process.platform === 'linux'

export function shellArgs(cmd) {
  if (IS_WIN) return ['cmd.exe', ['/d', '/s', '/c', cmd]]
  const sh = process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : fs.existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/bash'
  return [sh, [/(zsh|bash)$/.test(sh) ? '-lic' : '-c', cmd]]
}

export function killTree(pid, signal = 'SIGTERM') {
  if (!pid) return
  if (IS_WIN) {
    execFile('taskkill', ['/pid', String(pid), '/T', ...(signal === 'SIGINT' ? [] : ['/F'])], () => {})
    return
  }
  try {
    process.kill(-pid, signal)
  } catch {}
}

export function openCommand(target, app) {
  if (IS_MAC) return ['open', [...({ vscode: ['-a', 'Visual Studio Code'], terminal: ['-a', 'Terminal'] }[app] || []), target]]
  if (IS_WIN) {
    if (app === 'vscode') return ['cmd.exe', ['/d', '/c', 'code', target]]
    if (app === 'terminal') return ['cmd.exe', ['/d', '/c', 'start', '', 'cmd', '/K', `cd /d "${target}"`]]
    return ['explorer.exe', [target]]
  }
  if (app === 'vscode') return ['code', [target]]
  if (app === 'terminal') return ['x-terminal-emulator', ['--working-directory', target]]
  return ['xdg-open', [target]]
}

async function walkSize(p, deadline) {
  const st = await fsp.lstat(p).catch(() => null)
  if (!st) return 0
  if (!st.isDirectory()) return st.size
  if (Date.now() > deadline) return 0
  const entries = await fsp.readdir(p).catch(() => [])
  let total = 0
  for (const e of entries) total += await walkSize(path.join(p, e), deadline)
  return total
}

export async function sizes(paths, { timeout = 90000 } = {}) {
  const out = new Map()
  const existing = []
  for (const p of paths) if (await fsp.lstat(p).catch(() => null)) existing.push(p)
  if (!existing.length) return out
  if (!IS_WIN) {
    for (let i = 0; i < existing.length; i += 200) {
      const chunk = existing.slice(i, i + 200)
      const res = await run('du', ['-sk', ...chunk], { timeout, maxBuffer: 16 * 1024 * 1024 }).catch(e => ({ stdout: e.stdout || '' }))
      for (const line of res.stdout.split('\n')) {
        const m = line.match(/^(\d+)\t(.+)$/)
        if (m) out.set(m[2], Number(m[1]) * 1024)
      }
    }
  }
  const deadline = Date.now() + timeout
  for (const p of existing) if (!out.has(p)) out.set(p, await walkSize(p, deadline))
  return out
}

export const sizeOf = async p => (await sizes([p])).get(p) || 0

export async function diskInfo(dir) {
  const s = await fsp.statfs(dir).catch(() => null)
  return s ? { total: s.blocks * s.bsize, free: s.bavail * s.bsize } : null
}

export async function which(bin) {
  const exts = IS_WIN ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : ['']
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const ext of exts) {
      const full = path.join(dir, bin + ext)
      if (await fsp.access(full, fs.constants.X_OK).then(() => true, () => false)) return full
    }
  }
  return null
}

const PICKERS = {
  darwin: () => [['osascript', ['-e', 'tell application "System Events"', '-e', 'activate', '-e', 'set f to choose folder with prompt "Choose a project folder"', '-e', 'end tell', '-e', 'POSIX path of f']]],
  linux: () => [['zenity', ['--file-selection', '--directory', '--title=Choose a project folder']], ['kdialog', ['--getexistingdirectory', process.env.HOME || '/']]],
  win32: () => [['powershell.exe', ['-NoProfile', '-STA', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = "Choose a project folder"; if ($d.ShowDialog() -eq "OK") { $d.SelectedPath }']]]
}

export async function pickFolder() {
  for (const [bin, args] of (PICKERS[process.platform] || (() => []))()) {
    try {
      const { stdout } = await run(bin, args, { timeout: 300000 })
      const picked = stdout.trim().replace(/\/$/, '')
      return picked ? { path: picked } : { cancelled: true }
    } catch (e) {
      if (e.code === 'ENOENT') continue
      return { cancelled: true }
    }
  }
  return { error: 'No folder dialog available on this system' }
}
