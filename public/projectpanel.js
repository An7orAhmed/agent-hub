import { icon } from './icons.js'
import { $, $$, esc, api, debounce, bytes, ago, usd, run, toast, confirmBox, modal, closeLayer, loading, empty } from './core.js'
import { on, state, dot, agentName, fullBtn, wrapBtn, bindWrap, syncFullBtns } from './shared.js'
import { subscribe, allProcs, allRuns, getSystem, allExternal, ACTIVE, markRead } from './live.js'
import { openNewRun, openRunDrawer, PERM_LABELS, effortSelect } from './runs.js'
import { projectAgent, agentPrefs, projectPrefs, saveAiPrefs } from './aiprefs.js'
import { typeBadge } from './types.js'
import { createEditor, askPrompt } from './editor.js'
import { attachButton, attachList, bindAttach } from './attach.js'
import { md } from './md.js'
import { openDiffView, openResolver } from './diffview.js'

const TABS = [['run', 'play', 'Run'], ['files', 'folder', 'Files'], ['git', 'branch', 'Git'], ['logs', 'terminal', 'Logs'], ['ai', 'sparkles', 'AI'], ['tasks', 'checkbox', 'Tasks'], ['disk', 'broom', 'Disk']]
const STUDY_TAB = ['study', 'book', 'Study']
const STUDY_ACTIONS = [
  ['organize', 'in', 'Organize inbox', 'Organize the inbox following AGENTS.md: make a source card for each item, move originals to sources/files, update notes, glossary, open questions and INDEX.md.'],
  ['find', 'globe', 'Find sources', 'Search the web for 3 to 5 trusted sources on this topic that are not in sources/ yet. Add a source card for each following AGENTS.md and update INDEX.md.'],
  ['summary', 'book', 'Summarize', 'Write or refresh notes/overview.md: a short, clear summary of everything in sources and notes, with links to source cards. Update INDEX.md.'],
  ['cards', 'layers', 'Flashcards', 'Add flashcards to study/flashcards.md from the notes. Skip ones that already exist. Keep answers short.'],
  ['gaps', 'target', 'Find gaps', 'Find gaps and weak spots in my notes. Add them as open questions in study/questions.md and as next steps in TASKS.md.'],
  ['quiz', 'sparkles', 'Quiz me', 'Quiz me with 5 questions from my notes and flashcards. Ask one at a time, wait for my answer, then tell me if I am right with a short explanation. Do not edit files.']
]
const tabsFor = p => p.types.includes('research') ? [STUDY_TAB, ...TABS.filter(t => t[0] !== 'run' || p.commands.length)] : TABS
const RISK = { safe: ['ok', 'Safe'], redownload: ['', 'Re-download'], caution: ['bad', 'Careful'] }
const KIND = { cache: 'Cache', build: 'Build', deps: 'Packages' }
const GROUPS = [['serve', 'Serve'], ['task', 'Tasks'], ['setup', 'Setup']]
let hooks = {}
let current = null
let devicesCache = null
let fileEditor = null
const aiFiles = new Map()

export const panelOn = h => {
  hooks = h
}

const busyBox = text => `<div class="pp-loading"><div class="spin"></div><span>${esc(text)}</span></div>`
const procsOf = p => allProcs().filter(x => x.project === p.path)
const latestFor = (p, cmdId) => procsOf(p).find(x => x.commandId === cmdId)

function header(p) {
  return `<div class="pp-head">
    ${typeBadge(p.types[0], 'lg')}
    <div class="col" style="flex:1;min-width:0"><b class="ellipsis" style="font-size:15px">${esc(p.name)}</b><span class="row pp-path"><span class="small muted ellipsis mono">${esc(p.path)}</span><button class="pp-copy" data-act="ppCopyPath" title="Copy path">${icon('copy')}</button></span></div>
    <span class="pp-headacts" id="ppheadacts"></span>
    <button class="btn icon" data-act="homeClose" title="Close">${icon('x')}</button>
  </div>
  ${subHtml(p)}
  <div class="tabs pp-tabs">${tabsFor(p).map(([id, ic, label]) => `<button class="tab ${state.ui.panelTab === id ? 'on' : ''}" data-act="ppTab" data-tab="${id}" title="${label}">${icon(ic)}<span>${label}</span></button>`).join('')}</div>`
}

function subHtml(p) {
  const g = p.git
  return `<div class="pp-sub chips">
    ${p.types.map(t => `<span class="chip">${esc(t)}</span>`).join('')}
    ${(p.tools || []).filter(t => !p.types.includes(t.name)).map(t => `<span class="chip on" title="Detected from ${esc(t.via)}">${icon('wrench')}${esc(t.name)}</span>`).join('')}
    ${g?.branch ? `<span class="chip">${icon('branch')}${esc(g.branch)}${g.ahead ? ` ↑${g.ahead}` : ''}${g.behind ? ` ↓${g.behind}` : ''}</span>` : ''}
    ${g?.changed ? `<span class="chip on">±${g.changed}</span>` : ''}
    ${p.cost ? `<span class="chip">${usd(p.cost)}</span>` : ''}
    <span class="sp" style="flex:1"></span>
    <button class="btn sm icon" data-act="ppOpenApp" data-app="vscode" title="VS Code">${icon('code')}</button>
    <button class="btn sm icon" data-act="ppOpenApp" data-app="finder" title="Finder">${icon('folder')}</button>
    <button class="btn sm icon" data-act="ppOpenApp" data-app="terminal" title="Terminal">${icon('terminal')}</button>
  </div>`
}

const webKey = (p, c) => `hub.web.${p.path}|${c.id}`

export function webPref(p, c) {
  try {
    return { port: c.web.port, lan: false, ...JSON.parse(localStorage.getItem(webKey(p, c)) || '{}') }
  } catch {
    return { port: c.web.port, lan: false }
  }
}

function saveWebPref(p, c, patch) {
  try {
    localStorage.setItem(webKey(p, c), JSON.stringify({ ...webPref(p, c), ...patch }))
  } catch {}
}

function webFields(p, c, running) {
  const w = webPref(p, c)
  const dis = running ? 'disabled' : ''
  return `<input class="input mono pp-port" type="number" min="1" max="65535" value="${w.port}" data-web="${esc(c.id)}" title="Port" ${dis}>
    <label class="chip pp-lan ${w.lan ? 'on' : ''}" title="Expose in LAN"><input type="checkbox" data-weblan="${esc(c.id)}" ${w.lan ? 'checked' : ''} ${dis}>${icon('globe')}LAN</label>`
}

function cmdRow(p, c) {
  const last = latestFor(p, c.id)
  const running = last?.status === 'running'
  const devices = c.device ? `<select class="pp-device" data-nodrag>${(devicesCache || []).map(d => `<option value="${esc(d.id)}" ${d.id === state.ui.flutterDevice ? 'selected' : ''}>${esc(d.name)}</option>`).join('') || '<option value="">Loading devices…</option>'}</select>` : ''
  return `<div class="pp-cmd ${running ? 'running' : ''}">
    <div class="col" style="flex:1;min-width:0">
      <div class="row" style="gap:6px"><b>${esc(c.label)}</b>${c.needed ? '<span class="chip bad">needed</span>' : ''}${c.custom ? `<button class="btn sm icon" data-act="ppCmdDel" data-label="${esc(c.label)}" title="Remove">${icon('x')}</button>` : ''}
        ${last ? `<span class="chip ${running ? 'ok' : last.status === 'failed' ? 'bad' : ''}" data-act="ppShowLog" data-proc="${last.id}" style="cursor:pointer">${running ? '<span class="live-dot"></span>' : ''}${esc(last.status)}</span>` : ''}</div>
      <span class="small muted mono ellipsis" title="${esc(c.cmd)}">${esc(c.cmd)}</span>
      ${running && (last.urls.length || last.lanUrl) ? `<div class="chips" style="margin-top:4px">${last.lanUrl ? `<a class="chip ok" href="${esc(last.lanUrl)}" target="_blank" rel="noopener" title="LAN">${icon('live')}${esc(last.lanUrl.replace(/^https?:\/\//, ''))}</a>` : ''}${last.urls.map(u => `<a class="chip on" href="${esc(u)}" target="_blank" rel="noopener">${icon('globe')}${esc(u.replace(/^https?:\/\//, ''))}</a>`).join('')}</div>` : ''}
    </div>
    ${devices}
    ${c.web ? webFields(p, c, running) : ''}
    ${running && c.interactive ? `<button class="btn sm" data-act="ppInput" data-proc="${last.id}" data-text="r" title="Hot reload">r</button><button class="btn sm" data-act="ppInput" data-proc="${last.id}" data-text="R" title="Hot restart">R</button>` : ''}
    ${running ? `<button class="btn sm danger" data-act="ppStop" data-proc="${last.id}">${icon('stop')}</button>` : `<button class="btn sm primary" data-act="ppStart" data-cmd="${esc(c.id)}">${icon('play')}</button>`}
  </div>`
}

