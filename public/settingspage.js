import { icon } from './icons.js'
import { $, toast, api, esc, fmt, usd, run } from './core.js'
import { pages, top, on } from './shared.js'
import { prefs, setPref } from './prefs.js'
import { tung, askPermission } from './notify.js'
import { THEMES, HUD_COLORS, currentTheme, currentHud, setTheme, setHud } from './appearance.js'

const sw = key => `<button type="button" class="switch ${prefs()[key] ? 'on' : ''}" data-act="prefToggle" data-key="${key}"></button>`
const chip = (key, ic, label) => `<button type="button" class="chip ${prefs()[key] ? 'on' : ''}" data-act="prefToggle" data-key="${key}">${icon(ic)}${label}</button>`
const row = (ic, label, control) => `<div class="set-row">${icon(ic, 'muted')}<span class="set-label">${label}</span>${control}</div>`

function permissionChip() {
  if (!('Notification' in window)) return '<span class="chip">Not supported</span>'
  const state = Notification.permission
  if (state === 'granted') return `<span class="chip ok">${icon('check')}Allowed</span>`
  if (state === 'denied') return `<span class="chip bad" title="Allow it in the browser site settings">${icon('alert')}Blocked</span>`
  return `<button class="btn sm" data-act="prefAsk">${icon('bell')}Allow</button>`
}

const SECTIONS = [
  ['appearance', 'palette', 'Appearance'],
  ['notifications', 'bell', 'Notifications'],
  ['toasts', 'msg', 'Toasts'],
  ['runs', 'bot', 'Runs'],
  ['cache', 'zap', 'Cache engine']
]
let section = SECTIONS[0][0]

function appearanceHtml() {
  const theme = currentTheme()
  const hud = currentHud()
  const known = HUD_COLORS.some(([c]) => c === hud)
  return `<div class="card">
    <h3>${icon('palette')}Appearance</h3>
    <div class="theme-picks">${THEMES.map(([id, ic, label]) => `<button type="button" class="theme-pick ${id === theme ? 'on' : ''}" data-act="pickTheme" data-theme="${id}">
      <span class="theme-prev tp-${id}"><i></i><i></i><i></i></span>
      <span class="row">${icon(ic)}${label}</span>
    </button>`).join('')}</div>
    ${theme === 'jarvis' ? row('target', 'HUD color', `<div class="hud-swatches">${HUD_COLORS.map(([c, label]) => `<button type="button" class="hud-sw ${c === hud ? 'on' : ''}" style="--c:${c}" title="${label}" data-act="pickHud" data-color="${c}"></button>`).join('')}<label class="hud-sw custom ${known ? '' : 'on'}" title="Custom" style="--c:${hud}"><input type="color" id="hudcustom" value="${hud}"></label></div>`) : ''}
  </div>`
}

function notificationsHtml(p) {
  return `<div class="card">
    <h3>${icon('bell')}Notifications</h3>
    ${row('volume', 'Sound', sw('sound'))}
    ${row('sliders', 'Volume', `<input type="range" min="0" max="1" step="0.05" value="${p.volume}" id="prefvol" ${p.sound ? '' : 'disabled'}><button class="btn sm icon" data-act="prefTest" title="Test">${icon('play')}</button>`)}
    ${row('laptop', 'System popup', `${permissionChip()}${sw('system')}`)}
    ${row('target', 'Notify on', `<div class="chips">${chip('onDone', 'check', 'Done')}${chip('onFailed', 'alert', 'Failed')}${chip('onStopped', 'stop', 'Stopped')}</div>`)}
    ${row('filter', 'From', `<div class="chips">${chip('fromRuns', 'bot', 'AI runs')}${chip('fromTasks', 'terminal', 'Tasks')}</div>`)}
  </div>`
}

