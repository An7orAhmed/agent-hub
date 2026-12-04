// Desktop shell for Agent Hub: runs the same server.js and shows the same web UI in a native window.
// If an Agent Hub server is already running on the port (for example the login service), it just uses that one.
import { app, BrowserWindow, dialog, shell } from 'electron'
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PORT = Number(process.env.PORT || 9999)
const BASE = `http://127.0.0.1:${PORT}`
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const LOG = path.join(os.homedir(), '.agent-hub', 'logs', 'app.log')

let server = null
let win = null
let quitting = false

async function isHub() {
  try {
    const res = await fetch(BASE + '/', { signal: AbortSignal.timeout(1500) })
    return res.ok && (await res.text()).includes('<title>Agent Hub</title>')
  } catch {
    return false
  }
}

// Apps opened from Finder or a desktop launcher get a bare PATH, so agents like claude or codex
// would not be found. Ask the user's login shell for its PATH, the way a terminal sees it.
function loginPath() {
  if (process.platform === 'win32') return process.env.PATH
  try {
    const shellBin = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash')
    const out = execFileSync(shellBin, ['-ilc', 'printf "__PATH__%s__PATH__" "$PATH"'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] })
    return out.match(/__PATH__(.*)__PATH__/)?.[1] || process.env.PATH
  } catch {
    return process.env.PATH
  }
}

function logTail() {
  try {
    return fs.readFileSync(LOG, 'utf8').split('\n').slice(-15).join('\n')
  } catch {
    return ''
  }
}

async function startServer() {
  if (await isHub()) return
  fs.mkdirSync(path.dirname(LOG), { recursive: true })
  const log = fs.createWriteStream(LOG, { flags: 'a' })
  log.write(`\n--- ${new Date().toISOString()} starting Agent Hub ${app.getVersion()} ---\n`)
  server = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    cwd: ROOT,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', PORT: String(PORT), PATH: loginPath() },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    windowsHide: true
  })
  server.stdout.pipe(log)
  server.stderr.pipe(log)
  let exited = false
  server.on('exit', code => {
    exited = true
    server = null
    if (quitting) return
    dialog.showErrorBox('Agent Hub stopped', `The Agent Hub server exited (code ${code}).\n\n${logTail()}\n\nFull log: ${LOG}`)
    app.quit()
  })
  for (let i = 0; i < 120 && !exited; i++) {
    if (await isHub()) return
    await new Promise(r => setTimeout(r, 250))
  }
  if (!exited) throw new Error(`Agent Hub did not start on port ${PORT}. See ${LOG}`)
}

function openOutside(url) {
  if (/^(https?|mailto):/i.test(url)) shell.openExternal(url)
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'Agent Hub',
    backgroundColor: '#0e0f11',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true }
  })
  // Links with target=_blank (docs, dev server URLs, attachments) open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(BASE)) return
    e.preventDefault()
    openOutside(url)
  })
  win.on('closed', () => (win = null))
  win.loadURL(BASE)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!win) return createWindow()
    if (win.isMinimized()) win.restore()
    win.focus()
  })

  app.whenReady().then(async () => {
    try {
      await startServer()
    } catch (e) {
      dialog.showErrorBox('Agent Hub could not start', `${e.message}\n\n${logTail()}`)
      quitting = true
      server?.kill()
      return app.quit()
    }
    createWindow()
    app.on('activate', () => !win && createWindow())
  })

  // macOS keeps apps alive with no windows; elsewhere closing the window quits.
  app.on('window-all-closed', () => process.platform !== 'darwin' && app.quit())

  // Stop the server we started, and the runs and dev servers it owns, before quitting.
  app.on('before-quit', e => {
    if (!server || quitting) return
    quitting = true
    e.preventDefault()
    const s = server
    s.once('exit', () => app.quit())
    try {
      s.send('shutdown')
    } catch {}
    setTimeout(() => s.kill(), 3000).unref()
  })
}
