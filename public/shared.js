import { icon } from './icons.js'
import { nextTheme } from './appearance.js'
import { createEditor } from './editor.js'
import { $, $$, esc, api, bytes, ago, toast, run, drawer, loading, empty, debounce } from './core.js'
export const PAGES = [
  { id: 'home', label: 'Home', icon: 'laptop' },
  { id: 'overview', label: 'Overview', icon: 'home' },
  { id: 'projects', label: 'Projects', icon: 'folder' },
  { id: 'agents', label: 'Agents', icon: 'bot' },
  { id: 'mcp', label: 'Extensions', icon: 'puzzle' },
  { id: 'skills', label: 'Skills', icon: 'sparkles' },
  { id: 'sessions', label: 'History', icon: 'history' },
  { id: 'insights', label: 'Insights', icon: 'pulse' },
  { id: 'backups', label: 'Backups', icon: 'archive' },
  { id: 'settings', label: 'Settings', icon: 'settings' }
]

export const MODE_LABELS = { off: 'Off', lite: 'Lite', full: 'Full', ultra: 'Ultra', 'wenyan-lite': '文 Lite', wenyan: '文', 'wenyan-ultra': '文 Ultra' }
export const AGENT_SERIES = { claude: '--series-1', codex: '--series-2' }
export const state = { agents: [], ui: {} }
export const handlers = {}
export const on = (name, fn) => { handlers[name] = fn }

export const agentId = tool => ({ 'claude-code': 'claude' }[tool] || tool)
export const agentOf = id => state.agents.find(a => a.id === id) || { id, name: id, color: '#888' }
export const agentName = id => agentOf(id).name
export const dot = id => `<span class="agent-dot" style="background:${agentOf(id).color}"></span>`
export const avatar = a => `<div class="avatar" style="background:${a.color}">${esc(a.name[0])}</div>`
export function fillDays(days, count) {
  const byDate = new Map(days.map(d => [d.date, d]))
  const end = new Date()
  const start = count === 'all' ? new Date(`${days[0]?.date || end.toLocaleDateString('en-CA')}T00:00:00`) : new Date(end.getTime() - (count - 1) * 86400000)
  const out = []
  for (let t = new Date(start); t <= end; t.setDate(t.getDate() + 1)) {
    const date = t.toLocaleDateString('en-CA')
    out.push(byDate.get(date) || { date, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, byAgent: {} })
  }
  return out
}

export const chartWidth = () => Math.max(320, ($('#main').clientWidth || 1000) - 100)

const NAV_ALIAS = { context: 'agents', usage: 'overview', tracker: 'projects', plugins: 'mcp', 'mcp-catalog': 'mcp', 'plugin-catalog': 'mcp' }

export function renderSide(page) {
  const active = NAV_ALIAS[page] || page
  document.title = `${PAGES.find(p => p.id === active)?.label || 'Home'} · Agent Hub`
  $('#side').innerHTML = `
    <div class="brand"><div class="logo">${icon('zap')}</div>Agent Hub</div>
    ${PAGES.map(p => `<a class="nav ${p.id === active ? 'on' : ''}" href="#/${p.id}" id="nav-${p.id}">${icon(p.icon)}<span>${p.label}</span>${p.id === 'home' ? '<span class="count" id="runcount" title="Agents working"></span>' : ''}</a>`).join('')}
    <div class="grow"></div>
    <button class="nav side-toggle" data-act="toggleSide" title="Toggle sidebar">${icon('sidebar')}<span>Collapse</span></button>
    <div class="status"><span class="dot live"></span><span id="livetext">${document.documentElement.dataset.live === 'on' ? 'Live' : 'Offline'}</span></div>`
}

export const themeButton = () => {
  const [, ic, label] = nextTheme()
  return `<button class="btn icon" data-act="theme" title="${label}">${icon(ic)}</button>`
}

export function top(title, { search, actions = '' } = {}) {
  return `<div class="top">
    <h1>${esc(title)}</h1>
    <div class="sp"></div>
    ${search ? `<div class="search">${icon('search')}<input id="q" placeholder="${esc(search)}" value="${esc(state.ui.q || '')}"></div>` : ''}
    ${actions}
    <button class="btn icon" data-act="refresh" title="Refresh">${icon('refresh')}</button>
    ${themeButton()}
  </div>`
}

export function bindSearch(render) {
  const q = $('#q')
  if (!q) return
  q.addEventListener('input', debounce(() => {
    state.ui.q = q.value
    render()
  }))
}

export const fullBtn = () => `<button class="btn sm icon" data-act="fullscreen" title="Fill screen (Esc to exit)">${icon('expand')}</button>`

export function syncFullBtns(el) {
  const full = el.classList.contains('full')
  el.querySelectorAll('[data-act="fullscreen"]').forEach(b => {
    b.innerHTML = icon(full ? 'shrink' : 'expand')
    b.title = full ? 'Minimize (Esc)' : 'Fill screen (Esc to exit)'
    b.classList.toggle('on', full)
  })
}

