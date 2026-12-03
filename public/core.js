import { prefs } from './prefs.js'
import { icon } from './icons.js'

export const $ = (sel, root = document) => root.querySelector(sel)
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: method === 'GET' ? {} : { 'content-type': 'application/json', 'x-agent-hub': '1' },
    body: body ? JSON.stringify(body) : undefined
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || res.statusText)
  return data
}

export function fmt(n) {
  if (n == null) return '0'
  const abs = Math.abs(n)
  if (abs >= 1e9) return `${(n / 1e9).toFixed(abs >= 1e10 ? 0 : 1)}B`
  if (abs >= 1e6) return `${(n / 1e6).toFixed(abs >= 1e7 ? 0 : 1)}M`
  if (abs >= 1e3) return `${(n / 1e3).toFixed(abs >= 1e4 ? 0 : 1)}K`
  return String(Math.round(n))
}

export function usd(n) {
  if (n == null) return '–'
  if (n >= 1000) return `$${fmt(n)}`
  if (n >= 100) return `$${Math.round(n)}`
  if (n >= 0.01 || n === 0) return `$${n.toFixed(2)}`
  return `$${n.toFixed(3)}`
}

export const pct = (n, digits = 0) => `${(n * 100).toFixed(digits)}%`

export function bytes(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = Number(n) || 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${i === 0 ? v : v.toFixed(v >= 100 || i === 1 ? 0 : 1)} ${units[i]}`
}

export function ago(ts) {
  if (!ts) return ''
  const s = (Date.now() - ts) / 1000
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  if (s < 604800) return `${Math.floor(s / 86400)}d ago`
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: s > 31536000 ? 'numeric' : undefined })
}

export const shortPath = p => String(p || '').replace(/^\/Users\/[^/]+/, '~')

function layoutToasts(box) {
  const list = [...box.children].filter(t => !t.classList.contains('out'))
  list.forEach((t, i) => t.style.setProperty('--i', list.length - 1 - i))
  box.classList.toggle('stacked', prefs().stack && list.length > 1)
}

function dismiss(el) {
  if (el.classList.contains('out')) return
  el.classList.add('out')
  setTimeout(() => {
    const box = el.parentElement
    el.remove()
    if (box) layoutToasts(box)
  }, 180)
}

export function toast(text, kind = 'ok') {
  const p = prefs()
  const box = $('#toasts')
  const el = document.createElement('div')
  el.className = `toast ${kind}`
  el.innerHTML = `${icon(kind === 'ok' ? 'check' : 'alert')}<span>${esc(text)}</span><button class="toast-x" title="Dismiss">${icon('x')}</button>`
  el.querySelector('.toast-x').onclick = () => dismiss(el)
  box.append(el)
  const live = [...box.children].filter(t => !t.classList.contains('out'))
  live.slice(0, Math.max(0, live.length - p.maxToasts)).forEach(dismiss)
  layoutToasts(box)
  if (!p.autoDismiss) return
  const ms = p.dismissSeconds * 1000 * (kind === 'ok' ? 1 : 1.6)
  const later = () => setTimeout(() => (box.matches(':hover') ? later() : dismiss(el)), ms)
  later()
}

export async function run(promise, okText) {
  try {
    const out = await promise
    if (okText) toast(okText)
    return out
  } catch (e) {
    toast(e.message, 'bad')
    throw e
  }
}

let closeHandler = null

export function closeLayer() {
  if (closeHandler && closeHandler() === false) return
  closeHandler = null
  $('#layer').innerHTML = ''
  document.body.classList.remove('has-dock')
}

export function drawer(title, body, { sub = '', actions = '', onClose, docked = false, cls = '' } = {}) {
  closeHandler = onClose || null
  document.body.classList.toggle('has-dock', docked)
  $('#layer').innerHTML = `
    ${docked ? '' : '<div class="overlay" data-act="close"></div>'}
    <aside class="drawer ${docked ? 'docked' : ''} ${cls}" role="dialog" aria-label="${esc(title)}">
      <div class="drawer-head">
        <div class="col" style="flex:1"><div class="t ellipsis">${esc(title)}</div>${sub ? `<div class="small muted ellipsis">${sub}</div>` : ''}</div>
        ${actions}
        <button class="btn icon" data-act="close" aria-label="Close">${icon('x')}</button>
      </div>
      <div class="drawer-body">${body}</div>
    </aside>`
  return $('.drawer')
}

export function modal(title, body, footer) {
  closeHandler = null
  document.body.classList.remove('has-dock')
  $('#layer').innerHTML = `
    <div class="overlay" data-act="close"></div>
    <div class="modal" role="dialog" aria-label="${esc(title)}">
      <h2>${esc(title)}</h2>
      ${body}
      <div class="actions"><button class="btn" data-act="close">Cancel</button>${footer}</div>
    </div>`
  return $('.modal')
}

export function confirmBox(title, text, okLabel = 'Delete') {
  return new Promise(resolve => {
    const m = modal(title, `<p class="muted" style="margin:0">${esc(text)}</p>`, `<button class="btn primary" id="ok">${esc(okLabel)}</button>`)
    $('#ok', m).onclick = () => {
      closeHandler = null
      closeLayer()
      resolve(true)
    }
    closeHandler = () => {
      resolve(false)
    }
  })
}

export const loading = () => '<div class="loading"><div class="spin"></div></div>'

export const empty = (ic, text) => `<div class="empty">${icon(ic)}<div>${esc(text)}</div></div>`

export function debounce(fn, ms = 150) {
  let t
  return (...args) => {
    clearTimeout(t)
    t = setTimeout(() => fn(...args), ms)
  }
}

export function tip(html, e) {
  const t = $('#tip')
  if (!html) {
    t.style.display = 'none'
    return
  }
  t.innerHTML = html
  t.style.display = 'block'
  const r = t.getBoundingClientRect()
  const x = Math.min(e.clientX + 14, innerWidth - r.width - 8)
  const y = e.clientY + r.height + 20 > innerHeight ? e.clientY - r.height - 12 : e.clientY + 14
  t.style.left = `${x}px`
  t.style.top = `${y}px`
}
