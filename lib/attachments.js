import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { DATA_DIR, httpError } from './files.js'

export const ATTACH_DIR = path.join(DATA_DIR, 'attachments')
const MAX_SIZE = 20 * 1024 * 1024
const MAX_FILES = 10
const KEEP_MS = 30 * 86400000
const MIME_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'application/pdf': '.pdf', 'text/plain': '.txt' }
const EXT_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf' }
export const isImage = p => /\.(png|jpe?g|gif|webp)$/i.test(p)

const cleanName = name => String(name || 'file').replace(/[^\w.-]+/g, '_').replace(/^\.+/, '').slice(-80) || 'file'

export async function saveAttachment({ name, type, data }) {
  const buf = Buffer.from(String(data || ''), 'base64')
  if (!buf.length) throw httpError(400, 'Empty file')
  if (buf.length > MAX_SIZE) throw httpError(413, 'File is over 20 MB')
  const base = cleanName(name)
  const ext = path.extname(base).toLowerCase() || MIME_EXT[type] || ''
  const file = path.join(ATTACH_DIR, `${crypto.randomUUID().slice(0, 8)}-${path.basename(base, path.extname(base))}${ext}`)
  await fsp.mkdir(ATTACH_DIR, { recursive: true })
  await fsp.writeFile(file, buf)
  return { path: file, name: base, size: buf.length, image: isImage(file) }
}

export async function checkAttachments(list) {
  if (!Array.isArray(list) || !list.length) return []
  if (list.length > MAX_FILES) throw httpError(400, `Up to ${MAX_FILES} files`)
  return Promise.all(list.map(async p => {
    const full = path.resolve(String(p))
    if (path.dirname(full) !== ATTACH_DIR) throw httpError(400, 'Bad attachment')
    if (!(await fsp.stat(full).catch(() => null))?.isFile()) throw httpError(404, 'Attachment missing')
    return { path: full, name: path.basename(full).replace(/^[\da-f]{8}-/, ''), image: isImage(full) }
  }))
}

export async function rawAttachment(p) {
  const full = path.resolve(String(p || ''))
  const type = EXT_MIME[path.extname(full).toLowerCase()]
  if (path.dirname(full) !== ATTACH_DIR || !type) throw httpError(403, 'Not an attachment')
  const data = await fsp.readFile(full).catch(() => null)
  if (!data) throw httpError(404, 'Attachment missing')
  return { type, data }
}

export async function pruneAttachments() {
  const files = await fsp.readdir(ATTACH_DIR).catch(() => [])
  const now = Date.now()
  await Promise.all(files.map(async f => {
    const full = path.join(ATTACH_DIR, f)
    const st = await fsp.stat(full).catch(() => null)
    if (st && now - st.mtimeMs > KEEP_MS) await fsp.rm(full, { force: true })
  }))
}
