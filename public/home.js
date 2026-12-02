import { icon } from './icons.js'
import { $, esc, api, ago, bytes, run, modal, closeLayer, empty, toast } from './core.js'
import { on, state, dot, pages } from './shared.js'
import { typeBadge } from './types.js'
import { createCanvas } from './canvas.js'
import { subscribe, allRuns, allProcs, setProcs, getSystem, setSystem, ACTIVE } from './live.js'
import { renderPanel, panelOn } from './projectpanel.js'
import { openRunDrawer } from './runs.js'

const LAYOUT_KEY = 'hub.layout.v1'
const NODE_W = 230
const RECENT = 60 * 60 * 1000
let data = null
let canvas = null
let savedView = null
let positions = {}
let refreshTimer = null

const readLayout = () => {
  try {
    return JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}')
  } catch {
    return {}
  }
}
const writeLayout = () => {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(positions))
  } catch {}
}

const primaryServe = p => p.commands.find(c => c.long)
const projectProcs = p => allProcs().filter(x => x.project === p.path)
const projectRuns = p => allRuns().filter(r => r.project === p.path)

function layout(projects) {
  const n = projects.length
  const radius = Math.max(380, (n * 270) / (2 * Math.PI))
  projects.forEach((p, i) => {
    if (positions[p.path]) return
    const a = -Math.PI / 2 + (i / Math.max(1, n)) * Math.PI * 2
    positions[p.path] = { x: Math.round(Math.cos(a) * radius), y: Math.round(Math.sin(a) * radius * 0.78) }
  })
}

function satellites(p) {
  const procs = projectProcs(p).filter(x => x.status === 'running' || Date.now() - (x.endedAt || 0) < RECENT).slice(0, 4)
  const runs = projectRuns(p).filter(r => ACTIVE.has(r.status) || Date.now() - (r.endedAt || r.createdAt) < RECENT).slice(0, 4)
  const items = [...procs.map(x => ({ kind: 'proc', item: x })), ...runs.map(r => ({ kind: 'run', item: r }))]
  const pos = positions[p.path]
  const len = Math.hypot(pos.x, pos.y) || 1
  const ux = pos.x / len
  const uy = pos.y / len
  return items.map((s, i) => {
    const off = (i - (items.length - 1) / 2) * 46
    return { ...s, x: pos.x + ux * 210 - uy * off, y: pos.y + uy * 150 + ux * off }
  })
}

function centerHtml() {
  const s = getSystem() || data?.system
  if (!s) return ''
  const meter = (label, v, title, good = false) => {
    const risk = good ? 1 - v : v
    return `<div class="cm" title="${esc(title)}"><span>${label}</span><div class="cmbar"><div style="width:${Math.round(Math.min(1, v) * 100)}%;background:${risk > 0.85 ? 'var(--bad)' : risk > 0.65 ? 'var(--warn)' : 'var(--good)'}"></div></div></div>`
  }
  const servers = allProcs().filter(x => x.status === 'running').length
  const agents = allRuns().filter(r => ACTIVE.has(r.status)).length
  return `<div class="node cnode" data-node="center" data-draggable="false" data-x="0" data-y="0" style="left:0;top:0">
    <div class="row" style="gap:10px"><div class="laptop">${icon('laptop')}</div><div class="col"><b>${esc(s.name)}</b><span class="small muted">${esc(s.os || '')} · ${esc(s.cpu.replace('Apple ', ''))}</span></div></div>
    <div class="cms">
      ${s.load == null ? '' : meter('CPU', s.load, `${Math.round(s.load * 100)}% load`)}
      ${meter('RAM', s.memUsed, `${Math.round(s.memUsed * 100)}% of ${bytes(s.memTotal)}`)}
      ${s.disk ? meter('Disk', 1 - s.disk.free / s.disk.total, `${bytes(s.disk.free)} free`) : ''}
      ${s.battery ? meter(s.battery.charging ? 'Bat⚡' : 'Bat', s.battery.pct, `${Math.round(s.battery.pct * 100)}%`, true) : ''}
    </div>
    <div class="chips" style="justify-content:center">
      <span class="chip ${servers ? 'ok' : ''}">${icon('terminal')}${servers}</span>
      <span class="chip ${agents ? 'on' : ''}">${icon('bot')}${agents}</span>
      <span class="chip">${icon('folder')}${data?.projects.length || 0}</span>
    </div>
  </div>`
}

