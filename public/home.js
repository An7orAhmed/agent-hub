import { icon } from './icons.js'
import { $, $$, esc, api, ago, bytes, run, modal, drawer, closeLayer, empty, toast } from './core.js'
import { on, state, dot, pages } from './shared.js'
import { typeBadge } from './types.js'
import { createCanvas } from './canvas.js'
import { subscribe, allRuns, allProcs, setProcs, getSystem, setSystem, allExternal, setExternal, ACTIVE } from './live.js'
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
const projectExternal = p => allExternal().filter(x => x.project === p.path)

const CARD_H = 150
const CARD_GAP = 32

function sizeOf(path) {
  const el = path && $(`[data-node="${CSS.escape(`p:${path}`)}"]`)
  return { w: el?.offsetWidth || NODE_W, h: el?.offsetHeight || CARD_H }
}

function centerBox() {
  const c = $('.cnode')
  return { x: 0, y: 0, w: c?.offsetWidth || 270, h: c?.offsetHeight || 170 }
}

function nearestFree(x, y, size, others) {
  const free = (px, py) => others.every(o => Math.abs(px - o.x) >= (size.w + o.w) / 2 + CARD_GAP || Math.abs(py - o.y) >= (size.h + o.h) / 2 + CARD_GAP)
  if (free(x, y)) return { x: Math.round(x), y: Math.round(y) }
  for (let r = 20; r < 4000; r += 20) {
    for (let a = 0; a < 360; a += 10) {
      const px = x + r * Math.cos((a * Math.PI) / 180)
      const py = y + r * Math.sin((a * Math.PI) / 180)
      if (free(px, py)) return { x: Math.round(px), y: Math.round(py) }
    }
  }
  return { x: Math.round(x), y: Math.round(y) }
}

function layout(projects) {
  const n = projects.length
  const radius = Math.max(380, (n * 270) / (2 * Math.PI))
  const placed = [centerBox()]
  let changed = false
  const saved = projects.filter(p => positions[p.path])
  const fresh = projects.filter(p => !positions[p.path])
  for (const p of saved) {
    const size = sizeOf(p.path)
    const spot = nearestFree(positions[p.path].x, positions[p.path].y, size, placed)
    if (spot.x !== positions[p.path].x || spot.y !== positions[p.path].y) changed = true
    positions[p.path] = spot
    placed.push({ ...spot, ...size })
  }
  for (const p of fresh) {
    const i = projects.indexOf(p)
    const a = -Math.PI / 2 + (i / Math.max(1, n)) * Math.PI * 2
    const size = sizeOf(p.path)
    const spot = nearestFree(Math.cos(a) * radius, Math.sin(a) * radius * 0.78, size, placed)
    positions[p.path] = spot
    placed.push({ ...spot, ...size })
    changed = true
  }
  if (changed) writeLayout()
  return changed
}

function satItems(p) {
  const procs = projectProcs(p).filter(x => x.status === 'running' || Date.now() - (x.endedAt || 0) < RECENT).slice(0, 4)
  const runs = projectRuns(p).filter(r => ACTIVE.has(r.status) || Date.now() - (r.endedAt || r.createdAt) < RECENT).slice(0, 4)
  return [...projectExternal(p).map(x => ({ kind: 'ext', item: { ...x, status: 'running' } })), ...procs.map(x => ({ kind: 'proc', item: x })), ...runs.map(r => ({ kind: 'run', item: r }))].slice(0, 7)
}

const satText = s => s.kind === 'ext' ? `${s.item.self ? 'Agent Hub' : s.item.command} :${s.item.ports.join(', :')}` : s.kind === 'proc' ? `${s.item.label} ${(s.item.urls[0] || '').replace(/^https?:\/\/[^:/]+/, '')}` : `${s.item.title} ${s.item.status}`
const satWidth = s => Math.min(230, 40 + satText(s).length * 7.2)
const SAT_H = 30
const GAP = 12

function cardBox(path) {
  const pos = positions[path]
  const h = $(`[data-node="${CSS.escape(`p:${path}`)}"]`)?.offsetHeight || 140
  return { x: pos.x - NODE_W / 2, y: pos.y - h / 2, w: NODE_W, h }
}

