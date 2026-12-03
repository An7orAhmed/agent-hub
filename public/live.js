const subs = new Map()
const runs = new Map()
const procs = new Map()
let system = null
let external = []
let retry = 0

export const ACTIVE = new Set(['queued', 'running'])
const READ_KEY = 'readAt'
const CLEAR_MS = 3000
const KEEP_MS = 24 * 60 * 60 * 1000

const loadReads = () => {
  try {
    return new Map(Object.entries(JSON.parse(localStorage.getItem(READ_KEY) || '{}')).filter(([, t]) => Date.now() - t < KEEP_MS))
  } catch {
    return new Map()
  }
}
const reads = loadReads()
const saveReads = () => localStorage.setItem(READ_KEY, JSON.stringify(Object.fromEntries(reads)))

export function markRead(id) {
  if (!id || reads.has(id)) return
  reads.set(id, Date.now())
  saveReads()
  setTimeout(() => dispatch({ type: 'read', id }), CLEAR_MS)
}
export const cleared = id => reads.has(id) && Date.now() - reads.get(id) >= CLEAR_MS

export function subscribe(type, fn) {
  if (!subs.has(type)) subs.set(type, new Set())
  subs.get(type).add(fn)
  return () => subs.get(type).delete(fn)
}

function dispatch(msg) {
  if (msg.type === 'hello') {
    runs.clear()
    for (const r of msg.runs) runs.set(r.id, r)
    if (msg.procs) setProcs(msg.procs)
  }
  if (msg.type === 'run.update') {
    runs.set(msg.run.id, msg.run)
    if (ACTIVE.has(msg.run.status) && reads.delete(msg.run.id)) saveReads()
  }
  if (msg.type === 'run.delete') runs.delete(msg.id)
  if (msg.type === 'proc.update') {
    procs.set(msg.proc.id, msg.proc)
    if (msg.proc.status === 'running' && reads.delete(msg.proc.id)) saveReads()
  }
  if (msg.type === 'proc.delete') procs.delete(msg.id)
  if (msg.type === 'system') system = msg.system
  if (msg.type === 'external') external = msg.list
  for (const fn of subs.get(msg.type) || []) fn(msg)
  for (const fn of subs.get('*') || []) fn(msg)
}

export function setProcs(list) {
  procs.clear()
  for (const p of list) procs.set(p.id, p)
}
export const allExternal = () => external
export const setExternal = list => {
  external = list || []
}
export const allProcs = () => [...procs.values()].sort((a, b) => b.startedAt - a.startedAt)
export const getSystem = () => system
export const setSystem = s => {
  system = s
}
export const allRuns = () => [...runs.values()].sort((a, b) => b.createdAt - a.createdAt)
export const getRunMeta = id => runs.get(id)
export const activeCount = () => allRuns().filter(r => ACTIVE.has(r.status)).length

function setOnline(on) {
  document.documentElement.dataset.live = on ? 'on' : 'off'
  dispatch({ type: 'connection', online: on })
}

export function connect() {
  const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`)
  socket.onopen = () => {
    retry = 0
    setOnline(true)
  }
  socket.onmessage = e => {
    try {
      dispatch(JSON.parse(e.data))
    } catch {}
  }
  socket.onclose = () => {
    setOnline(false)
    setTimeout(connect, Math.min(10000, 500 * 2 ** retry++))
  }
}