function projectHtml(p, q) {
  const pos = positions[p.path]
  const procs = projectProcs(p)
  const running = procs.filter(x => x.status === 'running')
  const agents = projectRuns(p).filter(r => ACTIVE.has(r.status))
  const serve = primaryServe(p)
  const serving = serve && running.find(x => x.commandId === serve.id)
  const match = !q || `${p.name} ${p.path} ${p.types.join(' ')} ${p.git?.branch || ''}`.toLowerCase().includes(q)
  const sel = state.ui.homeSel === p.path
  const url = running.flatMap(x => x.urls)[0]
  return `<div class="node pnode ${sel ? 'on' : ''} ${running.length ? 'running' : ''} ${agents.length ? 'thinking' : ''} ${match ? '' : 'dim'}" data-node="p:${esc(p.path)}" data-x="${pos.x}" data-y="${pos.y}" style="left:${pos.x}px;top:${pos.y}px;width:${NODE_W}px">
    <div class="row" style="gap:10px">
      ${typeBadge(p.types[0])}
      <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(p.name)}</b>
        <span class="small muted ellipsis">${p.git?.branch ? `${icon('branch')}${esc(p.git.branch)}${p.git.changed ? ` · ±${p.git.changed}` : ''}` : esc(p.types.join(' · '))}</span></div>
    </div>
    <div class="nmeta">
      ${running.length ? `<span class="chip ok"><span class="live-dot"></span>${running.length}</span>` : ''}
      ${agents.length ? `<span class="chip on">${icon('bot')}${agents.length}</span>` : ''}
      ${p.tasks?.total ? `<span class="chip" title="Tasks">${icon('checkbox')}${Math.round((p.tasks.done / p.tasks.total) * 100)}%</span>` : ''}
      ${p.open ? `<span class="chip on" title="Open follow-ups">${icon('target')}${p.open}</span>` : ''}
      ${url ? `<a class="chip" href="${esc(url)}" target="_blank" rel="noopener" data-nodrag title="${esc(url)}">${icon('globe')}${esc(url.replace(/^https?:\/\/(localhost|127\.0\.0\.1)/, ''))}</a>` : ''}
      <span class="sp"></span><span class="small muted">${ago(p.last)}</span>
    </div>
    <div class="nactions">
      ${serve ? `<button class="btn sm ${serving ? 'danger' : ''}" data-act="${serving ? 'homeStop' : 'homeRun'}" data-path="${esc(p.path)}" data-cmd="${esc(serve.id)}" data-proc="${serving?.id || ''}" title="${serving ? 'Stop' : esc(serve.cmd)}">${icon(serving ? 'stop' : 'play')}<span>${serving ? 'Stop' : esc(serve.label)}</span></button>` : ''}
      <button class="btn sm icon" data-act="homeOpen" data-path="${esc(p.path)}" data-tab="files" title="Files">${icon('folder')}</button>
      <button class="btn sm icon" data-act="homeOpen" data-path="${esc(p.path)}" data-tab="ai" title="Ask AI">${icon('sparkles')}</button>
      <button class="btn sm icon" data-act="homeOpen" data-path="${esc(p.path)}" data-tab="logs" title="Logs">${icon('terminal')}</button>
    </div>
  </div>`
}

function satHtml(s) {
  if (s.kind === 'proc') {
    const x = s.item
    return `<div class="node snode ${x.status}" data-node="s:proc:${x.id}" data-draggable="false" data-x="${s.x}" data-y="${s.y}" style="left:${s.x}px;top:${s.y}px">
      ${x.status === 'running' ? '<span class="live-dot"></span>' : icon(x.status === 'failed' ? 'alert' : 'check')}<span class="ellipsis">${esc(x.label)}</span>${x.urls[0] ? `<span class="muted">${esc(x.urls[0].replace(/^https?:\/\/[^:/]+/, ''))}</span>` : ''}</div>`
  }
  const r = s.item
  return `<div class="node snode run ${r.status}" data-node="s:run:${r.id}" data-draggable="false" data-x="${s.x}" data-y="${s.y}" style="left:${s.x}px;top:${s.y}px">
    ${dot(r.agent)}<span class="ellipsis">${esc(r.title)}</span><span class="muted">${esc(r.status)}</span></div>`
}

function edgePath(ax, ay, bx, by) {
  const mx = (ax + bx) / 2
  const my = (ay + by) / 2
  return `M${ax},${ay} Q${mx + (ay - by) * 0.12},${my + (bx - ax) * 0.12} ${bx},${by}`
}