const hits = (a, b) => a.x < b.x + b.w + GAP && b.x < a.x + a.w + GAP && a.y < b.y + b.h + GAP && b.y < a.y + a.h + GAP

function crosses(box, [x1, y1, x2, y2]) {
  const pad = 8
  const minX = box.x - pad
  const maxX = box.x + box.w + pad
  const minY = box.y - pad
  const maxY = box.y + box.h + pad
  let t0 = 0
  let t1 = 1
  const dx = x2 - x1
  const dy = y2 - y1
  for (const [p, q] of [[-dx, x1 - minX], [dx, maxX - x1], [-dy, y1 - minY], [dy, maxY - y1]]) {
    if (p === 0) {
      if (q < 0) return false
      continue
    }
    const r = q / p
    if (p < 0) t0 = Math.max(t0, r)
    else t1 = Math.min(t1, r)
    if (t0 > t1) return false
  }
  return true
}

function placeSats(p, items, blockers, lines) {
  const pos = positions[p.path]
  const card = cardBox(p.path)
  const widths = items.map(satWidth)
  const column = (side, off = 40) => items.map((s, i) => {
    const y = pos.y + (i - (items.length - 1) / 2) * (SAT_H + 10)
    const x = side === 'r' ? card.x + card.w + off : card.x - off
    return { ...s, side, x, y, box: { x: side === 'r' ? x : x - widths[i], y: y - SAT_H / 2, w: widths[i], h: SAT_H }, from: [side === 'r' ? card.x + card.w : card.x, pos.y] }
  })
  const row = (side, off = 34) => {
    const total = widths.reduce((a, w) => a + w, 0) + (items.length - 1) * 10
    let cursor = pos.x - total / 2
    const y = side === 'b' ? card.y + card.h + off : card.y - off
    return items.map((s, i) => {
      const cx = cursor + widths[i] / 2
      cursor += widths[i] + 10
      return { ...s, side, x: cx, y, box: { x: cx - widths[i] / 2, y: y - SAT_H / 2, w: widths[i], h: SAT_H }, from: [pos.x, side === 'b' ? card.y + card.h : card.y] }
    })
  }
  const toward = { r: -pos.x, l: pos.x, b: -pos.y, t: pos.y }
  const order = ['r', 'l', 'b', 't'].sort((a, b) => toward[a] - toward[b])
  const options = [40, 100, 170, 250].flatMap(off => order.map(side => (side === 'r' || side === 'l' ? column(side, off) : row(side, off - 6))))
  const cost = opt => opt.reduce((sum, o) => sum + blockers.filter(b => b.owner !== p.path && hits(o.box, b)).length * 10 + lines.filter(l => crosses(o.box, l)).length, 0)
  const chosen = options.find(opt => cost(opt) === 0) || options.reduce((best, opt) => (cost(opt) < cost(best) ? opt : best))
  for (const o of chosen) blockers.push({ ...o.box, owner: `sat:${p.path}` })
  return chosen
}

