import { toast, shortPath } from './core.js'
import { subscribe, ACTIVE } from './live.js'
import { agentName } from './shared.js'
import { openRunDrawer } from './runs.js'
import { prefs } from './prefs.js'

const FINAL = { done: ['Done', 'ok', 'onDone'], failed: ['Failed', 'bad', 'onFailed'], stopped: ['Stopped', 'bad', 'onStopped'] }
const last = new Map()
let audio = null

function unlockAudio() {
  audio ||= new (window.AudioContext || window.webkitAudioContext)()
  if (audio.state === 'suspended') audio.resume()
}

function unlock() {
  unlockAudio()
  if (prefs().system && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission()
}

export function askPermission() {
  if (!('Notification' in window)) return Promise.resolve('unsupported')
  return Notification.requestPermission()
}
document.addEventListener('pointerdown', unlock, { once: true, capture: true })
document.addEventListener('keydown', unlock, { once: true, capture: true })

function tone(freq, start, length, gain) {
  const osc = audio.createOscillator()
  const amp = audio.createGain()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(freq, start)
  amp.gain.setValueAtTime(0.0001, start)
  amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain * prefs().volume * 1.6), start + 0.008)
  amp.gain.exponentialRampToValueAtTime(0.0001, start + length)
  osc.connect(amp).connect(audio.destination)
  osc.start(start)
  osc.stop(start + length + 0.05)
}

export function tung(ok = true) {
  unlockAudio()
  if (!audio || audio.state !== 'running') return
  const t = audio.currentTime
  const base = ok ? 880 : 392
  tone(base, t, 1.4, 0.32)
  tone(base * 2.76, t, 0.5, 0.08)
  tone(base * 5.4, t, 0.18, 0.03)
  if (!ok) tone(base * 0.75, t + 0.22, 1.2, 0.26)
}

function notify(id, title, body, status, open) {
  const [label, kind, pref] = FINAL[status]
  const p = prefs()
  if (!p[pref]) return
  if (p.sound) tung(status === 'done')
  const away = document.hidden || !document.hasFocus()
  if (away && p.system && 'Notification' in window && Notification.permission === 'granted') {
    const n = new Notification(`${label} · ${title}`, { body, tag: id, icon: '/favicon.svg' })
    n.onclick = () => {
      window.focus()
      open()
      n.close()
    }
    return
  }
  toast(`${label} · ${title}`, kind)
}

function track(id, status, onFinal) {
  const prev = last.get(id)
  last.set(id, status)
  if (prev && (ACTIVE.has(prev) || prev === 'running') && FINAL[status]) onFinal()
}

subscribe('hello', ({ runs, procs }) => {
  for (const r of runs || []) last.set(r.id, r.status)
  for (const p of procs || []) last.set(p.id, p.status)
})

subscribe('run.update', ({ run: r }) => track(r.id, r.status, () => {
  if (!prefs().fromRuns) return
  notify(r.id, r.title, `${agentName(r.agent)} · ${shortPath(r.project)}`, r.status, () => openRunDrawer(r.id))
}))

subscribe('proc.update', ({ proc: p }) => track(p.id, p.status, () => {
  if (!prefs().fromTasks) return
  notify(p.id, `${p.name} · ${p.label}`, p.cmd, p.status, () => {
    location.hash = '#/home'
  })
}))