function render() {
  if (!data || !$('#nodes')) return
  if (canvas?.isDragging()) return
  const q = (state.ui.homeQ || '').toLowerCase().trim()
  let edges = ''
  let nodes = centerHtml()
  for (const p of data.projects) {
    const pos = positions[p.path]
    const live = projectProcs(p).some(x => x.status === 'running') || projectRuns(p).some(r => ACTIVE.has(r.status))
    edges += `<path class="edge ${live ? 'live' : ''}" d="${edgePath(0, 0, pos.x, pos.y)}"/>`
    for (const s of satellites(p)) {
      edges += `<path class="edge sat ${s.item.status}" d="${edgePath(pos.x, pos.y, s.x, s.y)}"/>`
      nodes += satHtml(s)
    }
    nodes += projectHtml(p, q)
  }
  $('#edges').innerHTML = edges
  $('#nodes').innerHTML = nodes
}

function updateCenter() {
  const el = $('#nodes .cnode')
  if (el) el.outerHTML = centerHtml()
}

function bbox() {
  const pts = [{ x: 0, y: 0 }, ...Object.entries(positions).filter(([k]) => data.projects.some(p => p.path === k)).map(([, v]) => v)]
  const xs = pts.map(p => p.x)
  const ys = pts.map(p => p.y)
  return { x: Math.min(...xs) - NODE_W / 2, y: Math.min(...ys) - 80, w: Math.max(...xs) - Math.min(...xs) + NODE_W, h: Math.max(...ys) - Math.min(...ys) + 200 }
}

function openPanel(path, tab) {
  const p = data?.projects.find(x => x.path === path)
  if (!p && path !== null) return
  state.ui.homeSel = path
  if (tab) state.ui.panelTab = tab
  const panel = $('#ppanel')
  panel.hidden = false
  $('.home').classList.add('with-panel')
  renderPanel(panel, p, { reload: load })
  render()
  if (innerWidth < 900 && canvas) {
    const pos = p ? positions[p.path] : { x: 0, y: 0 }
    canvas.focus(pos.x, pos.y, canvas.view.k, 0.16)
  }
}

function closePanel() {
  state.ui.homeSel = null
  const panel = $('#ppanel')
  if (panel) panel.hidden = true
  $('.home')?.classList.remove('with-panel')
  render()
}

async function load() {
  const w = await api('/api/workspace')
  data = w
  setProcs(w.procs)
  if (!getSystem()) setSystem(w.system)
  layout(w.projects)
  render()
  if (state.ui.homeSel) {
    const p = w.projects.find(x => x.path === state.ui.homeSel)
    if (p && !$('#ppanel').hidden) renderPanel($('#ppanel'), p, { reload: load, soft: true })
  }
  return w
}

pages.home = async main => {
  positions = readLayout()
  main.innerHTML = `<div class="home">
    <div class="viewport" id="vp"><div class="world" id="world"><svg class="edges" id="edges"></svg><div id="nodes"></div></div></div>
    <div class="hud tl">
      <div class="search">${icon('search')}<input id="homeq" placeholder="Find project" value="${esc(state.ui.homeQ || '')}" autocomplete="off"></div>
    </div>
    <div class="hud tr">
      <button class="btn" data-act="homeAdd" title="Add project">${icon('plus')}<span class="hide-sm">Project</span></button>
      <div class="btngroup">
        <button class="btn icon" data-act="homeZoom" data-z="0.8" title="Zoom out">−</button>
        <button class="btn icon" data-act="homeFit" title="Fit">${icon('target')}</button>
        <button class="btn icon" data-act="homeZoom" data-z="1.25" title="Zoom in">+</button>
      </div>
      <button class="btn icon" data-act="homeLayout" title="Reset layout">${icon('grid')}</button>
      <button class="btn icon" data-act="theme" title="Theme">${icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon')}</button>
    </div>
    <aside class="ppanel" id="ppanel" hidden></aside>
  </div>`
  main.classList.add('canvas-page')
  const restore = savedView
  canvas = createCanvas($('#vp'), $('#world'), {
    onMove: v => {
      savedView = { ...v }
    },
    onDrag: (id, x, y) => {
      if (!id.startsWith('p:')) return
      positions[id.slice(2)] = { x: Math.round(x), y: Math.round(y) }
      const el = $(`[data-node="${CSS.escape(id)}"]`)
      el.style.left = `${x}px`
      el.style.top = `${y}px`
      el.dataset.x = x
      el.dataset.y = y
      const p = data.projects.find(z => z.path === id.slice(2))
      const idx = data.projects.indexOf(p)
      const paths = $('#edges').querySelectorAll('path:not(.sat)')
      if (paths[idx]) paths[idx].setAttribute('d', edgePath(0, 0, x, y))
    },
    onDragEnd: () => {
      writeLayout()
      render()
    },
    onTap: id => {
      if (!id) return closePanel()
      if (id === 'center') return openPanel(null)
      if (id.startsWith('p:')) return openPanel(id.slice(2))
      const [, kind, sid] = id.split(':')
      if (kind === 'run') openRunDrawer(sid)
      if (kind === 'proc') {
        const proc = allProcs().find(x => x.id === sid)
        state.ui.panelProc = sid
        if (proc) openPanel(proc.project, 'logs')
      }
    }
  })
  $('#homeq').addEventListener('input', e => {
    state.ui.homeQ = e.target.value
    render()
  })
  $('#homeq').addEventListener('keydown', e => {
    if (e.key !== 'Enter') return
    const q = e.target.value.toLowerCase().trim()
    const p = data?.projects.find(x => `${x.name} ${x.path}`.toLowerCase().includes(q))
    if (!p) return
    const pos = positions[p.path]
    canvas.focus(pos.x, pos.y)
    openPanel(p.path)
  })
  try {
    await load()
  } catch (e) {
    $('#nodes').innerHTML = empty('alert', e.message)
    return
  }
  if (restore) {
    Object.assign(canvas.view, restore)
    canvas.apply()
  } else canvas.fit(bbox())
  if (state.ui.homeSel) openPanel(state.ui.homeSel)
}

