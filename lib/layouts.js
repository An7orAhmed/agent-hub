import path from 'node:path'
import crypto from 'node:crypto'
import { DATA_DIR, readJson, atomicWrite, httpError } from './files.js'

const LAYOUTS_FILE = path.join(DATA_DIR, 'layouts.json')
const MAX_LAYOUTS = 30

const finite = n => Number.isFinite(n) ? Math.round(n) : null

function cleanPositions(input) {
  const out = {}
  for (const [key, pos] of Object.entries(input || {}).slice(0, 2000)) {
    const x = finite(pos?.x)
    const y = finite(pos?.y)
    if (typeof key === 'string' && key.length < 1000 && x !== null && y !== null) out[key] = { x, y }
  }
  return out
}

export async function listLayouts() {
  const list = await readJson(LAYOUTS_FILE, [])
  return Array.isArray(list) ? list : []
}

export async function saveLayout(body) {
  const name = String(body?.name || '').trim().slice(0, 60)
  if (!name) throw httpError(400, 'Name the layout')
  const positions = cleanPositions(body.positions)
  if (!Object.keys(positions).length) throw httpError(400, 'Nothing to save')
  const collapsed = (Array.isArray(body.collapsed) ? body.collapsed : []).filter(c => typeof c === 'string').slice(0, 500)
  const list = await listLayouts()
  const old = list.find(l => l.name.toLowerCase() === name.toLowerCase())
  const entry = { id: old?.id || crypto.randomUUID(), name, positions, collapsed, at: Date.now() }
  const next = [entry, ...list.filter(l => l.id !== entry.id)]
  if (next.length > MAX_LAYOUTS) throw httpError(400, `Up to ${MAX_LAYOUTS} layouts`)
  await atomicWrite(LAYOUTS_FILE, JSON.stringify(next, null, 2))
  return entry
}

export async function deleteLayout(id) {
  const list = await listLayouts()
  const next = list.filter(l => l.id !== id)
  if (next.length === list.length) throw httpError(404, 'Layout not found')
  await atomicWrite(LAYOUTS_FILE, JSON.stringify(next, null, 2))
  return { ok: true }
}
