const KEY = 'drafts'
const MAX_LEN = 50000
const PENDING_MS = 8000
const TEXT_TYPES = new Set(['', 'text', 'search', 'url', 'email', 'number', 'tel'])
const FIELDS = 'input, textarea'

const load = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}')
  } catch {
    return {}
  }
}
const drafts = load()
const save = () => localStorage.setItem(KEY, JSON.stringify(drafts))
const pending = new Map()

const tracked = el => el.isConnected
  && (el.tagName === 'TEXTAREA' || TEXT_TYPES.has((el.getAttribute('type') || '').toLowerCase()))
  && !el.readOnly
  && !el.closest('[data-nodraft], .pp-editor, .ce')

function scopeOf(el) {
  const run = el.closest('[data-run]')?.dataset.run || el.closest('.run-reply')?.dataset.id
  if (run) return `run:${run}`
  const panel = el.closest('#ppanel')
  if (panel) return `project:${panel.dataset.project || 'pc'}`
  const layer = el.closest('[role="dialog"]')
  if (layer) return `layer:${layer.getAttribute('aria-label') || ''}`
  return `page:${location.hash.split('/')[1] || 'home'}`
}

function keyOf(el) {
  const name = el.id || el.name || el.dataset.draft || [...el.classList].join('.') || el.tagName
  return `${scopeOf(el)}|${name}`
}

function store(el) {
  const key = keyOf(el)
  if (el.value) drafts[key] = el.value.slice(0, MAX_LEN)
  else delete drafts[key]
  save()
}

function forget(el) {
  const key = keyOf(el)
  if (!(key in drafts)) return
  delete drafts[key]
  save()
}

function restore(root) {
  const list = root.matches?.(FIELDS) ? [root] : [...(root.querySelectorAll?.(FIELDS) || [])]
  for (const el of list) {
    if (el.value || !tracked(el)) continue
    const value = drafts[keyOf(el)]
    if (value == null) continue
    el.value = value
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }
}

for (const proto of [HTMLInputElement.prototype, HTMLTextAreaElement.prototype]) {
  const desc = Object.getOwnPropertyDescriptor(proto, 'value')
  Object.defineProperty(proto, 'value', {
    ...desc,
    set(v) {
      desc.set.call(this, v)
      if (v === '' && tracked(this)) forget(this)
    }
  })
}

document.addEventListener('input', e => {
  if (tracked(e.target)) store(e.target)
}, true)

document.addEventListener('reset', e => {
  for (const el of e.target.querySelectorAll(FIELDS)) if (tracked(el)) forget(el)
}, true)

function markPending(root) {
  if (!root) return
  const at = Date.now()
  for (const el of root.querySelectorAll(FIELDS)) if (tracked(el) && el.value) pending.set(el, { key: keyOf(el), at })
}

document.addEventListener('submit', e => markPending(e.target), true)

document.addEventListener('keydown', e => {
  const el = e.target
  if (e.key !== 'Enter' || e.shiftKey || !tracked(el)) return
  markPending(el.closest('form, [role="dialog"]') || el.parentElement)
}, true)

document.addEventListener('click', e => {
  const btn = e.target.closest('button.primary, button[type="submit"], form button:not([type="button"])')
  if (btn) markPending(btn.closest('form, [role="dialog"], .pp-body, .gitwrap'))
}, true)

function settleRemoved() {
  const now = Date.now()
  let dirty = false
  for (const [el, { key, at }] of pending) {
    if (now - at > PENDING_MS) {
      pending.delete(el)
      continue
    }
    if (el.isConnected) continue
    pending.delete(el)
    if (key in drafts) {
      delete drafts[key]
      dirty = true
    }
  }
  if (dirty) save()
}

new MutationObserver(records => {
  if (pending.size) settleRemoved()
  for (const r of records) for (const node of r.addedNodes) if (node.nodeType === 1) restore(node)
}).observe(document.documentElement, { childList: true, subtree: true })

window.addEventListener('hashchange', () => setTimeout(() => restore(document.body)))
restore(document.body)