const onHome = () => Boolean($('.home'))

subscribe('proc.update', () => onHome() && render())
subscribe('proc.delete', () => onHome() && render())
subscribe('run.update', () => onHome() && render())
subscribe('run.delete', () => onHome() && render())
subscribe('system', () => onHome() && updateCenter())
subscribe('changed', () => {
  if (!onHome()) return
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(() => onHome() && load().catch(() => {}), 4000)
})

on('homeZoom', el => canvas?.zoomBy(Number(el.dataset.z)))
on('homeFit', () => data && canvas?.fit(bbox()))
on('homeLayout', () => {
  positions = {}
  layout(data.projects)
  writeLayout()
  render()
  canvas.fit(bbox())
})
on('homeOpen', el => openPanel(el.dataset.path, el.dataset.tab))
on('homeRun', async el => {
  const p = data.projects.find(x => x.path === el.dataset.path)
  const cmd = p?.commands.find(c => c.id === el.dataset.cmd)
  let device = null
  if (cmd?.device) {
    device = state.ui.flutterDevice || null
    if (!device) return openPanel(p.path, 'run')
  }
  const proc = await run(api('/api/procs', { method: 'POST', body: { project: p.path, commandId: cmd.id, device } }), `${cmd.label} started`).catch(() => null)
  if (proc) state.ui.panelProc = proc.id
})
on('homeStop', el => run(api(`/api/procs/${el.dataset.proc}/stop`, { method: 'POST' }), 'Stopping'))
on('homeClose', () => closePanel())

on('homeAdd', async () => {
  const list = await api('/api/workspace/suggest').catch(() => [])
  const m = modal('Add project', `
    <div class="field"><label>${icon('folder')} Folder</label><div class="row" style="gap:6px"><input class="input mono" id="ppath" list="psuggest" placeholder="~/MyWork/..."><button type="button" class="btn" id="pbrowse">${icon('folder')}Browse</button></div><datalist id="psuggest">${list.map(s => `<option value="${esc(s.path)}">${esc(s.types.join(', '))}</option>`).join('')}</datalist></div>
    ${list.length ? `<div class="list" style="max-height:300px;overflow:auto">${list.slice(0, 40).map(s => `<div class="item" data-pick="${esc(s.path)}">${typeBadge(s.types[0], 'sm')}<span class="ellipsis" style="flex:1">${esc(s.path)}</span>${s.hidden ? '<span class="chip">hidden</span>' : ''}</div>`).join('')}</div>` : ''}`,
  `<button class="btn primary" id="ok">${icon('plus')}Add</button>`)
  $('#pbrowse', m).onclick = async () => {
    const btn = $('#pbrowse', m)
    btn.disabled = true
    btn.innerHTML = `<span class="spin sm"></span>Choose in dialog`
    const out = await api('/api/pick-folder', { method: 'POST' }).catch(e => ({ error: e.message }))
    btn.disabled = false
    btn.innerHTML = `${icon('folder')}Browse`
    if (out.error) return toast(out.error, 'bad')
    if (out.path) $('#ppath', m).value = out.path
  }
  m.addEventListener('click', e => {
    const pick = e.target.closest('[data-pick]')
    if (pick) $('#ppath', m).value = pick.dataset.pick
  })
  $('#ok', m).onclick = async () => {
    const out = await run(api('/api/workspace/pin', { method: 'POST', body: { path: $('#ppath', m).value.trim() } }), 'Project added').catch(() => null)
    if (!out) return
    closeLayer()
    await load()
    const pos = positions[out.path]
    if (pos) canvas.focus(pos.x, pos.y)
  }
})

panelOn({ close: closePanel, getData: () => data, openPanel })