function toastsHtml(p) {
  return `<div class="card">
    <h3>${icon('msg')}Toasts</h3>
    ${row('layers', 'Stack', sw('stack'))}
    ${row('clock', 'Auto dismiss', sw('autoDismiss'))}
    ${row('timer', 'After', `<select id="prefsec" ${p.autoDismiss ? '' : 'disabled'}>${[2, 3, 4, 6, 8, 12, 20].map(n => `<option value="${n}" ${n === p.dismissSeconds ? 'selected' : ''}>${n}s</option>`).join('')}</select>`)}
    ${row('list', 'Max shown', `<select id="prefmax">${[1, 3, 5, 8].map(n => `<option value="${n}" ${n === p.maxToasts ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}
    ${row('eye', 'Preview', `<button class="btn sm" data-act="prefPreview">${icon('play')}Show</button>`)}
  </div>`
}

const runsHtml = () => `<div class="card" id="runsset"><h3>${icon('bot')}Runs</h3><div class="loading"><div class="spin"></div></div></div>`

async function loadRuns() {
  const el = $('#runsset')
  const s = await api('/api/settings').catch(() => null)
  if (!el?.isConnected || !s) return
  el.innerHTML = `<h3>${icon('bot')}Runs</h3>
    ${row('layers', 'Parallel runs', `<select id="setparallel">${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<option value="${n}" ${n === s.maxParallel ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}
    ${row('pulse', 'Live window', `<select id="setlive">${[...new Set([5, 10, 15, 30, 60, s.liveMinutes])].sort((a, b) => a - b).map(n => `<option value="${n}" ${n === s.liveMinutes ? 'selected' : ''}>${n} min</option>`).join('')}</select>`)}`
  $('#setparallel', el).addEventListener('change', e => run(api('/api/settings', { method: 'PUT', body: { maxParallel: Number(e.target.value) } }), `Up to ${e.target.value} at once`))
  $('#setlive', el).addEventListener('change', e => run(api('/api/settings', { method: 'PUT', body: { liveMinutes: Number(e.target.value) } }), 'Saved'))
}

function bindSection(main) {
  if (section === 'appearance') {
    $('#hudcustom', main)?.addEventListener('input', e => setHud(e.target.value))
    $('#hudcustom', main)?.addEventListener('change', rerender)
  }
  if (section === 'notifications') {
    $('#prefvol', main).addEventListener('input', e => setPref('volume', Number(e.target.value)))
    $('#prefvol', main).addEventListener('change', () => tung(true))
  }
  if (section === 'toasts') {
    $('#prefsec', main).addEventListener('change', e => setPref('dismissSeconds', Number(e.target.value)))
    $('#prefmax', main).addEventListener('change', e => setPref('maxToasts', Number(e.target.value)))
  }
  if (section === 'runs') loadRuns()
  if (section === 'cache') loadEngine()
}

function render(main) {
  const p = prefs()
  const body = { appearance: appearanceHtml, notifications: notificationsHtml, toasts: toastsHtml, runs: runsHtml, cache: () => `<div class="card" id="engine">${loadingEngine()}</div>` }[section](p)
  main.innerHTML = top('Settings') + `
    <div class="set-layout">
      <nav class="set-nav">${SECTIONS.map(([id, ic, label]) => `<a class="set-link ${id === section ? 'on' : ''}" href="#/settings/${id}">${icon(ic)}<span>${label}</span></a>`).join('')}</nav>
      <div class="set-main">${body}</div>
    </div>`
  bindSection(main)
}

const ENGINE_HEAD = `<h3>${icon('zap')}Local cache engine</h3>`
const CAPS = [null, 1, 5, 10, 25]
const loadingEngine = () => `${ENGINE_HEAD}<div class="loading"><div class="spin"></div></div>`
const price = n => `$${n.toFixed(2)}`
const hours = h => h < 1 ? `${Math.round(h * 60)}m` : `${h.toFixed(h < 10 ? 1 : 0)}h`
const select = (id, list, value, label) => `<select id="${id}">${list.map(v => `<option value="${v ?? ''}" ${v === value ? 'selected' : ''}>${label(v)}</option>`).join('')}</select>`

function sessionRow(s) {
  const left = s.until ? (s.until - Date.now()) / 3600000 : 0
  return `<div class="eng-row">
    <span class="chip ${s.warm ? (s.until ? 'on' : '') : 'warn'}" title="${s.warm ? 'Warm' : 'Expired'}">${icon(s.until && s.warm ? 'zap' : s.warm ? 'flame' : 'alert')}</span>
    <span class="col eng-name"><span class="ellipsis">${esc(s.title)}</span><span class="small muted">${fmt(s.tokens)} tokens · ${esc(s.model.replace(/^claude-/, ''))} · ${s.ttl >= 60 ? '1h' : `${s.ttl}m`} cache</span></span>
    <span class="eng-num" title="Per ping">${usd(s.ping)}</span>
    <span class="eng-num" title="Per hour">${usd(s.hour)}</span>
    <span class="eng-num ${s.until && s.rest > s.cold ? 'warn-t' : ''}" title="Rest of window${s.until ? ` · ${hours(left)} left` : ''}${s.spent ? ` · spent ${usd(s.spent)}` : ''}">${s.until ? usd(s.rest) : '–'}</span>
    <span class="eng-num" title="Keep alive costs more than a restore after this">${hours(s.breakEvenHours)}</span>
    <span class="eng-num warn-t" title="Cold restore">${usd(s.cold)}</span>
  </div>`
}

async function loadEngine() {
  const el = $('#engine')
  const e = await api('/api/cache-engine').catch(err => ({ error: err.message }))
  if (!el?.isConnected) return
  if (e.error) return (el.innerHTML = `${ENGINE_HEAD}<div class="small muted">${esc(e.error)}</div>`)
  const c = e.config
  const st = e.stats
  const kept = e.sessions.filter(s => s.until && s.warm)
  el.innerHTML = `${ENGINE_HEAD}
    <div class="grid g2 eng-grid">
      <div>
        ${row('power', 'Keep cache warm', `<button type="button" class="switch ${c.enabled ? 'on' : ''}" data-act="engToggle"></button>`)}
        ${row('timer', 'Fallback cache TTL', select('engttl', e.options.ttls, c.ttl, v => v >= 60 ? '1 hour' : `${v} min`))}
        ${row('clock', 'Keep warm for', select('enghours', e.options.hours, c.hours, v => `${v}h`))}
        ${row('coins', 'Daily cap', select('engcap', CAPS, c.cap, v => v ? `$${v}` : 'None'))}
        ${row('target', 'Stop at break even', `<button type="button" class="switch ${c.breakEven ? 'on' : ''}" data-act="engBreakEven"></button>`)}
        ${row('refresh', 'Ping every', `<span class="chip">${e.pingEveryMin} min</span>`)}
      </div>
      <div>
        <div class="st-tiles eng-tiles">
          <div class="st-tile">${icon('dollar')}<b>${usd(st.spent)}</b><span>Spent today</span></div>
          <div class="st-tile">${icon('pulse')}<b>${st.pings}</b><span>Pings</span></div>
          <div class="st-tile">${icon('check')}<b>${st.pings ? Math.round((st.hits / st.pings) * 100) : 0}%</b><span>Hits</span></div>
        </div>
        <div class="chips eng-rates" title="${esc(e.rates.model)} per 1M tokens">
          <span class="chip">${icon('in')}Read ${price(e.rates.read)}</span>
          <span class="chip">${icon('out')}Write 5m ${price(e.rates.write5m)}</span>
          <span class="chip">${icon('out')}Write 1h ${price(e.rates.write1h)}</span>
          <span class="chip">${icon('zap')}${kept.length} kept warm</span>
        </div>
      </div>
    </div>
    ${e.sessions.length ? `<div class="eng-list">
      <div class="eng-row eng-head small muted"><span></span><span class="eng-name">Chat</span><span class="eng-num">Ping</span><span class="eng-num">Hour</span><span class="eng-num">Window</span><span class="eng-num">Even</span><span class="eng-num">Cold</span></div>
      ${e.sessions.slice(0, 12).map(sessionRow).join('')}
    </div>` : `<div class="small muted eng-empty">${icon('msg')}No Claude chats yet</div>`}`
  const save = patch => run(api('/api/settings', { method: 'PUT', body: { cacheEngine: { ...c, ...patch } } }), 'Saved').then(loadEngine).catch(() => {})
  $('#engttl', el).addEventListener('change', ev => save({ ttl: Number(ev.target.value) }))
  $('#enghours', el).addEventListener('change', ev => save({ hours: Number(ev.target.value) }))
  $('#engcap', el).addEventListener('change', ev => save({ cap: Number(ev.target.value) || null }))
  el.engineSave = save
  el.engineOn = c.enabled
  el.engineBreakEven = c.breakEven
}

on('engBreakEven', () => {
  const el = $('#engine')
  el?.engineSave?.({ breakEven: !el.engineBreakEven })
})

on('engToggle', () => {
  const el = $('#engine')
  el?.engineSave?.({ enabled: !el.engineOn })
})

pages.settings = (main, arg) => {
  section = SECTIONS.some(([id]) => id === arg) ? arg : SECTIONS[0][0]
  render(main)
}

const rerender = () => {
  const main = $('#main')
  if (main && location.hash.startsWith('#/settings')) render(main)
}

on('prefToggle', el => {
  setPref(el.dataset.key, !prefs()[el.dataset.key])
  rerender()
})
on('pickTheme', el => {
  setTheme(el.dataset.theme)
  rerender()
})
on('pickHud', el => {
  setHud(el.dataset.color)
  rerender()
})
on('prefTest', () => tung(true))
on('prefAsk', async () => {
  await askPermission()
  rerender()
})
on('prefPreview', () => {
  toast('Done · Sample task finished')
  setTimeout(() => toast('Failed · Sample build failed', 'bad'), 400)
  setTimeout(() => toast('Done · Another run finished'), 800)
})