export function setFull(el, full) {
  if (!el) return
  el.classList.toggle('full', full)
  syncFullBtns(el)
  el.dispatchEvent(new CustomEvent('fullchange'))
}

on('fullscreen', el => {
  const box = el.closest('.drawer, .ppanel')
  setFull(box, !box?.classList.contains('full'))
})

export const match = (q, ...fields) => !q || fields.join(' ').toLowerCase().includes(q.toLowerCase())

const PROSE = /\.(md|markdown|txt|mdx)$|\/[^./]+$/i

const wrapPref = kind => {
  try {
    return localStorage.getItem(`hub.wrap.${kind}`)
  } catch {
    return null
  }
}

export const wrapBtn = () => `<button class="btn sm wrap-btn" data-wrap title="Wrap lines">${icon('wrap')}<span class="hide-sm">Wrap</span></button>`

export function bindWrap(btn, editor, path) {
  const kind = PROSE.test(path) ? 'prose' : 'code'
  const set = on => {
    editor.setWrap(on)
    btn.classList.toggle('on', on)
  }
  set(wrapPref(kind) ? wrapPref(kind) === 'on' : kind === 'prose')
  btn.onclick = () => {
    const on = !btn.classList.contains('on')
    set(on)
    try {
      localStorage.setItem(`hub.wrap.${kind}`, on ? 'on' : 'off')
    } catch {}
  }
}

export async function openFile(path, { readonly = false, title, deletable = false } = {}) {
  drawer(title || path.split('/').pop(), loading(), { sub: esc(path), docked: true })
  let file
  try {
    file = await api(`/api/file?path=${encodeURIComponent(path)}`)
  } catch (e) {
    $('.drawer-body').innerHTML = empty('alert', e.message)
    return
  }
  const isJson = /\.json$/i.test(path)
  let original = file.content
  const body = `<div class="editor">
    <div class="bar">
      ${file.exists ? `<span class="chip">${bytes(file.size)}</span><span class="chip">${ago(file.mtime)}</span>` : '<span class="chip on">New file</span>'}
      ${isJson ? '<span class="chip" id="valid"></span>' : ''}
      ${readonly ? `<span class="chip">${icon('eye')}Read only</span>` : ''}
      <div class="sp" style="flex:1"></div>
      <button class="btn sm" id="askai" data-act="askLines" data-path="${esc(file.path)}" title="Ask AI about selected lines">${icon('sparkles')}<span class="hide-sm">Ask AI</span></button>
      ${wrapBtn().replace('data-wrap', 'id="wrap" data-wrap')}
      ${deletable ? `<button class="btn sm icon danger" data-act="memDelete" data-path="${esc(path)}" title="Delete">${icon('trash')}</button>` : ''}
      ${readonly ? '' : `<button class="btn primary sm" id="save" disabled>${icon('save')}Save</button>`}
      ${fullBtn()}
    </div>
    <div id="codebox" class="col" style="flex:1;min-height:0"></div>
  </div>`
  const d = drawer(title || path.split('/').pop(), body, {
    sub: esc(file.path),
    docked: true,
    onClose: () => {
      const dirty = !readonly && $('#code')?.value !== original
      return dirty ? window.confirm('Discard changes?') : true
    }
  })
  const askBtn = $('#askai', d)
  const editor = createEditor($('#codebox', d), {
    value: file.content,
    path: file.path,
    readonly,
    onSelect: sel => {
      askBtn.lastElementChild.textContent = `Ask AI${sel ? ` · L${sel.from}${sel.to > sel.from ? `-${sel.to}` : ''}` : ''}`
    }
  })
  d.editor = editor
  const code = editor.input
  code.id = 'code'
  const save = $('#save', d)
  bindWrap($('#wrap', d), editor, path)
  const check = () => {
    if (save) save.disabled = code.value === original
    const v = $('#valid', d)
    if (!v) return
    try {
      if (code.value.trim()) JSON.parse(code.value)
      v.className = 'chip ok'
      v.innerHTML = `${icon('check')}Valid JSON`
    } catch {
      v.className = 'chip bad'
      v.innerHTML = `${icon('alert')}Invalid JSON`
    }
  }
  check()
  code.addEventListener('input', check)
  code.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault()
      save?.click()
    }
  })
  save?.addEventListener('click', async () => {
    save.disabled = true
    const out = await run(api('/api/file', { method: 'PUT', body: { path, content: code.value } }), 'Saved').catch(() => null)
    if (out) original = code.value
    check()
    if (out && out.backup) toast('Backup made')
  })
}

export function agentPicker(list, selected = []) {
  return `<div class="chips" id="targets">${list.map(a => `<button type="button" class="chip ${selected.includes(a.id) ? 'on' : ''}" data-id="${a.id}" style="height:30px;padding:0 12px;cursor:pointer">${dot(a.id)}${esc(a.name)}</button>`).join('')}</div>`
}

export function bindPicker(root) {
  $$('#targets .chip', root).forEach(c => c.addEventListener('click', () => c.classList.toggle('on')))
  return () => $$('#targets .chip.on', root).map(c => c.dataset.id)
}

export const pages = {}

export const nav = { route: () => {} }