function extRow(x, withProject = false) {
  return `<div class="pp-cmd running">
    <div class="col" style="flex:1;min-width:0">
      <div class="row" style="gap:6px"><b class="ellipsis">${esc(x.self ? 'Agent Hub' : x.command)}${withProject ? ` · ${esc(x.project.split('/').pop())}` : ''}</b><span class="chip ok"><span class="live-dot"></span>running</span>${x.self ? '<span class="chip">this app</span>' : ''}</div>
      <span class="small muted mono">pid ${x.pid}</span>
      <div class="chips" style="margin-top:4px">${x.urls.map(u => `<a class="chip on" href="${esc(u)}" target="_blank" rel="noopener">${icon('globe')}${esc(u.replace(/^https?:\/\//, ''))}</a>`).join('')}</div>
    </div>
    ${x.self ? '' : `<button class="btn sm danger" data-act="ppStopExt" data-pid="${x.pid}" data-name="${esc(x.command)}" title="Stop">${icon('stop')}</button>`}
  </div>`
}

function runTab(p) {
  const g = p.git
  const groups = GROUPS.map(([id, label]) => [label, p.commands.filter(c => c.group === id)]).filter(([, list]) => list.length)
  const ext = allExternal().filter(x => x.project === p.path)
  return `
    ${ext.length ? `<div class="pp-section"><div class="pp-title">Running outside Agent Hub</div>${ext.map(x => extRow(x)).join('')}</div>` : ''}
    ${groups.length ? groups.map(([label, list]) => `<div class="pp-section"><div class="pp-title">${label}</div>${list.map(c => cmdRow(p, c)).join('')}</div>`).join('') : empty('play', 'No run commands found')}
    <div class="pp-section"><div class="pp-title">Custom</div>
      <form class="pp-addcmd" id="ppaddcmd">
        <input class="input" name="label" placeholder="Name" style="width:110px">
        <input class="input mono" name="cmd" placeholder="Command" style="flex:1">
        <label class="small row" style="gap:4px" title="Keeps running"><input type="checkbox" name="long">server</label>
        <button class="btn sm">${icon('plus')}</button>
      </form>
    </div>
    ${g?.last ? `<div class="pp-section"><div class="pp-title">Git</div><div class="small"><b>${esc(g.last.subject)}</b> <span class="muted">· ${ago(g.last.time)}</span></div></div>` : ''}
    <div class="pp-section row" style="gap:8px"><button class="btn sm" data-act="ppHide">${icon('eye')}Hide from canvas</button></div>`
}

async function filesTab(p, body) {
  const map = state.ui.filesPath ||= {}
  const rel = map[p.path] || ''
  const open = state.ui.fileOpen?.[p.path]
  const crumbs = ['', ...rel.split('/').filter(Boolean)]
  const crumbHtml = `<div class="crumbs">${crumbs.map((c, i) => `<button class="crumb" data-act="ppDir" data-path="${esc(crumbs.slice(1, i + 1).join('/'))}">${i === 0 ? icon('folder') + esc(p.name) : esc(c)}</button>`).join('<span class="muted">/</span>')}${open ? `<span class="muted">/</span><b class="crumb">${esc(open.split('/').pop())}</b>` : ''}</div>`
  if (open) return fileView(p, open, body, crumbHtml)
  const q = state.ui.filesQ?.[p.path] || ''
  body.innerHTML = `<div class="pp-fsearch">${icon('search')}<input class="input" id="ppfq" placeholder="Find file" autocomplete="off" value="${esc(q)}"><kbd class="muted small">⌘P</kbd></div>${crumbHtml}<div id="ppflist">${loading()}</div>`
  const input = $('#ppfq', body)
  const list = $('#ppflist', body)
  let seq = 0
  const search = debounce(async () => {
    const term = input.value.trim()
    state.ui.filesQ = { ...state.ui.filesQ, [p.path]: input.value }
    const id = ++seq
    if (!term) return showDir(p, rel, list)
    const out = await api(`/api/fs/search?project=${encodeURIComponent(p.path)}&q=${encodeURIComponent(term)}`).catch(e => ({ error: e.message }))
    if (id !== seq || !list.isConnected) return
    if (out.error) return (list.innerHTML = empty('alert', out.error))
    list.innerHTML = out.results.length ? `<div class="list pp-files">${out.results.map(f => `
      <div class="item" data-act="${f.dir ? 'ppDir' : 'ppFile'}" data-path="${esc(f.path)}">
        ${icon(f.dir ? 'folder' : 'file')}<span class="ellipsis mono" style="flex:1">${hit(f.name, term)}</span><span class="small muted ellipsis mono" style="max-width:55%">${esc(f.path.split('/').slice(0, -1).join('/'))}</span>
      </div>`).join('')}</div>${out.truncated ? '<div class="small muted" style="margin-top:6px">Big project, partial results</div>' : ''}` : empty('search', 'No match')
  }, 180)
  input.addEventListener('input', search)
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') $('.item', list)?.click()
    if (e.key === 'Escape' && input.value) {
      input.value = ''
      search()
    }
  })
  if (q.trim()) search()
  else showDir(p, rel, list)
}

const hit = (name, term) => {
  const i = name.toLowerCase().indexOf(term.toLowerCase())
  return i < 0 ? esc(name) : `${esc(name.slice(0, i))}<b class="hit">${esc(name.slice(i, i + term.length))}</b>${esc(name.slice(i + term.length))}`
}

async function showDir(p, rel, list) {
  list.innerHTML = loading()
  const out = await api(`/api/fs/list?project=${encodeURIComponent(p.path)}&path=${encodeURIComponent(rel)}`).catch(e => ({ error: e.message }))
  if (current !== p.path || state.ui.panelTab !== 'files' || !list.isConnected) return
  list.innerHTML = out.error ? empty('alert', out.error) : `<div class="list pp-files">${rel ? `<div class="item" data-act="ppDir" data-path="${esc(rel.split('/').slice(0, -1).join('/'))}">${icon('left')}<span class="muted">..</span></div>` : ''}${out.entries.map(e => `
    <div class="item ${e.heavy ? 'heavy' : ''}" ${e.secret ? 'title="Protected"' : `data-act="${e.dir ? 'ppDir' : 'ppFile'}" data-path="${esc(rel ? `${rel}/${e.name}` : e.name)}"`}>
      ${icon(e.dir ? 'folder' : e.secret ? 'alert' : 'file')}<span class="ellipsis mono" style="flex:1">${esc(e.name)}</span>
      ${e.dir ? '' : `<span class="small muted">${bytes(e.size || 0)}</span>`}
    </div>`).join('') || empty('folder', 'Empty folder')}</div>`
}

const treeOpen = new Map()
const treeCache = new Map()
const treeSeed = new Map()
const isFull = () => $('#ppanel')?.classList.contains('full')

function fileMain(body) {
  if (!$('.pp-filewrap', body)) body.innerHTML = '<div class="pp-filewrap"><aside class="pp-tree" id="pptree"></aside><div class="pp-filemain"></div></div>'
  return $('.pp-filemain', body)
}

function fullNav() {
  const back = state.ui.fileOpen?.[current] ? `<button class="btn sm" data-act="ppBackToFile">${icon('left')}Back</button>` : ''
  return `${back}${fullBtn()}`
}

function placeActs() {
  const panel = $('#ppanel')
  const slot = $('#ppheadacts', panel)
  const acts = $('.pp-fileacts', panel)
  const bar = $('.pp-filebar', panel)
  if (!slot) return
  if (!acts || !bar) return (slot.innerHTML = isFull() && state.ui.panelTab !== 'files' ? fullNav() : '')
  const target = isFull() ? slot : bar
  if (acts.parentElement !== target) target.append(acts)
}

async function listDir(p, dir) {
  const key = `${p.path}\n${dir}`
  if (!treeCache.has(key)) {
    const out = await api(`/api/fs/list?project=${encodeURIComponent(p.path)}&path=${encodeURIComponent(dir)}`).catch(() => ({ entries: [] }))
    treeCache.set(key, out.entries || [])
  }
  return treeCache.get(key)
}

async function treeHtml(p, dir, depth, open, active) {
  const rows = await Promise.all((await listDir(p, dir)).map(async e => {
    const rel = dir ? `${dir}/${e.name}` : e.name
    if (e.secret) return `<div class="pp-trow muted" style="--d:${depth}" title="Protected">${icon('alert')}<span class="ellipsis">${esc(e.name)}</span></div>`
    if (!e.dir) return `<div class="pp-trow ${rel === active ? 'on' : ''}" style="--d:${depth}" data-act="ppFile" data-path="${esc(rel)}" title="${esc(rel)}">${icon('file')}<span class="ellipsis">${esc(e.name)}</span></div>`
    const expanded = open.has(rel)
    const kids = expanded ? await treeHtml(p, rel, depth + 1, open, active) : ''
    return `<div class="pp-trow dir ${expanded ? 'open' : ''} ${e.heavy ? 'heavy' : ''}" style="--d:${depth}" data-act="ppTreeDir" data-path="${esc(rel)}">${icon('right')}${icon('folder')}<span class="ellipsis">${esc(e.name)}</span></div>${kids}`
  }))
  return rows.join('')
}

async function renderTree(p) {
  const el = $('#pptree')
  const active = state.ui.fileOpen?.[p.path]
  if (!el || !isFull() || !active) return
  if (!treeOpen.has(p.path)) treeOpen.set(p.path, new Set())
  const open = treeOpen.get(p.path)
  if (treeSeed.get(p.path) !== active) {
    active.split('/').slice(0, -1).forEach((_, i, parts) => open.add(parts.slice(0, i + 1).join('/')))
    treeSeed.set(p.path, active)
  }
  const html = `<div class="pp-tree-head">${icon('folder')}<b class="ellipsis">${esc(p.name)}</b><button class="btn sm icon" data-act="ppTreeRefresh" title="Refresh">${icon('refresh')}</button></div>${await treeHtml(p, '', 0, open, active)}`
  if (el.isConnected) el.innerHTML = html
}

async function fileView(p, rel, body, crumbHtml) {
  const main = fileMain(body)
  main.innerHTML = crumbHtml + loading()
  renderTree(p)
  const f = await api(`/api/fs/read?project=${encodeURIComponent(p.path)}&path=${encodeURIComponent(rel)}`).catch(e => ({ error: e.message }))
  if (current !== p.path || state.ui.panelTab !== 'files' || state.ui.fileOpen?.[p.path] !== rel || !main.isConnected) return
  const acts = `<span class="pp-fileacts">${f.content != null ? `${wrapBtn()}<button class="btn sm" data-act="ppAskFile" data-path="${esc(rel)}">${icon('sparkles')}<span class="hide-sm">Ask AI</span></button><button class="btn sm primary" id="ppsave" disabled>${icon('save')}Save</button>` : ''}${fullBtn()}</span>`
  const bar = `<div class="row pp-filebar"><button class="btn sm pp-back" data-act="ppFileClose">${icon('left')}Back</button>${crumbHtml}${f.size != null ? `<span class="chip">${bytes(f.size)}</span><span class="chip">${ago(f.mtime)}</span>` : ''}<span class="sp" style="flex:1"></span>${acts}</div>`
  const show = html => {
    main.innerHTML = bar + html
    syncFullBtns($('#ppanel'))
    placeActs()
  }
  if (f.error) return show(empty('alert', f.error))
  if (f.image) return show(`<div class="pp-image"><img src="/api/fs/raw?project=${encodeURIComponent(p.path)}&path=${encodeURIComponent(rel)}" alt="${esc(rel)}"></div>`)
  if (f.binary || f.tooLarge) return show(empty('file', f.binary ? 'Binary file' : 'File too large'))
  main.innerHTML = bar + '<div class="pp-editor"></div>'
  const save = $('#ppsave', main)
  const ask = $('[data-act="ppAskFile"]', main)
  fileEditor = createEditor($('.pp-editor', main), {
    value: f.content,
    path: rel,
    onSelect: sel => {
      ask.innerHTML = `${icon('sparkles')}<span class="hide-sm">Ask AI${sel ? ` · L${sel.from}${sel.to > sel.from ? `-${sel.to}` : ''}` : ''}</span>`
    }
  })
  bindWrap($('[data-wrap]', main), fileEditor, rel)
  syncFullBtns($('#ppanel'))
  placeActs()
  const ta = fileEditor.input
  let original = f.content
  ta.addEventListener('input', () => {
    save.disabled = ta.value === original
  })
  ta.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault()
      save.click()
    }
  })
  save.onclick = async () => {
    save.disabled = true
    const out = await run(api('/api/fs/write', { method: 'PUT', body: { project: p.path, path: rel, content: ta.value } }), 'Saved').catch(() => null)
    if (out) original = ta.value
    save.disabled = ta.value === original
  }
}

function onFullChange() {
  placeActs()
  const p = project()
  if (p && state.ui.panelTab === 'files') renderTree(p)
}

const fileDirty = () => {
  const save = $('#ppsave')
  return save?.isConnected && !save.disabled
}

const leaveFile = async () => !fileDirty() || confirmBox('Discard changes', 'You have unsaved changes.', 'Discard')

async function logsTab(p, body) {
  const procs = procsOf(p)
  if (!procs.length) return (body.innerHTML = empty('terminal', 'Nothing has run yet'))
  const sel = procs.find(x => x.id === state.ui.panelProc) || procs[0]
  state.ui.panelProc = sel.id
  const running = sel.status === 'running'
  if (!running) markRead(sel.id)
  body.innerHTML = `<div class="chips" style="margin-bottom:8px">${procs.slice(0, 10).map(x => `<button class="chip ${x.id === sel.id ? 'on' : ''}" data-act="ppShowLog" data-proc="${x.id}">${x.status === 'running' ? '<span class="live-dot"></span>' : ''}${esc(x.label)} · ${esc(x.status)}</button>`).join('')}</div>
    <div class="row" style="gap:6px;margin-bottom:8px">
      <span class="small muted mono ellipsis" style="flex:1">${esc(sel.cmd)}</span>
      ${sel.urls.map(u => `<a class="chip on" href="${esc(u)}" target="_blank" rel="noopener">${icon('globe')}${esc(u.replace(/^https?:\/\//, ''))}</a>`).join('')}
      ${running ? `${sel.interactive ? `<button class="btn sm" data-act="ppInput" data-proc="${sel.id}" data-text="r">r</button><button class="btn sm" data-act="ppInput" data-proc="${sel.id}" data-text="R">R</button>` : ''}<button class="btn sm danger" data-act="ppStop" data-proc="${sel.id}">${icon('stop')}Stop</button>` : `<button class="btn sm" data-act="ppStart" data-cmd="${esc(sel.commandId)}">${icon('refresh')}Run again</button><button class="btn sm icon" data-act="ppProcDel" data-proc="${sel.id}" title="Clear">${icon('trash')}</button>`}
    </div>
    <pre class="term" id="term" data-proc="${sel.id}">…</pre>
    ${running ? `<form class="row" id="ppstdin" style="gap:6px;margin-top:8px"><input class="input mono" placeholder="Send input" autocomplete="off"><button class="btn sm">${icon('send')}</button></form>` : ''}`
  const out = await api(`/api/procs/${sel.id}`).catch(() => null)
  const term = $('#term', body)
  if (!term || !out) return
  term.textContent = out.log.join('\n')
  term.scrollTop = term.scrollHeight
  $('#ppstdin', body)?.addEventListener('submit', async e => {
    e.preventDefault()
    const input = $('input', e.target)
    await run(api(`/api/procs/${sel.id}/input`, { method: 'POST', body: { text: `${input.value}\n` } }))
    input.value = ''
  })
}

const runChipClass = r => ACTIVE.has(r.status) ? 'on' : r.status === 'done' ? 'ok' : r.status === 'failed' ? 'bad' : ''

const runItemHtml = r => `<a class="item" href="#" data-act="runOpen" data-id="${r.id}">${dot(r.agent)}<span class="ellipsis" style="flex:1">${esc(r.title)}</span>${r.cost ? `<span class="small muted">${usd(r.cost)}</span>` : ''}<span class="chip ${runChipClass(r)}">${esc(r.status)}</span></a>`

function projectRunsHtml(p) {
  const runs = allRuns().filter(r => r.project === p.path).slice(0, 12)
  return runs.length ? `<div class="list">${runs.map(runItemHtml).join('')}</div>` : '<div class="small muted">No runs yet</div>'
}

function activeRunsHtml() {
  const runs = allRuns().filter(r => ACTIVE.has(r.status))
  return runs.length ? `<div class="list">${runs.map(runItemHtml).join('')}</div>` : '<div class="small muted">None</div>'
}

async function aiTab(p, body) {
  const opts = await api('/api/runs/options').catch(() => null)
  const sessions = (await api('/api/sessions').catch(() => [])).filter(s => s.project && s.project.replace(/^\/Users\/[^/]+/, '~') === p.path).slice(0, 8)
  if (current !== p.path || state.ui.panelTab !== 'ai') return
  const agent = projectAgent(p.path)
  const saved = agentPrefs(p.path, agent)
  const providers = opts?.providers.filter(x => x.agent === agent) || []
  const provider = providers.find(x => x.id === saved.providerId) || providers.find(x => !x.local) || providers[0]
  const models = provider?.models || []
  const permission = opts?.permissions[agent]?.includes(saved.permission) ? saved.permission : 'auto'
  body.innerHTML = `<form id="ppai" class="col" style="gap:8px">
      <textarea class="pp-prompt" rows="5" placeholder="What should the agent do in ${esc(p.name)}?">${esc(state.ui.ppDraft?.[p.path] || '')}</textarea>
      ${attachList()}
      <div class="pp-aiopts">
        <select name="agent">${['claude', 'codex'].map(a => `<option value="${a}" ${a === agent ? 'selected' : ''}>${esc(agentName(a))}</option>`).join('')}</select>
        ${providers.length > 1 ? `<select name="providerId" title="Provider">${providers.map(x => `<option value="${esc(x.id)}" ${x.id === provider?.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : ''}
        <input class="input mono" name="model" list="ppmodels" value="${esc(saved.model || '')}" placeholder="${esc(opts?.defaults[agent] || 'Model')}"><datalist id="ppmodels">${models.map(m => `<option value="${esc(m)}">`).join('')}</datalist>
        <select name="permission" title="Permission">${(opts?.permissions[agent] || ['auto']).map(x => `<option value="${x}" ${x === permission ? 'selected' : ''}>${esc(PERM_LABELS[agent][x])}</option>`).join('')}</select>
        <label class="pp-think" title="Think level">${icon('sparkles')}${effortSelect(opts, agent, saved.effort || '', 'name="effort"')}</label>
      </div>
      <div class="row" style="gap:8px">
        <label class="small row" style="gap:6px"><input type="checkbox" name="worktree">${icon('branch')}Worktree</label>
        <span class="sp" style="flex:1"></span>
        ${attachButton()}
        <button type="button" class="btn sm" data-act="ppMore">${icon('settings')}More</button>
        <button class="btn sm primary">${icon('play')}Start</button>
      </div>
    </form>
    <div class="pp-section"><div class="pp-title">Runs</div><div id="pprunlist">${projectRunsHtml(p)}</div></div>
    ${sessions.length ? `<div class="pp-section"><div class="pp-title">Sessions</div><div class="list">${sessions.map(s => `
      <div class="item" data-act="continueSession" data-agent="${s.agent}" data-id="${esc(s.file || '')}" data-sid="${esc(s.session || '')}" data-project="${esc(p.path)}">${dot(s.agent)}<span class="ellipsis" style="flex:1">${esc(s.title || s.firstPrompt || 'Session')}</span><span class="small muted">${ago(s.end)}</span>${icon('play', 'muted')}</div>`).join('')}</div></div>` : ''}`
  const form = $('#ppai', body)
  const ta = $('textarea', form)
  if (!aiFiles.has(p.path)) aiFiles.set(p.path, [])
  const files = bindAttach({ button: $('.attach-btn', form), list: $('.attach-list', form), field: ta, items: aiFiles.get(p.path) })
  ta.addEventListener('input', () => {
    state.ui.ppDraft = { ...state.ui.ppDraft, [p.path]: ta.value }
  })
  ta.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') form.requestSubmit()
  })
  const choice = () => ({ agent: form.agent.value, providerId: form.providerId?.value || provider?.id || '', model: form.model.value.trim(), permission: form.permission.value, effort: form.effort.value })
  form.addEventListener('change', e => {
    if (e.target.name === 'agent') {
      saveAiPrefs(p.path, [agentPrefs(p.path, form.agent.value)])
      return aiTab(p, body)
    }
    if (!['providerId', 'model', 'permission', 'effort'].includes(e.target.name)) return
    if (e.target.name === 'providerId') form.model.value = ''
    saveAiPrefs(p.path, [choice()])
    if (e.target.name === 'providerId') aiTab(p, body)
  })
  form.addEventListener('submit', async e => {
    e.preventDefault()
    if (files.busy()) return toast('Still uploading', 'bad')
    const body = { project: p.path, prompt: ta.value, attachments: files.paths(), worktree: form.worktree.checked, agents: [choice()] }
    const out = await run(api('/api/runs', { method: 'POST', body }), 'Agent started').catch(() => null)
    if (!out) return
    state.ui.ppDraft = { ...state.ui.ppDraft, [p.path]: '' }
    files.clear()
    ta.value = ''
    renderBody(p)
    openRunDrawer(out[0].id)
  })
  ta.focus()
}

async function tasksTab(p, body) {
  body.innerHTML = busyBox('Loading')
  const [projects, tracker] = await Promise.all([api('/api/projects'), api('/api/tracker')])
  if (current !== p.path || state.ui.panelTab !== 'tasks') return
  const info = projects.find(x => x.path === p.path)
  const tasks = info?.tasks
  const docs = (info?.followups || []).filter(f => !f.done)
  const follow = tracker.followups.filter(f => f.project.replace(/^\/Users\/[^/]+/, '~') === p.path && !f.done)
  const row = (item, toggle, play) => `<div class="check ${item.done ? 'done' : ''}" ${toggle}>${icon(item.done ? 'checkbox' : 'square')}<span style="flex:1">${esc(item.text)}</span>${item.doc ? `<span class="chip" title="${esc(item.file)}">${icon('file')}${esc(item.doc)}</span>` : ''}${item.done ? '' : `<button class="btn sm icon play" ${play} title="Run agent">${icon('play')}</button>`}</div>`
  body.innerHTML = `
    <div class="pp-section"><div class="pp-title">${tasks ? `${esc(tasks.file.split('/').pop())} · ${tasks.done}/${tasks.total}` : 'Tasks'}</div>
      ${tasks?.items.length ? tasks.items.map(t => row(t, `data-act="ppTask" data-line="${t.line}" data-done="${t.done}"`, `data-act="runTask" data-project="${esc(p.path)}" data-text="${esc(t.text)}"`)).join('') : '<div class="small muted">No TASKS.md checklist</div>'}</div>
    <div class="pp-section"><div class="pp-title">Open follow-ups</div>
      ${follow.length || docs.length ? [...docs.map(f => row(f, `data-act="ppDocFollow" data-file="${esc(f.file)}" data-line="${f.line}"`, `data-act="runFollowup" data-project="${esc(p.path)}" data-file="${esc(f.file)}" data-text="${esc(f.text)}"`)), ...follow.map(f => row(f, `data-act="ppFollow" data-file="${esc(f.file)}" data-line="${f.line}"`, `data-act="runFollowup" data-project="${esc(p.path)}" data-file="${esc(f.file)}" data-text="${esc(f.text)}"`))].join('') : '<div class="small muted">All caught up</div>'}</div>`
}

const tile = (ic, n, label, hot) => `<div class="st-tile ${hot ? 'hot' : ''}">${icon(ic)}<b>${n}</b><span>${label}</span></div>`
const docRow = f => `<div class="item" data-act="ppRead" data-path="${esc(f.path)}">${icon('file', 'muted')}<span class="ellipsis" style="flex:1">${esc(f.title || f.name)}</span><span class="small muted">${ago(f.mtime)}</span></div>`

function notesHtml(notes) {
  if (!notes.length) return '<div class="small muted">No notes yet</div>'
  const groups = Object.groupBy(notes, n => n.group || '')
  return Object.entries(groups).sort(([a], [b]) => a.localeCompare(b)).map(([g, list]) => `${g ? `<div class="st-group">${icon('folder')}${esc(g.replace(/[-_]+/g, ' '))}<span class="muted">${list.length}</span></div>` : ''}<div class="list">${list.map(docRow).join('')}</div>`).join('')
}

async function studyTab(p, body) {
  const reading = state.ui.studyRead?.[p.path]
  if (reading) return readerView(p, reading, body)
  if (!body.querySelector('.study')) body.innerHTML = busyBox('Loading')
  const s = await api(`/api/study?project=${encodeURIComponent(p.path)}`).catch(e => ({ error: e.message }))
  if (current !== p.path || state.ui.panelTab !== 'study') return
  if (s.error) return (body.innerHTML = empty('alert', s.error))
  const pct = s.plan.total ? Math.round((s.plan.done / s.plan.total) * 100) : 0
  body.innerHTML = `<div class="study">
    <div class="st-hero">
      <div class="col" style="flex:1;min-width:0"><b class="st-topic ellipsis">${esc(s.topic)}</b>${s.goal ? `<span class="small muted ellipsis">${esc(s.goal)}</span>` : ''}</div>
      <div class="st-ring" style="--p:${pct}" title="Study plan ${s.plan.done}/${s.plan.total}"><span>${pct}%</span></div>
    </div>
    <div class="st-tiles">
      ${tile('in', s.inbox.length, 'Inbox', s.inbox.length > 1)}${tile('archive', s.sources.length, 'Sources')}${tile('book', s.notes.length, 'Notes')}
      ${tile('layers', s.flashcards, 'Cards')}${tile('alert', s.questions.open, 'Open Qs')}${tile('list', s.terms, 'Terms')}
    </div>
    <div class="st-actions">${STUDY_ACTIONS.map(([id, ic, label]) => `<button class="btn sm" data-act="ppStudyAct" data-id="${id}">${icon(ic)}${label}</button>`).join('')}</div>
    <div class="pp-section"><div class="pp-title">Map</div>${s.index ? `<div class="st-index md">${md(s.index)}</div>` : '<div class="small muted">No INDEX.md</div>'}<div class="row" style="gap:6px;margin-top:6px"><button class="btn sm" data-act="ppRead" data-path="INDEX.md">${icon('eye')}Open</button><button class="btn sm" data-act="ppRead" data-path="glossary.md">${icon('list')}Glossary</button><button class="btn sm" data-act="ppRead" data-path="study/flashcards.md">${icon('layers')}Cards</button><button class="btn sm" data-act="ppRead" data-path="study/questions.md">${icon('alert')}Questions</button></div></div>
    <div class="pp-section"><div class="pp-title">Notes</div>${notesHtml(s.notes)}</div>
    <div class="pp-section"><div class="pp-title">Sources</div>${s.sources.length ? `<div class="list">${s.sources.slice(0, 30).map(docRow).join('')}</div>` : '<div class="small muted">No sources yet</div>'}</div>
    <div class="pp-section"><div class="pp-title">Inbox</div>${s.inbox.length ? `<div class="list">${s.inbox.map(f => `<div class="item" data-act="${/\.(md|txt|markdown)$/i.test(f.name) ? 'ppRead' : 'ppStudyFile'}" data-path="${esc(f.path)}">${icon('file', 'muted')}<span class="ellipsis mono" style="flex:1">${esc(f.name)}</span><span class="small muted">${bytes(f.size)}</span></div>`).join('')}</div>` : '<div class="small muted">Empty, drop files in inbox/</div>'}</div>
    <div class="pp-section"><div class="pp-title">Runs</div><div id="pprunlist">${projectRunsHtml(p)}</div></div>
  </div>`
}

async function readerView(p, rel, body) {
  body.innerHTML = busyBox('Loading')
  const f = await api(`/api/fs/read?project=${encodeURIComponent(p.path)}&path=${encodeURIComponent(rel)}`).catch(e => ({ error: e.message }))
  if (current !== p.path || state.ui.panelTab !== 'study') return
  const bar = `<div class="row st-bar"><button class="btn sm" data-act="ppReadClose">${icon('left')}Back</button><b class="ellipsis" style="flex:1">${esc(rel.split('/').pop())}</b>${f.content != null ? `<button class="btn sm icon" data-act="ppAskFile" data-path="${esc(rel)}" title="Ask AI">${icon('sparkles')}</button><button class="btn sm icon" data-act="ppReadEdit" data-path="${esc(rel)}" title="Edit">${icon('code')}</button>` : ''}${fullBtn()}</div>`
  if (f.error) return (body.innerHTML = bar + empty('alert', f.error))
  if (f.content == null) return (body.innerHTML = bar + empty('file', 'Cannot show this file'))
  body.innerHTML = bar + `<article class="reader md">${md(f.content)}</article>`
}

async function startStudyRun(p, prompt) {
  const out = await run(api('/api/runs', { method: 'POST', body: { project: p.path, prompt, agents: [projectPrefs(p.path)] } }), 'Agent started').catch(() => null)
  if (!out) return
  renderBody(p)
  openRunDrawer(out[0].id)
}

on('ppStudyAct', el => {
  const p = project()
  const a = STUDY_ACTIONS.find(x => x[0] === el.dataset.id)
  if (p && a) startStudyRun(p, a[3])
})
on('ppRead', el => {
  const p = project()
  if (!p) return
  state.ui.studyRead = { ...state.ui.studyRead, [p.path]: el.dataset.path }
  renderBody(p)
})
on('ppReadClose', () => {
  const p = project()
  if (!p) return
  state.ui.studyRead = { ...state.ui.studyRead, [p.path]: null }
  $('#ppanel')?.classList.remove('full')
  renderBody(p)
})
const openInFiles = (p, rel) => {
  state.ui.fileOpen = { ...state.ui.fileOpen, [p.path]: rel }
  state.ui.filesPath = { ...state.ui.filesPath, [p.path]: rel.split('/').slice(0, -1).join('/') }
  state.ui.panelTab = 'files'
  $$('.pp-tabs .tab').forEach(t => t.classList.toggle('on', t.dataset.tab === 'files'))
  renderBody(p)
}
on('ppReadEdit', el => {
  const p = project()
  if (p) openInFiles(p, el.dataset.path)
})
on('ppStudyFile', el => {
  const p = project()
  if (p) openInFiles(p, el.dataset.path)
})

function renderBody(p) {
  const body = $('#ppbody')
  if (!body) return
  const slot = $('#ppheadacts')
  if (slot) slot.innerHTML = ''
  placeActs()
  syncFullBtns($('#ppanel'))
  const tab = state.ui.panelTab
  if (tab === 'run') {
    body.innerHTML = runTab(p)
    bindRun(p, body)
    if (p.commands.some(c => c.device) && !devicesCache) loadDevices(p)
  }
  if (tab === 'study') studyTab(p, body)
  if (tab === 'files') filesTab(p, body)
  if (tab === 'logs') logsTab(p, body)
  if (tab === 'ai') aiTab(p, body)
  if (tab === 'tasks') tasksTab(p, body)
  if (tab === 'disk') diskTab(p, body)
  if (tab === 'git') gitTab(p, body)
}

async function loadDevices(p) {
  devicesCache = await api('/api/flutter/devices').catch(() => [])
  state.ui.flutterDevice ||= (devicesCache.find(d => d.platform === 'darwin') || devicesCache.find(d => /web/.test(d.platform)) || devicesCache[0])?.id || null
  if (current === p.path && state.ui.panelTab === 'run') renderBody(p)
}

function bindRun(p, body) {
  const cmdOf = id => p.commands.find(c => c.id === id)
  $$('[data-web]', body).forEach(input => input.addEventListener('change', () => {
    const port = Number(input.value)
    const c = cmdOf(input.dataset.web)
    if (!c) return
    if (Number.isInteger(port) && port >= 1 && port <= 65535) saveWebPref(p, c, { port })
    else input.value = webPref(p, c).port
  }))
  $$('[data-weblan]', body).forEach(box => box.addEventListener('change', () => {
    const c = cmdOf(box.dataset.weblan)
    if (!c) return
    saveWebPref(p, c, { lan: box.checked })
    box.closest('.pp-lan').classList.toggle('on', box.checked)
  }))
  $$('.pp-device', body).forEach(s => s.addEventListener('change', () => {
    state.ui.flutterDevice = s.value
  }))
  $('#ppaddcmd', body)?.addEventListener('submit', async e => {
    e.preventDefault()
    const f = e.target
    const out = await run(api('/api/workspace/command', { method: 'POST', body: { project: p.path, label: f.label.value, cmd: f.cmd.value, long: f.long.checked } }), 'Command added').catch(() => null)
    if (out) refresh()
  })
}

let reloadFn = null
const refresh = () => reloadFn?.()

const GIT_STATE = { M: ['', 'M', 'Modified'], A: ['ok', 'A', 'Added'], D: ['bad', 'D', 'Deleted'], R: ['on', 'R', 'Renamed'], C: ['on', 'C', 'Copied'], T: ['', 'T', 'Type changed'], U: ['bad', 'U', 'Conflict'], '?': ['ok', 'N', 'New file'] }

function gitFile(f, staged) {
  const code = staged ? f.index : f.tree
  const [cls, letter, title] = GIT_STATE[code] || ['', code, code]
  const sel = state.ui.gitDiff?.path === f.path && Boolean(state.ui.gitDiff?.staged) === staged
  return `<div class="item gfile ${sel ? 'on' : ''}" data-act="ppGitDiff" data-path="${esc(f.path)}" data-staged="${staged ? 1 : 0}">
    <span class="chip ${cls}" title="${title}" style="min-width:24px;justify-content:center">${letter}</span>
    <span class="mono ellipsis" style="flex:1" title="${esc(f.from ? `${f.from} → ${f.path}` : f.path)}">${esc(f.path)}</span>
    ${f.conflict ? `<button class="btn sm play warn" data-act="ppResolve" data-path="${esc(f.path)}" title="Resolve conflict">${icon('merge')}Resolve</button>` : staged ? `<button class="btn sm icon play" data-act="ppGit" data-op="unstage" data-path="${esc(f.path)}" title="Unstage">−</button>`
      : `<button class="btn sm icon play danger" data-act="ppGit" data-op="discard" data-path="${esc(f.path)}" title="Discard changes">${icon('restore')}</button><button class="btn sm icon play" data-act="ppGit" data-op="stage" data-path="${esc(f.path)}" title="Stage">+</button>`}
  </div>`
}

function diffHtml(text) {
  if (!text) return '<div class="small muted">No changes</div>'
  return `<pre class="diff">${text.split('\n').map(l => {
    const cls = l.startsWith('+++') || l.startsWith('---') || l.startsWith('diff ') || l.startsWith('index ') ? 'dh' : l.startsWith('+') ? 'da' : l.startsWith('-') ? 'dd' : l.startsWith('@@') ? 'dc' : ''
    return `<span class="${cls}">${esc(l) || ' '}</span>`
  }).join('')}</pre>`
}

function gitInitHtml(g) {
  return `<div class="git-init">
    <div class="git-init-hero">${icon('branch')}<b>No git repository</b>${g.parent ? `<span class="chip warn" title="This folder is inside another repository">${icon('alert')}Inside ${esc(g.parent)}</span>` : ''}</div>
    <form id="ppgitinit" class="col" style="gap:10px">
      <label class="git-field">${icon('branch', 'muted')}<input class="input mono" name="branch" value="main" placeholder="Branch" autocomplete="off"></label>
      <label class="git-field">${icon('globe', 'muted')}<input class="input mono" name="url" placeholder="Remote URL (optional)" autocomplete="off"></label>
      <label class="row small" style="gap:8px"><input type="checkbox" name="commit" ${g.files ? 'checked' : ''}>${icon('check')}First commit with all files</label>
      <button class="btn primary">${icon('plus')}Initialize</button>
    </form>
  </div>`
}

function remotesModal(p, g) {
  const m = modal('Remotes', `
    <div class="list" id="remlist">${g.remotes.map(r => `<div class="item" style="cursor:default">${icon('globe')}<div class="col" style="flex:1;min-width:0"><b>${esc(r)}</b><span class="small muted mono ellipsis">${esc(g.remoteUrls?.[r] || '')}</span></div><button class="btn sm icon" data-act="ppRemoteEdit" data-name="${esc(r)}" data-url="${esc(g.remoteUrls?.[r] || '')}" title="Change URL">${icon('code')}</button><button class="btn sm icon danger" data-act="ppRemoteDel" data-name="${esc(r)}" title="Remove">${icon('trash')}</button></div>`).join('') || '<div class="small muted">No remotes yet</div>'}</div>
    <form id="remadd" class="row" style="gap:6px;margin-top:12px">
      <input class="input" name="name" value="${g.remotes.includes('origin') ? '' : 'origin'}" placeholder="Name" style="width:100px" autocomplete="off">
      <input class="input mono" name="url" placeholder="https://github.com/you/repo.git" style="flex:1" autocomplete="off">
    </form>`, `<button class="btn primary" id="remok">${icon('plus')}Add</button>`)
  const form = $('#remadd', m)
  const add = async () => {
    const out = await run(api('/api/git/remote-add', { method: 'POST', body: { project: p.path, name: form.name.value, url: form.url.value } }), 'Remote added').catch(() => null)
    if (!out) return
    closeLayer()
    renderBody(p)
  }
  form.addEventListener('submit', e => {
    e.preventDefault()
    add()
  })
  $('#remok', m).addEventListener('click', add)
  setTimeout(() => form.url.focus(), 30)
}

async function gitTab(p, body) {
  if (!body.querySelector('.gitwrap')) body.innerHTML = busyBox('Loading')
  const g = await api(`/api/git?project=${encodeURIComponent(p.path)}`).catch(e => ({ error: e.message }))
  if (current !== p.path || state.ui.panelTab !== 'git') return
  if (g.error) return (body.innerHTML = empty('alert', g.error))
  if (!g.repo) {
    body.innerHTML = gitInitHtml(g)
    $('#ppgitinit', body).addEventListener('submit', async e => {
      e.preventDefault()
      const f = e.target
      const btn = $('button', f)
      const out = await gitBusy(btn, 'Initializing', () => run(api('/api/git/init', { method: 'POST', body: { project: p.path, branch: f.branch.value.trim(), url: f.url.value.trim(), commit: f.commit.checked } }), 'Repository created'))
      if (out) refresh()
    })
    return
  }
  lastGit = g
  const local = g.branches.filter(b => !b.remote)
  const remote = g.branches.filter(b => b.remote && !local.some(l => b.name.endsWith(`/${l.name}`)))
  const msg = state.ui.gitMsg?.[p.path] || ''
  const nothingStaged = !g.staged.length
  const diverged = g.ahead && g.behind
  const scroll = body.scrollTop
  body.innerHTML = `<div class="gitwrap">
    <div class="row" style="gap:6px;flex-wrap:wrap">
      <select id="gbranch" style="flex:1;min-width:140px;height:32px">
        ${g.branch ? '' : '<option selected>(detached)</option>'}
        <optgroup label="Local">${local.map(b => `<option value="${esc(b.name)}" ${b.current ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</optgroup>
        ${remote.length ? `<optgroup label="Remote">${remote.map(b => `<option value="${esc(b.name)}">${esc(b.name)}</option>`).join('')}</optgroup>` : ''}
      </select>
      <button class="btn sm icon" data-act="ppGitBranch" title="New branch">${icon('plus')}</button>
      ${g.branch && !g.op && g.branches.length > 1 ? `<button class="btn sm icon" data-act="ppGitMerge" title="Merge a branch into ${esc(g.branch)}">${icon('merge')}</button>` : ''}
      <button class="btn sm icon" data-act="ppDiffView" title="Diff viewer">${icon('diff')}</button>
      ${g.branch && local.length > 1 ? `<button class="btn sm icon" data-act="ppGitDelBranch" title="Delete a branch">${icon('trash')}</button>` : ''}
    </div>
    <div class="row" style="gap:6px;margin-top:8px;flex-wrap:wrap">
      ${g.upstream ? `<span class="chip" title="Upstream">${icon('link')}${esc(g.upstream)}</span>` : g.remotes.length ? '<span class="chip">no upstream</span>' : ''}
      <button class="btn sm ${g.remotes.length ? 'icon' : 'primary'}" data-act="ppGitRemotes" title="Remotes">${icon('globe')}${g.remotes.length ? '' : 'Add remote'}</button>
      ${g.ahead ? `<span class="chip on" title="Commits to push">↑${g.ahead}</span>` : ''}${g.behind ? `<span class="chip on" title="Commits to pull">↓${g.behind}</span>` : ''}
      <span class="sp" style="flex:1"></span>
      ${g.remotes.length ? `<button class="btn sm" data-act="ppGit" data-op="fetch" title="Fetch">${icon('refresh')}<span class="hide-sm">Fetch</span></button>
      <button class="btn sm" data-act="ppGit" data-op="pull" title="Pull, fast forward only">${icon('in')}Pull</button>
      ${diverged ? `<button class="btn sm warn" data-act="ppGit" data-op="pull-rebase" title="Rebase your commits on top">${icon('in')}Rebase</button>` : ''}
      <button class="btn sm ${g.ahead || !g.upstream ? 'primary' : ''}" data-act="ppGit" data-op="push" title="Push">${icon('out')}Push</button>` : ''}
    </div>
    ${g.op ? `<div class="pp-section git-op">
      <div class="row" style="gap:8px;flex-wrap:wrap">${icon('merge')}<b style="text-transform:capitalize">${esc(g.op.op)}</b><span class="small muted ellipsis" style="flex:1;min-width:120px">${esc(g.op.theirs)} → ${esc(g.op.ours)}</span>
        <span class="chip ${g.conflicts.length ? 'bad' : 'ok'}">${g.conflicts.length ? `${g.conflicts.length} conflict${g.conflicts.length === 1 ? '' : 's'}` : 'All resolved'}</span></div>
      ${g.conflicts.length ? `<div class="list" style="margin-top:8px">${g.conflicts.map(f => `<div class="item gfile" data-act="ppResolve" data-path="${esc(f.path)}"><span class="chip bad" style="min-width:24px;justify-content:center">U</span><span class="mono ellipsis" style="flex:1">${esc(f.path)}</span><span class="btn sm warn">${icon('merge')}Resolve</span></div>`).join('')}</div>` : ''}
      <div class="row" style="gap:6px;margin-top:8px;justify-content:flex-end"><button class="btn sm danger" data-act="ppMergeOp" data-op="abort">${icon('x')}Abort</button><button class="btn sm primary" data-act="ppMergeOp" data-op="continue" ${g.conflicts.length ? 'disabled' : ''}>${icon('check')}Continue</button></div>
    </div>` : ''}
    <div class="pp-section">
      <textarea id="gmsg" class="mono" rows="3" placeholder="Commit message">${esc(msg)}</textarea>
      <div class="row" style="gap:6px;margin-top:6px;flex-wrap:wrap">
        <button class="btn sm" data-act="ppGitAi" title="Write message with Claude Haiku">${icon('sparkles')}<span class="hide-sm">Write</span></button>
        <label class="small row" style="gap:5px"><input type="checkbox" id="gall" ${nothingStaged ? 'checked' : ''}>Stage all</label>
        <span class="sp" style="flex:1"></span>
        <button class="btn sm" data-act="ppGitCommit" data-push="0" ${g.files.length ? '' : 'disabled'}>${icon('check')}Commit</button>
        ${g.remotes.length ? `<button class="btn sm primary" data-act="ppGitCommit" data-push="1" ${g.files.length ? '' : 'disabled'}>${icon('out')}Commit &amp; push</button>` : ''}
      </div>
    </div>
    ${g.staged.length ? `<div class="pp-section"><div class="pp-title row">Staged · ${g.staged.length}<span class="sp" style="flex:1"></span><button class="btn sm" data-act="ppGit" data-op="unstage-all">Unstage all</button></div><div class="list">${g.staged.map(f => gitFile(f, true)).join('')}</div></div>` : ''}
    <div class="pp-section"><div class="pp-title row">Changes · ${g.changes.length}<span class="sp" style="flex:1"></span>${g.changes.length ? `<button class="btn sm" data-act="ppGit" data-op="stage-all">Stage all</button>` : ''}${g.changes.length ? `<button class="btn sm" data-act="ppGit" data-op="stash" title="Stash all changes">${icon('archive')}Stash</button>` : ''}</div>
      ${g.changes.length ? `<div class="list">${g.changes.map(f => gitFile(f, false)).join('')}</div>` : '<div class="small muted">Working tree clean</div>'}</div>
    ${g.stashes.length ? `<div class="pp-section"><div class="pp-title row">Stash · ${g.stashes.length}<span class="sp" style="flex:1"></span><button class="btn sm" data-act="ppGit" data-op="unstash">${icon('restore')}Pop latest</button></div>${g.stashes.slice(0, 5).map(s => `<div class="small muted ellipsis">${esc(s.ref)} · ${esc(s.subject)}</div>`).join('')}</div>` : ''}
    <div id="gdiff"></div>
    <div class="pp-section"><div class="pp-title row">History<span class="sp" style="flex:1"></span>${g.log.length ? `<button class="btn sm" data-act="ppDiffView">${icon('diff')}Browse</button>` : ''}</div><div class="list">${g.log.map(c => `
      <div class="item" style="align-items:flex-start" title="${esc(c.hash)}" data-act="ppDiffView" data-to="${esc(c.hash)}">
        <span class="mono small muted">${esc(c.short)}</span>
        <div class="col" style="flex:1;min-width:0"><span class="ellipsis">${esc(c.subject)}</span><span class="small muted">${esc(c.author)} · ${ago(c.time)}</span></div>
        <div class="chips" style="justify-content:flex-end">${c.refs.slice(0, 3).map(r => `<span class="chip ${r.startsWith('HEAD') ? 'on' : ''}">${esc(r.replace('HEAD -> ', ''))}</span>`).join('')}</div>
      </div>`).join('') || '<div class="small muted">No commits yet</div>'}</div></div>
  </div>`
  body.scrollTop = scroll
  const ta = $('#gmsg', body)
  ta.addEventListener('input', () => {
    state.ui.gitMsg = { ...state.ui.gitMsg, [p.path]: ta.value }
  })
  $('#gbranch', body).addEventListener('change', async e => {
    const out = await run(api('/api/git/checkout', { method: 'POST', body: { project: p.path, branch: e.target.value } }), `Switched to ${e.target.value}`).catch(() => null)
    state.ui.gitDiff = null
    gitTab(p, body)
    if (out) refresh()
  })
  const sel = state.ui.gitDiff
  if (sel && [...g.staged, ...g.changes].some(f => f.path === sel.path)) showDiff(p, sel.path, sel.staged)
}

async function showDiff(p, file, staged) {
  const el = document.getElementById('gdiff')
  if (!el) return
  el.innerHTML = `<div class="pp-section"><div class="pp-title row"><span class="mono ellipsis" style="text-transform:none;letter-spacing:0">${esc(file)}</span><span class="sp" style="flex:1"></span><button class="btn sm icon" data-act="ppDiffView" data-file="${esc(file)}" title="Open in diff viewer">${icon('expand')}</button><button class="btn sm icon" data-act="ppGitDiffClose" title="Close">${icon('x')}</button></div>${loading()}</div>`
  const d = await api(`/api/git/diff?project=${encodeURIComponent(p.path)}&path=${encodeURIComponent(file)}&staged=${staged ? 1 : 0}`).catch(e => ({ diff: '', error: e.message }))
  const box = el.querySelector('.pp-section')
  if (!box) return
  box.lastElementChild.outerHTML = d.error ? empty('alert', d.error) : diffHtml(d.diff)
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
}

async function diskTab(p, body) {
  body.innerHTML = busyBox('Measuring project')
  const d = await api(`/api/workspace/disk?project=${encodeURIComponent(p.path)}`).catch(e => ({ error: e.message }))
  if (current !== p.path || state.ui.panelTab !== 'disk') return
  if (d.error) return (body.innerHTML = empty('alert', d.error))
  body.innerHTML = `
    <div class="kpis" style="grid-template-columns:repeat(2,1fr)">
      <div class="tile"><div class="k">${icon('folder')}Project size</div><div class="v">${bytes(d.total)}</div></div>
      <div class="tile"><div class="k">${icon('broom')}Cleanable</div><div class="v">${bytes(d.cleanable)}</div></div>
    </div>
    <div class="pp-section"><div class="pp-title">Build caches and packages</div>
      ${d.items.length ? `<div class="list" id="ppclean">${d.items.map(i => `
        <label class="item ${i.safe ? '' : 'heavy'}" title="${i.tracked ? 'Tracked by git, kept' : !i.safe ? 'Not git ignored, check before removing' : ''}">
          <input type="checkbox" value="${esc(i.path)}" ${i.checked ? 'checked' : ''} ${i.tracked ? 'disabled' : ''}>
          <div class="col" style="flex:1;min-width:0"><span class="mono ellipsis">${esc(i.path)}</span><span class="small muted">${esc(i.label)}${i.kind === 'deps' ? ' · reinstall after' : ''}</span></div>
          <span class="chip ${i.tracked ? 'bad' : ''}">${i.tracked ? 'tracked' : esc(KIND[i.kind] || i.kind)}</span>
          <b class="small" style="min-width:64px;text-align:right">${bytes(i.size)}</b>
        </label>`).join('')}</div>
        <div class="row" style="margin-top:10px"><span class="small muted" id="ppcleansum"></span><span class="sp" style="flex:1"></span><button class="btn sm primary" id="ppcleanbtn">${icon('broom')}Clean</button></div>` : empty('check', 'Nothing to clean')}
    </div>
    <div class="pp-section"><div class="pp-title">Danger zone</div>
      <div class="pp-danger">${icon('trash')}<div class="col" style="flex:1;min-width:0"><b>Delete project folder</b><span class="small muted">${bytes(d.total)} · whole folder</span></div><button class="btn sm danger" data-act="ppDeleteFolder" data-size="${d.total}">${icon('trash')}Delete</button></div>
    </div>`
  const sum = () => {
    const picked = $$('#ppclean input:checked', body).map(i => d.items.find(x => x.path === i.value))
    $('#ppcleansum', body).textContent = picked.length ? `${picked.length} selected · ${bytes(picked.reduce((a, i) => a + i.size, 0))}` : 'Nothing selected'
    return picked
  }
  if (!d.items.length) return
  $('#ppclean', body).addEventListener('change', sum)
  sum()
  $('#ppcleanbtn', body).onclick = async () => {
    const picked = sum()
    if (!picked.length) return
    const deps = picked.some(i => i.kind === 'deps')
    if (!await confirmBox('Clean project', `Delete ${picked.length} folder${picked.length > 1 ? 's' : ''} (${bytes(picked.reduce((a, i) => a + i.size, 0))})?${deps ? ' Packages need a reinstall after.' : ''} This cannot be undone.`, 'Clean')) return
    const btn = $('#ppcleanbtn', body)
    if (btn) btn.disabled = true
    const out = await run(api('/api/workspace/clean', { method: 'POST', body: { project: p.path, paths: picked.map(i => i.path) } })).catch(() => null)
    if (out) out.errors.length ? out.errors.forEach(e => toast(e, 'bad')) : toast(`Freed ${bytes(out.freed)}`)
    diskTab(p, body)
  }
}

async function freeSpace(el) {
  el.innerHTML = busyBox('Scanning caches')
  const d = await api('/api/cleaner').catch(e => ({ error: e.message }))
  if (!el.isConnected) return
  if (d.error) return (el.innerHTML = empty('alert', d.error))
  const groups = Object.groupBy(d.targets, t => t.group)
  el.innerHTML = d.targets.length ? `${Object.entries(groups).map(([g, list]) => `
    <div class="pp-title" style="margin-top:10px">${esc(g)}</div>
    <div class="list">${list.map(t => `
      <label class="item">
        <input type="checkbox" value="${t.id}" ${t.risk === 'safe' ? 'checked' : ''}>
        ${icon(t.icon || 'archive')}
        <div class="col" style="flex:1;min-width:0"><span class="ellipsis">${esc(t.label)}</span>${t.note ? `<span class="small muted ellipsis">${esc(t.note)}</span>` : ''}</div>
        <span class="chip ${RISK[t.risk][0]}">${RISK[t.risk][1]}</span>
        <b class="small" style="min-width:64px;text-align:right">${bytes(t.size)}</b>
      </label>`).join('')}</div>`).join('')}
    <div class="row" style="margin-top:12px"><span class="small muted" id="fssum"></span><span class="sp" style="flex:1"></span><button class="btn sm" data-act="ppFreeScan">${icon('refresh')}</button><button class="btn sm primary" id="fsclean">${icon('broom')}Clean</button></div>` : empty('check', 'Already clean')
  const sum = () => {
    const picked = $$('input:checked', el).map(i => d.targets.find(t => t.id === i.value))
    const s = $('#fssum', el)
    if (s) s.textContent = picked.length ? `${picked.length} selected · ${bytes(picked.reduce((a, t) => a + t.size, 0))}` : 'Nothing selected'
    return picked
  }
  el.addEventListener('change', sum)
  sum()
  const btn = $('#fsclean', el)
  if (!btn) return
  btn.onclick = async () => {
    const picked = sum()
    if (!picked.length) return
    const risky = picked.filter(t => t.risk !== 'safe').map(t => t.label)
    if (!await confirmBox('Free up space', `Clean ${picked.length} item${picked.length > 1 ? 's' : ''} (${bytes(picked.reduce((a, t) => a + t.size, 0))})?${risky.length ? ` ${risky.join(', ')} cannot be restored.` : ''}`, 'Clean')) return
    el.innerHTML = busyBox('Cleaning')
    const out = await run(api('/api/cleaner', { method: 'POST', body: { ids: picked.map(t => t.id) } })).catch(() => null)
    if (out) {
      toast(`Freed ${bytes(out.freed)}`)
      out.results.filter(r => r.note).forEach(r => toast(`${r.id}: ${r.note}`, 'bad'))
    }
    freeSpace(el)
  }
}

function laptopPanel(panel) {
  const s = getSystem()
  const procs = allProcs().filter(x => x.status === 'running')
  const ext = allExternal()
  panel.innerHTML = `<div class="pp-head"><div class="laptop">${icon('laptop')}</div><div class="col" style="flex:1"><b style="font-size:15px">${esc(s?.name || 'My PC')}</b><span class="small muted">${esc(s?.os || '')}${s?.model ? ` · ${esc(s.model)}` : ''}</span></div><button class="btn icon" data-act="homeClose">${icon('x')}</button></div>
    <div class="pp-body">
      ${s ? `<div class="kpis" style="grid-template-columns:repeat(2,1fr)">
        <div class="tile"><div class="k">${icon('gauge')}CPU</div><div class="v">${s.load == null ? '–' : `${Math.round(s.load * 100)}%`}</div><div class="s">${s.cores} cores</div></div>
        <div class="tile"><div class="k">${icon('db')}RAM</div><div class="v">${Math.round(s.memUsed * 100)}%</div><div class="s">${bytes(s.memTotal)}</div></div>
        ${s.disk ? `<div class="tile"><div class="k">${icon('archive')}Disk free</div><div class="v">${bytes(s.disk.free)}</div><div class="s">of ${bytes(s.disk.total)}</div></div>` : ''}
        ${s.battery ? `<div class="tile"><div class="k">${icon('zap')}Battery</div><div class="v">${Math.round(s.battery.pct * 100)}%</div><div class="s">${s.battery.charging ? 'charging' : 'on battery'}</div></div>` : ''}
      </div>` : ''}
      <div class="pp-section"><div class="pp-title">Running servers</div>${ext.map(x => extRow(x, true)).join('')}${procs.length || ext.length ? procs.map(x => `<div class="pp-cmd running"><div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(x.name)} · ${esc(x.label)}</b>${x.urls[0] ? `<a class="small" href="${esc(x.urls[0])}" target="_blank" rel="noopener">${esc(x.urls[0])}</a>` : ''}</div><button class="btn sm danger" data-act="ppStop" data-proc="${x.id}">${icon('stop')}</button></div>`).join('') : '<div class="small muted">None</div>'}</div>
      <div class="pp-section"><div class="pp-title">Agents working</div><div id="ppagents">${activeRunsHtml()}</div></div>
      <div class="pp-section"><div class="pp-title">Projects on this PC</div><div id="autoscan"><button class="btn sm primary" data-act="ppAutoScan">${icon('search')}Auto scan</button></div></div>
      <div class="pp-section"><div class="pp-title">Free up space</div><div id="freespace"><button class="btn sm primary" data-act="ppFreeScan">${icon('broom')}Scan caches and temp files</button></div></div>
      <div class="pp-section row" style="gap:8px"><button class="btn sm primary" data-act="runNew">${icon('play')}New run</button><button class="btn sm" data-act="homeAdd">${icon('plus')}Add project</button></div>
    </div>`
}

export function renderPanel(panel, p, { reload, soft = false } = {}) {
  reloadFn = reload
  panel.dataset.project = p?.path || ''
  if (!panel.fullBound) {
    panel.addEventListener('fullchange', onFullChange)
    panel.fullBound = true
  }
  if (!p) {
    current = null
    return laptopPanel(panel)
  }
  state.ui.panelTab ||= 'run'
  if (current !== p.path) panel.classList.remove('full')
  const tabs = tabsFor(p).map(t => t[0])
  if (!tabs.includes(state.ui.panelTab)) state.ui.panelTab = tabs[0]
  const same = current === p.path && $('#ppbody', panel)
  current = p.path
  if (soft && same) return softRender(panel, p)
  panel.innerHTML = `${header(p)}<div class="pp-body" id="ppbody"></div>`
  renderBody(p)
}

const editing = body => {
  const el = document.activeElement
  return (body.contains(el) && el.matches('input, textarea, select')) || $$('#ppaddcmd .input', body).some(i => i.value)
}

function softRender(panel, p) {
  $('.pp-sub', panel).outerHTML = subHtml(p)
  const body = $('#ppbody', panel)
  const studyIdle = state.ui.panelTab === 'study' && !state.ui.studyRead?.[p.path]
  if ((!['run', 'git'].includes(state.ui.panelTab) && !studyIdle) || editing(body)) return
  const scroll = body.scrollTop
  renderBody(p)
  body.scrollTop = scroll
}

const project = () => hooks.getData()?.projects.find(x => x.path === current)

async function autoScan(el) {
  el.innerHTML = busyBox('Scanning your home folder')
  const r = await api('/api/workspace/scan').catch(e => ({ error: e.message }))
  if (!el.isConnected) return
  if (r.error) return (el.innerHTML = empty('alert', r.error))
  const fresh = r.found.filter(f => !f.known)
  const recent = Date.now() - 90 * 86400000
  if (!fresh.length) return (el.innerHTML = `<div class="small muted">${r.found.length} projects found, all already on the canvas</div><button class="btn sm" data-act="ppAutoScan" style="margin-top:8px">${icon('refresh')}Scan again</button>`)
  const groups = Object.groupBy(fresh, f => f.path.split('/').slice(0, -1).join('/') || '~')
  el.innerHTML = `
    <div class="row small" style="gap:8px;margin-bottom:6px">
      <span class="muted">${fresh.length} new · ${r.found.length - fresh.length} already added · ${r.dirs} folders in ${r.ms < 1000 ? `${r.ms} ms` : `${(r.ms / 1000).toFixed(1)}s`}${r.truncated ? ' · stopped early' : ''}</span>
      <span class="sp" style="flex:1"></span>
      <button class="btn sm" data-scanpick="recent">Recent</button><button class="btn sm" data-scanpick="all">All</button><button class="btn sm" data-scanpick="none">None</button>
    </div>
    <div class="scanlist">${Object.entries(groups).map(([g, list]) => `
      <div class="pp-title" style="margin:10px 0 4px">${esc(g)}</div>
      ${list.map(f => `<label class="item" title="${esc(f.path)}">
        <input type="checkbox" value="${esc(f.path)}" data-recent="${f.mtime > recent ? 1 : 0}" ${f.mtime > recent ? 'checked' : ''}>
        ${typeBadge(f.types[0], 'sm')}
        <div class="col" style="flex:1;min-width:0"><span class="ellipsis">${esc(f.name)}</span><span class="small muted ellipsis">${esc(f.types.join(' · '))}${f.git ? ' · git' : ''}${f.hidden ? ' · hidden' : ''}</span></div>
        <span class="small muted">${ago(f.mtime)}</span>
      </label>`).join('')}`).join('')}</div>
    <div class="row" style="margin-top:10px"><span class="small muted" id="scansum"></span><span class="sp" style="flex:1"></span><button class="btn sm primary" id="scanimport">${icon('download')}Import</button></div>`
  const sum = () => {
    const n = $$('.scanlist input:checked', el).length
    $('#scansum', el).textContent = n ? `${n} selected` : 'Nothing selected'
    $('#scanimport', el).disabled = !n
  }
  el.addEventListener('change', sum)
  el.querySelectorAll('[data-scanpick]').forEach(b => b.addEventListener('click', () => {
    $$('.scanlist input', el).forEach(i => {
      i.checked = b.dataset.scanpick === 'all' || (b.dataset.scanpick === 'recent' && i.dataset.recent === '1')
    })
    sum()
  }))
  sum()
  $('#scanimport', el).onclick = async () => {
    const paths = $$('.scanlist input:checked', el).map(i => i.value)
    const out = await run(api('/api/workspace/import', { method: 'POST', body: { paths } })).catch(() => null)
    if (!out) return
    out.failed.forEach(f => toast(f, 'bad'))
    toast(`Imported ${out.added.length} project${out.added.length === 1 ? '' : 's'}`)
    await refresh()
    autoScan(el)
  }
}

on('ppAutoScan', () => {
  const el = document.getElementById('autoscan')
  if (el) autoScan(el)
})

on('ppFreeScan', () => {
  const el = document.getElementById('freespace')
  if (el) freeSpace(el)
})

on('ppStopExt', async el => {
  if (!await confirmBox('Stop process', `Stop ${el.dataset.name} (pid ${el.dataset.pid})? It was started outside Agent Hub.`, 'Stop')) return
  await run(api('/api/listeners/stop', { method: 'POST', body: { pid: Number(el.dataset.pid) } }), 'Stopped')
})

async function gitBusy(el, label, fn) {
  const prev = el?.innerHTML
  if (el) {
    el.disabled = true
    el.innerHTML = `<span class="spin sm"></span>${label}`
  }
  const out = await fn().catch(() => null)
  if (el?.isConnected) {
    el.disabled = false
    el.innerHTML = prev
  }
  return out
}

let lastGit = null

on('ppGitRemotes', () => {
  const p = project()
  if (p && lastGit) remotesModal(p, lastGit)
})
on('ppRemoteDel', async el => {
  const p = project()
  if (!p || !await confirmBox('Remove remote', `Remove ${el.dataset.name}? Your commits stay, only the link is removed.`, 'Remove')) return
  const out = await run(api('/api/git/remote-remove', { method: 'POST', body: { project: p.path, name: el.dataset.name } }), 'Remote removed').catch(() => null)
  if (out) renderBody(p)
})
on('ppRemoteEdit', el => {
  const p = project()
  if (!p) return
  const m = modal(`Change ${el.dataset.name} URL`, `<input class="input mono" id="remurl" value="${esc(el.dataset.url)}" autocomplete="off">`, `<button class="btn primary" id="remsave">${icon('save')}Save</button>`)
  $('#remsave', m).addEventListener('click', async () => {
    const out = await run(api('/api/git/remote-url', { method: 'POST', body: { project: p.path, name: el.dataset.name, url: $('#remurl', m).value } }), 'URL updated').catch(() => null)
    if (!out) return
    closeLayer()
    renderBody(p)
  })
})

const GIT_DONE = { init: 'Repository created', stage: 'Staged', 'stage-all': 'All staged', unstage: 'Unstaged', 'unstage-all': 'All unstaged', discard: 'Changes discarded', fetch: 'Fetched', pull: 'Pulled', 'pull-rebase': 'Rebased', push: 'Pushed', stash: 'Stashed', unstash: 'Stash applied' }

on('ppGit', async el => {
  const p = project()
  const { op, path: file } = el.dataset
  if (op === 'discard' && !await confirmBox('Discard changes', `Throw away all changes in ${file}? This cannot be undone.`, 'Discard')) return
  if (op === 'pull-rebase' && !await confirmBox('Rebase', 'Replay your local commits on top of the remote branch? Uncommitted changes are stashed and put back.', 'Rebase')) return
  const out = await gitBusy(el, '', () => run(api(`/api/git/${op}`, { method: 'POST', body: { project: p.path, paths: file ? [file] : undefined } }), GIT_DONE[op]))
  if (out?.output && ['push', 'pull', 'fetch'].includes(op)) toast(out.output.split('\n').pop())
  if (op === 'discard' && state.ui.gitDiff?.path === file) state.ui.gitDiff = null
  renderBody(p)
  if (['init', 'pull', 'pull-rebase', 'unstash', 'discard'].includes(op)) refresh()
})
on('ppGitDiff', el => {
  const p = project()
  state.ui.gitDiff = { path: el.dataset.path, staged: el.dataset.staged === '1' }
  $$('.gfile').forEach(f => f.classList.toggle('on', f === el))
  showDiff(p, el.dataset.path, el.dataset.staged === '1')
})
on('ppGitDiffClose', () => {
  state.ui.gitDiff = null
  $$('.gfile').forEach(f => f.classList.remove('on'))
  const el = document.getElementById('gdiff')
  if (el) el.innerHTML = ''
})
on('ppCopyPath', async el => {
  const p = project()
  if (!p) return
  await navigator.clipboard.writeText(p.path).then(() => {
    el.innerHTML = icon('check')
    el.classList.add('done')
    setTimeout(() => {
      el.innerHTML = icon('copy')
      el.classList.remove('done')
    }, 1200)
  }, () => toast('Could not copy', 'bad'))
})
on('ppDiffView', el => {
  const p = project()
  if (!p) return
  openDiffView(p.path, { to: el.dataset.to || 'WORKTREE', file: el.dataset.file || null, name: p.name })
})
on('ppResolve', el => {
  const p = project()
  if (!p) return
  openResolver(p.path, el.dataset.path, { onDone: () => renderBody(p) })
})
on('ppMergeOp', async el => {
  const p = project()
  const op = el.dataset.op
  if (op === 'abort' && !await confirmBox('Abort', 'Stop and go back to how things were before? Your conflict fixes are lost.', 'Abort')) return
  const out = await gitBusy(el, '', () => run(api(`/api/git/merge/${op}`, { method: 'POST', body: { project: p.path } }), op === 'abort' ? 'Aborted' : 'Continued'))
  if (out?.state) toast(`Still ${out.state.op}, more steps left`)
  renderBody(p)
  refresh()
})
on('ppGitMerge', async () => {
  const p = project()
  const g = await api(`/api/git?project=${encodeURIComponent(p.path)}`)
  const others = g.branches.filter(b => !b.current && !(b.remote && g.branches.some(l => !l.remote && b.name.endsWith(`/${l.name}`) && l.current)))
  if (!others.length) return toast('No other branches', 'bad')
  const m = modal(`Merge into ${g.branch}`, `<div class="field"><label>${icon('branch')} From</label><select id="mbname">${others.map(b => `<option value="${esc(b.name)}">${esc(b.name)}</option>`).join('')}</select></div><label class="small row" style="gap:6px"><input type="checkbox" id="mbnoff">Always make a merge commit</label>`, `<button class="btn" id="mbpeek">${icon('diff')}Preview</button><button class="btn primary" id="ok">${icon('merge')}Merge</button>`)
  $('#mbpeek', m).onclick = async () => {
    const to = $('#mbname', m).value
    const base = await api(`/api/git/mergebase?project=${encodeURIComponent(p.path)}&a=${encodeURIComponent(g.branch)}&b=${encodeURIComponent(to)}`).catch(() => ({}))
    closeLayer()
    openDiffView(p.path, { from: base.hash || g.branch, to, name: p.name })
  }
  $('#ok', m).onclick = async () => {
    const out = await run(api('/api/git/merge/merge', { method: 'POST', body: { project: p.path, branch: $('#mbname', m).value, noff: $('#mbnoff', m).checked } })).catch(() => null)
    if (!out) return
    closeLayer()
    toast(out.conflicts ? 'Conflicts to resolve' : 'Merged', out.conflicts ? 'bad' : 'ok')
    renderBody(p)
    refresh()
  }
})
on('ppGitAi', async el => {
  const p = project()
  const out = await gitBusy(el, 'Writing', () => run(api('/api/git/message', { method: 'POST', body: { project: p.path } })))
  if (!out) return
  const ta = document.getElementById('gmsg')
  if (ta) ta.value = out.message
  state.ui.gitMsg = { ...state.ui.gitMsg, [p.path]: out.message }
})
on('ppGitCommit', async el => {
  const p = project()
  const message = document.getElementById('gmsg')?.value.trim()
  if (!message) return toast('Write a commit message', 'bad')
  const all = document.getElementById('gall')?.checked
  const done = await gitBusy(el, 'Committing', () => run(api('/api/git/commit', { method: 'POST', body: { project: p.path, message, all } }), 'Committed'))
  if (!done) return
  state.ui.gitMsg = { ...state.ui.gitMsg, [p.path]: '' }
  const ta = document.getElementById('gmsg')
  if (ta) ta.value = ''
  state.ui.gitDiff = null
  if (el.dataset.push === '1') {
    const pushed = await gitBusy(el, 'Pushing', () => run(api('/api/git/push', { method: 'POST', body: { project: p.path } }), 'Pushed'))
    if (pushed?.output) toast(pushed.output)
  }
  renderBody(p)
  refresh()
})
on('ppGitBranch', () => {
  const p = project()
  const m = modal('New branch', `<div class="field"><label>${icon('branch')} Name</label><input class="input mono" id="nbname" placeholder="feature/my-change" autocomplete="off"></div><div class="small muted">Starts from the current branch and switches to it. Your changes come along.</div>`, `<button class="btn primary" id="ok">${icon('plus')}Create</button>`)
  const input = $('#nbname', m)
  input.focus()
  input.addEventListener('keydown', e => e.key === 'Enter' && $('#ok', m).click())
  $('#ok', m).onclick = async () => {
    const name = input.value.trim()
    if (!name) return
    const out = await run(api('/api/git/branch', { method: 'POST', body: { project: p.path, name } }), `On ${name}`).catch(() => null)
    if (!out) return
    closeLayer()
    renderBody(p)
    refresh()
  }
})
on('ppGitDelBranch', async () => {
  const p = project()
  const g = await api(`/api/git?project=${encodeURIComponent(p.path)}`)
  const others = g.branches.filter(b => !b.remote && !b.current).map(b => b.name)
  if (!others.length) return toast('No other local branches', 'bad')
  const m = modal('Delete branch', `<div class="field"><label>${icon('branch')} Branch</label><select id="dbname">${others.map(n => `<option>${esc(n)}</option>`).join('')}</select></div><label class="small row" style="gap:6px"><input type="checkbox" id="dbforce">Delete even if not merged</label>`, `<button class="btn primary danger" id="ok">${icon('trash')}Delete</button>`)
  $('#ok', m).onclick = async () => {
    const out = await run(api('/api/git/delete-branch', { method: 'POST', body: { project: p.path, name: $('#dbname', m).value, force: $('#dbforce', m).checked } }), 'Branch deleted').catch(() => null)
    if (!out) return
    closeLayer()
    renderBody(p)
  }
})

on('ppTab', el => {
  state.ui.panelTab = el.dataset.tab
  $$('.pp-tabs .tab').forEach(t => t.classList.toggle('on', t === el))
  const p = project()
  if (p) renderBody(p)
})
on('ppStart', async el => {
  const p = project()
  const cmd = p?.commands.find(c => c.id === el.dataset.cmd)
  if (!cmd) return
  const web = cmd.web ? webPref(p, cmd) : {}
  const out = await run(api('/api/procs', { method: 'POST', body: { project: p.path, commandId: cmd.id, device: cmd.device ? state.ui.flutterDevice : null, port: web.port ?? null, lan: Boolean(web.lan) } }), `${cmd.label} started`).catch(() => null)
  if (!out) return
  state.ui.panelProc = out.id
  if (!cmd.long) {
    state.ui.panelTab = 'logs'
    $$('.pp-tabs .tab').forEach(t => t.classList.toggle('on', t.dataset.tab === 'logs'))
  }
  renderBody(p)
})
on('ppStop', el => run(api(`/api/procs/${el.dataset.proc}/stop`, { method: 'POST' }), 'Stopping'))
on('ppInput', el => run(api(`/api/procs/${el.dataset.proc}/input`, { method: 'POST', body: { text: el.dataset.text } }), el.dataset.text === 'r' ? 'Hot reload' : 'Hot restart'))
on('ppShowLog', el => {
  state.ui.panelProc = el.dataset.proc
  state.ui.panelTab = 'logs'
  $$('.pp-tabs .tab').forEach(t => t.classList.toggle('on', t.dataset.tab === 'logs'))
  const p = project()
  if (p) renderBody(p)
})
on('ppProcDel', async el => {
  await run(api(`/api/procs/${el.dataset.proc}`, { method: 'DELETE' }))
  state.ui.panelProc = null
  const p = project()
  if (p) renderBody(p)
})
on('ppDir', async el => {
  const p = project()
  if (!p || !await leaveFile()) return
  state.ui.filesPath = { ...state.ui.filesPath, [p.path]: el.dataset.path }
  state.ui.filesQ = { ...state.ui.filesQ, [p.path]: '' }
  const fq = document.getElementById('ppfq')
  if (fq) fq.value = ''
  state.ui.fileOpen = { ...state.ui.fileOpen, [p.path]: null }
  renderBody(p)
})
on('ppFile', async el => {
  const p = project()
  if (!p || state.ui.fileOpen?.[p.path] === el.dataset.path || !await leaveFile()) return
  state.ui.fileOpen = { ...state.ui.fileOpen, [p.path]: el.dataset.path }
  renderBody(p)
})
on('ppBackToFile', () => {
  const p = project()
  if (!p) return
  state.ui.panelTab = 'files'
  $$('.pp-tabs .tab').forEach(t => t.classList.toggle('on', t.dataset.tab === 'files'))
  renderBody(p)
})
on('ppFileClose', async () => {
  const p = project()
  if (!p || !await leaveFile()) return
  state.ui.fileOpen = { ...state.ui.fileOpen, [p.path]: null }
  renderBody(p)
})
on('ppTreeDir', el => {
  const p = project()
  if (!p) return
  const open = treeOpen.get(p.path) || new Set()
  const rel = el.dataset.path
  if (open.has(rel)) [...open].filter(d => d === rel || d.startsWith(`${rel}/`)).forEach(d => open.delete(d))
  else open.add(rel)
  treeOpen.set(p.path, open)
  renderTree(p)
})
on('ppTreeRefresh', () => {
  const p = project()
  if (!p) return
  for (const key of treeCache.keys()) if (key.startsWith(`${p.path}\n`)) treeCache.delete(key)
  renderTree(p)
})
on('ppAskFile', el => {
  const p = project()
  const sel = fileEditor?.input.isConnected ? fileEditor.selection() : null
  const prev = (state.ui.ppDraft?.[p.path] || '').trimEnd()
  const ask = askPrompt(el.dataset.path, sel)
  state.ui.ppDraft = { ...state.ui.ppDraft, [p.path]: prev ? `${prev}\n\n${ask}` : ask }
  state.ui.panelTab = 'ai'
  $$('.pp-tabs .tab').forEach(t => t.classList.toggle('on', t.dataset.tab === 'ai'))
  renderBody(p)
})
on('ppMore', () => {
  const p = project()
  openNewRun({ project: p.path, prompt: state.ui.ppDraft?.[p.path] || '', files: aiFiles.get(p.path) })
})
on('ppOpenApp', el => run(api('/api/workspace/open', { method: 'POST', body: { project: current, app: el.dataset.app } })))
on('ppHide', async () => {
  if (!await confirmBox('Hide project', 'Hide it from the canvas? You can add it back with + Project.', 'Hide')) return
  await run(api('/api/workspace/hide', { method: 'POST', body: { path: current, hidden: true } }), 'Hidden')
  hooks.close()
  refresh()
})
on('ppCmdDel', async el => {
  await run(api('/api/workspace/command', { method: 'DELETE', body: { project: current, label: el.dataset.label } }), 'Removed')
  refresh()
})
on('ppTask', async el => {
  await run(api('/api/projects/task', { method: 'POST', body: { project: current, line: Number(el.dataset.line), done: el.dataset.done !== 'true' } }))
  const p = project()
  if (p) renderBody(p)
})
on('ppDocFollow', async el => {
  await run(api('/api/projects/followup', { method: 'POST', body: { project: current, file: el.dataset.file, line: Number(el.dataset.line), done: true } }))
  const p = project()
  if (p) renderBody(p)
})
on('ppFollow', async el => {
  await run(api('/api/tracker/toggle', { method: 'POST', body: { file: el.dataset.file, line: Number(el.dataset.line), done: true } }))
  const p = project()
  if (p) renderBody(p)
})

subscribe('proc.log', ({ id, lines }) => {
  const term = document.getElementById('term')
  if (!term || term.dataset.proc !== id) return
  const stick = term.scrollTop + term.clientHeight >= term.scrollHeight - 30
  term.textContent += `\n${lines.join('\n')}`
  if (term.textContent.length > 400000) term.textContent = term.textContent.slice(-300000)
  if (stick) term.scrollTop = term.scrollHeight
})

subscribe('proc.update', ({ proc }) => {
  const p = project()
  if (!p || proc.project !== p.path) return
  const tab = state.ui.panelTab
  if (tab === 'run') renderBody(p)
  if (tab === 'logs') {
    const term = document.getElementById('term')
    if (!term || term.dataset.proc !== proc.id || proc.status !== 'running' || !$('#ppstdin')) renderBody(p)
  }
})

function refreshRunLists() {
  const agents = document.getElementById('ppagents')
  if (agents) agents.innerHTML = activeRunsHtml()
  const list = document.getElementById('pprunlist')
  const p = project()
  if (list && p) list.innerHTML = projectRunsHtml(p)
}

subscribe('run.update', refreshRunLists)
subscribe('run.delete', refreshRunLists)
subscribe('hello', refreshRunLists)


document.addEventListener('keydown', e => {
  if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'p' || e.shiftKey) return
  const panel = document.getElementById('ppanel')
  const p = project()
  if (!panel || panel.hidden || !p) return
  e.preventDefault()
  state.ui.panelTab = 'files'
  state.ui.fileOpen = { ...state.ui.fileOpen, [p.path]: null }
  $$('.pp-tabs .tab').forEach(t => t.classList.toggle('on', t.dataset.tab === 'files'))
  renderBody(p)
  const fq = document.getElementById('ppfq')
  fq?.focus()
  fq?.select()
})

on('ppDeleteFolder', el => {
  const p = project()
  if (!p) return
  const name = p.path.split('/').pop()
  const nested = (hooks.getData()?.projects || []).filter(x => x.path.startsWith(p.path + '/')).length
  const m = modal('Delete project folder', `
    <div class="pp-danger" style="margin-bottom:12px">${icon('alert')}<div class="col" style="min-width:0"><b class="mono ellipsis">${esc(p.path)}</b><span class="small muted">${bytes(Number(el.dataset.size) || 0)}${nested ? ` · ${nested} nested project${nested > 1 ? 's' : ''}` : ''}</span></div></div>
    <label class="row small" style="gap:8px;margin-bottom:12px"><input type="checkbox" id="delforever">Skip trash, delete forever</label>
    <div class="field"><label>Type <b class="mono">${esc(name)}</b> to confirm</label><input class="input mono" id="delname" autocomplete="off" spellcheck="false"></div>`,
  `<button class="btn danger" id="delok" disabled>${icon('trash')}<span id="dellabel">Move to trash</span></button>`)
  const input = $('#delname', m)
  const ok = $('#delok', m)
  const forever = $('#delforever', m)
  input.addEventListener('input', () => {
    ok.disabled = input.value !== name
  })
  forever.addEventListener('change', () => {
    $('#dellabel', m).textContent = forever.checked ? 'Delete forever' : 'Move to trash'
  })
  input.addEventListener('keydown', e => e.key === 'Enter' && !ok.disabled && ok.click())
  input.focus()
  ok.onclick = async () => {
    ok.disabled = true
    const out = await run(api('/api/workspace/delete', { method: 'POST', body: { project: p.path, confirm: input.value, forever: forever.checked } }), forever.checked ? 'Folder deleted' : 'Moved to trash, restore in Backups').catch(() => null)
    if (!out) {
      ok.disabled = false
      return
    }
    closeLayer()
    hooks.close()
    await refresh()
  }
})