function centerHtml() {
  const s = getSystem() || data?.system
  if (!s) return ''
  const meter = (label, v, title, good = false) => {
    const risk = good ? 1 - v : v
    return `<div class="cm" title="${esc(title)}"><span>${label}</span><div class="cmbar"><div style="width:${Math.round(Math.min(1, v) * 100)}%;background:${risk > 0.85 ? 'var(--bad)' : risk > 0.65 ? 'var(--warn)' : 'var(--good)'}"></div></div></div>`
  }
  const servers = allProcs().filter(x => x.status === 'running').length + allExternal().length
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
  const ext = projectExternal(p)
  const agents = projectRuns(p).filter(r => ACTIVE.has(r.status))
  const serve = primaryServe(p)
  const serving = serve && running.find(x => x.commandId === serve.id)
  const match = !q || `${p.name} ${p.path} ${p.types.join(' ')} ${p.git?.branch || ''}`.toLowerCase().includes(q)
  const sel = state.ui.homeSel === p.path
  const url = [...running.flatMap(x => x.urls), ...ext.flatMap(x => x.urls)][0]
  const live = running.length + ext.length
  return `<div class="node pnode ${sel ? 'on' : ''} ${live ? 'running' : ''} ${agents.length ? 'thinking' : ''} ${match ? '' : 'dim'}" data-node="p:${esc(p.path)}" data-x="${pos.x}" data-y="${pos.y}" style="left:${pos.x}px;top:${pos.y}px;width:${NODE_W}px">
    <div class="row" style="gap:10px">
      ${typeBadge(p.types[0])}
      <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(p.name)}</b>
        <span class="small muted ellipsis">${p.git?.branch ? `${icon('branch')}${esc(p.git.branch)}${p.git.changed ? ` · ±${p.git.changed}` : ''}` : esc(p.types.join(' · '))}</span></div>
    </div>
    <div class="nmeta">
      ${live ? `<span class="chip ok" title="${ext.length ? `${ext.length} started outside Agent Hub` : 'Running'}"><span class="live-dot"></span>${live}</span>` : ''}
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
  if (s.kind === 'ext') {
    const x = s.item
    return `<div class="node snode running ext side-${s.side}" data-node="s:ext:${x.pid}" data-draggable="false" data-x="${s.x}" data-y="${s.y}" style="left:${s.x}px;top:${s.y}px" title="pid ${x.pid}${x.self ? ' · Agent Hub' : ''}">
      <span class="live-dot"></span><span class="ellipsis">${esc(x.self ? 'Agent Hub' : x.command)}</span><span class="muted">:${x.ports.join(', :')}</span></div>`
  }
  if (s.kind === 'proc') {
    const x = s.item
    return `<div class="node snode ${x.status} side-${s.side}" data-node="s:proc:${x.id}" data-draggable="false" data-x="${s.x}" data-y="${s.y}" style="left:${s.x}px;top:${s.y}px">
      ${x.status === 'running' ? '<span class="live-dot"></span>' : icon(x.status === 'failed' ? 'alert' : 'check')}<span class="ellipsis">${esc(x.label)}</span>${x.urls[0] ? `<span class="muted">${esc(x.urls[0].replace(/^https?:\/\/[^:/]+/, ''))}</span>` : ''}</div>`
  }
  const r = s.item
  return `<div class="node snode run ${r.status} side-${s.side}" data-node="s:run:${r.id}" data-draggable="false" data-x="${s.x}" data-y="${s.y}" style="left:${s.x}px;top:${s.y}px">
    ${dot(r.agent)}<span class="ellipsis">${esc(r.title)}</span><span class="muted">${esc(r.status)}</span></div>`
}

function edgePath(ax, ay, bx, by) {
  const mx = (ax + bx) / 2
  const my = (ay + by) / 2
  return `M${ax},${ay} Q${mx + (ay - by) * 0.12},${my + (bx - ax) * 0.12} ${bx},${by}`
}

function renderLinks() {
  if (!data || !$('#sats')) return
  let edges = ''
  let sats = ''
  const center = $('.cnode')
  const blockers = [
    { x: -(center?.offsetWidth || 270) / 2, y: -(center?.offsetHeight || 150) / 2, w: center?.offsetWidth || 270, h: center?.offsetHeight || 150, owner: 'center' },
    ...data.projects.map(p => ({ ...cardBox(p.path), owner: p.path }))
  ]
  const lines = data.projects.map(p => [0, 0, positions[p.path].x, positions[p.path].y])
  for (const p of data.projects) {
    const pos = positions[p.path]
    const items = satItems(p)
    const live = projectExternal(p).length || projectProcs(p).some(x => x.status === 'running') || projectRuns(p).some(r => ACTIVE.has(r.status))
    edges += `<path class="edge ${live ? 'live' : ''}" d="${edgePath(0, 0, pos.x, pos.y)}"/>`
    if (!items.length) continue
    for (const s of placeSats(p, items, blockers, lines)) {
      edges += `<path class="edge sat ${s.item.status}" d="${edgePath(s.from[0], s.from[1], s.x, s.y)}"/>`
      sats += satHtml(s)
    }
  }
  $('#edges').innerHTML = edges
  $('#sats').innerHTML = sats
}

function render() {
  if (!data || !$('#nodes')) return
  if (canvas?.isDragging()) return renderLinks()
  const q = (state.ui.homeQ || '').toLowerCase().trim()
  $('#nodes').innerHTML = centerHtml() + data.projects.map(p => projectHtml(p, q)).join('')
  renderLinks()
}

function settle(path) {
  const others = [centerBox(), ...data.projects.filter(p => p.path !== path).map(p => ({ ...positions[p.path], ...sizeOf(p.path) }))]
  positions[path] = nearestFree(positions[path].x, positions[path].y, sizeOf(path), others)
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
  setExternal(w.external)
  if (!getSystem()) setSystem(w.system)
  layout(w.projects)
  render()
  if (layout(w.projects)) render()
  if (state.ui.homeSel) {
    const p = w.projects.find(x => x.path === state.ui.homeSel)
    if (p && !$('#ppanel').hidden) renderPanel($('#ppanel'), p, { reload: load, soft: true })
  }
  return w
}

pages.home = async main => {
  positions = readLayout()
  main.innerHTML = `<div class="home">
    <div class="viewport" id="vp"><div class="world" id="world"><svg class="edges" id="edges"></svg><div id="sats"></div><div id="nodes"></div></div></div>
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
    <div class="canvas-loading" id="cload"><div class="loader-orbit"><span></span><span></span><span></span>${icon('laptop')}</div><div class="small muted">Loading projects</div></div>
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
      renderLinks()
    },
    onDragEnd: id => {
      if (id.startsWith('p:')) settle(id.slice(2))
      writeLayout()
      render()
    },
    onTap: id => {
      if (!id) return closePanel()
      if (id === 'center') return openPanel(null)
      if (id.startsWith('p:')) return openPanel(id.slice(2))
      const [, kind, sid] = id.split(':')
      if (kind === 'run') openRunDrawer(sid)
      if (kind === 'ext') {
        const x = allExternal().find(e => String(e.pid) === sid)
        if (x) openPanel(x.project, 'run')
      }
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
    $('#cload')?.remove()
    $('#nodes').innerHTML = empty('alert', e.message)
    return
  }
  const loader = $('#cload')
  if (loader) {
    loader.classList.add('done')
    setTimeout(() => loader.remove(), 350)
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
subscribe('external', () => onHome() && render())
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

function addFolderTab(m, list) {
  $('#addbody', m).innerHTML = `
    <div class="field"><label>${icon('folder')} Folder</label><div class="row" style="gap:6px"><input class="input mono" id="ppath" list="psuggest" placeholder="~/MyWork/..."><button type="button" class="btn" id="pbrowse">${icon('folder')}Browse</button></div><datalist id="psuggest">${list.map(s => `<option value="${esc(s.path)}">${esc(s.types.join(', '))}</option>`).join('')}</datalist></div>
    ${list.length ? `<div class="list" style="max-height:300px;overflow:auto">${list.slice(0, 40).map(s => `<div class="item" data-pick="${esc(s.path)}">${typeBadge(s.types[0], 'sm')}<span class="ellipsis" style="flex:1">${esc(s.path)}</span>${s.hidden ? '<span class="chip">hidden</span>' : ''}</div>`).join('')}</div>` : ''}`
  $('#addok', m).innerHTML = `${icon('plus')}Add`
  $('#pbrowse', m).onclick = () => browse($('#pbrowse', m), $('#ppath', m))
}

function addTemplateTab(m, templates) {
  const chosen = state.ui.tplPick || templates.find(t => t.available)?.id
  $('#addbody', m).innerHTML = `
    <div class="tpl-grid">${templates.map(t => `
      <button type="button" class="tpl ${t.id === chosen ? 'on' : ''}" data-tpl="${t.id}" ${t.available ? '' : 'disabled'} title="${esc(t.reason || t.note)}">
        ${typeBadge(t.type)}<div class="col" style="min-width:0;text-align:left"><b class="ellipsis">${esc(t.label)}</b><span class="small muted ellipsis">${esc(t.reason || t.note)}</span></div>
      </button>`).join('')}</div>
    <div class="field" style="margin-top:14px"><label>Name</label><input class="input mono" id="tname" placeholder="my-app" autocomplete="off"></div>
    <div class="field"><label>${icon('folder')} Create in</label><div class="row" style="gap:6px"><input class="input mono" id="tparent" value="${esc(state.ui.tplParent || '~/MyWork')}"><button type="button" class="btn" id="tbrowse">${icon('folder')}Browse</button></div></div>`
  $('#addok', m).innerHTML = `${icon('sparkles')}Create`
  $('#addbody', m).addEventListener('click', e => {
    const b = e.target.closest('[data-tpl]')
    if (!b || b.disabled) return
    state.ui.tplPick = b.dataset.tpl
    $$('.tpl', m).forEach(x => x.classList.toggle('on', x === b))
  })
  $('#tbrowse', m).onclick = () => browse($('#tbrowse', m), $('#tparent', m))
  $('#tname', m).focus()
}

async function browse(btn, input) {
  btn.disabled = true
  btn.innerHTML = `<span class="spin sm"></span>Choose in dialog`
  const out = await api('/api/pick-folder', { method: 'POST' }).catch(e => ({ error: e.message }))
  btn.disabled = false
  btn.innerHTML = `${icon('folder')}Browse`
  if (out.error) return toast(out.error, 'bad')
  if (out.path) input.value = out.path
}

async function followTemplate(job) {
  drawer(`New ${job.action.replace(/^create /, '')}`, '<pre class="joblog" id="joblog"></pre>', { sub: '<span id="jobstate">creating</span>', docked: true })
  for (;;) {
    const j = await api(`/api/jobs/${job.id}`).catch(() => null)
    const log = $('#joblog')
    if (!j || !log) return
    const stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 20
    log.textContent = j.log || '…'
    if (stick) log.scrollTop = log.scrollHeight
    $('#jobstate').textContent = j.status
    if (j.status !== 'running') {
      if (j.status !== 'done') return toast('Template failed, see the log', 'bad')
      toast('Project created')
      await new Promise(r => setTimeout(r, 400))
      await load()
      const pos = positions[job.project]
      if (pos) canvas?.focus(pos.x, pos.y)
      openPanel(job.project, 'run')
      return
    }
    await new Promise(r => setTimeout(r, 1000))
  }
}

on('homeAdd', async () => {
  const [list, templates] = await Promise.all([api('/api/workspace/suggest').catch(() => []), api('/api/templates').catch(() => [])])
  const mode = state.ui.addMode || 'folder'
  const m = modal('Add project', `
    <div class="tabs" style="margin-bottom:14px"><button type="button" class="tab ${mode === 'folder' ? 'on' : ''}" data-mode="folder">${icon('folder')}<span>Folder</span></button><button type="button" class="tab ${mode === 'template' ? 'on' : ''}" data-mode="template">${icon('sparkles')}<span>Template</span></button></div>
    <div id="addbody"></div>`, `<button class="btn primary" id="addok"></button>`)
  m.classList.add('wide')
  const show = which => {
    state.ui.addMode = which
    $$('[data-mode]', m).forEach(t => t.classList.toggle('on', t.dataset.mode === which))
    if (which === 'folder') addFolderTab(m, list)
    else addTemplateTab(m, templates)
  }
  $$('[data-mode]', m).forEach(t => t.addEventListener('click', () => show(t.dataset.mode)))
  show(mode)
  m.addEventListener('click', e => {
    const pick = e.target.closest('[data-pick]')
    if (pick) $('#ppath', m).value = pick.dataset.pick
  })
  $('#addok', m).onclick = async () => {
    if (state.ui.addMode === 'template') {
      const template = state.ui.tplPick || templates.find(t => t.available)?.id
      const parent = $('#tparent', m).value.trim()
      const job = await run(api('/api/templates', { method: 'POST', body: { template, name: $('#tname', m).value.trim(), parent } })).catch(() => null)
      if (!job) return
      state.ui.tplParent = parent
      closeLayer()
      followTemplate(job)
      return
    }
    const out = await run(api('/api/workspace/pin', { method: 'POST', body: { path: $('#ppath', m).value.trim() } }), 'Project added').catch(() => null)
    if (!out) return
    closeLayer()
    await load()
    const pos = positions[out.path]
    if (pos) canvas.focus(pos.x, pos.y)
  }
})

panelOn({ close: closePanel, getData: () => data, openPanel })

