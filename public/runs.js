import { icon } from './icons.js'
import { $, $$, esc, api, fmt, usd, ago, shortPath, toast, run, modal, drawer, closeLayer, confirmBox, loading } from './core.js'
import { on, state, agentName, dot } from './shared.js'
import { subscribe, getRunMeta, ACTIVE, markRead } from './live.js'
import { md } from './md.js'
import { askPrompt } from './editor.js'
import { attachButton, attachList, bindAttach, filesHtml } from './attach.js'
import { agentPrefs, projectPrefs, saveAiPrefs } from './aiprefs.js'

export const PERM_LABELS = {
  claude: { auto: 'Auto', acceptEdits: 'Edits', plan: 'Plan only', bypassPermissions: 'Full access' },
  codex: { auto: 'Auto review', 'read-only': 'Read only', 'workspace-write': 'Workspace', full: 'Full access' }
}
export const effortSelect = (o, agent, value = '', name = 'data-f="effort"') => `<select ${name} title="Think level" style="width:auto"><option value="">Think</option>${(o?.efforts?.[agent] || []).map(x => `<option value="${x}" ${x === value ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`
const STATUS = { queued: ['on', 'clock'], running: ['on', 'refresh'], done: ['ok', 'check'], failed: ['bad', 'alert'], stopped: ['', 'stop'], interrupted: ['bad', 'alert'] }
const events = new Map()
const drafts = new Map()
let options = null

const loadOptions = async (force = false) => (options = !options || force ? await api('/api/runs/options') : options)
const tokensOf = r => r.tokens.input + r.tokens.output + r.tokens.cacheRead + r.tokens.cacheWrite
const statusChip = r => `<span class="chip ${STATUS[r.status]?.[0] || ''}">${icon(STATUS[r.status]?.[1] || 'clock')}${esc(r.status)}</span>`
const elapsed = r => {
  const end = ACTIVE.has(r.status) ? Date.now() : r.endedAt || Date.now()
  const s = Math.max(0, Math.round((end - (r.startedAt || r.createdAt)) / 1000))
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

function eventHtml(e, agent) {
  if (e.kind === 'user') return `<div class="msg user"><div class="who">${icon('msg')}You</div>${esc(e.text)}${filesHtml(e.files)}</div>`
  if (e.kind === 'text') return `<div class="msg assistant md"><div class="who">${icon('bot')}${esc(agentName(agent))}</div>${md(e.text)}</div>`
  if (e.kind === 'tool') return `<div class="msg tool">${e.sub ? '↳ ' : ''}<b>${esc(e.name)}</b> ${esc(e.text)}</div>`
  if (e.kind === 'result') return `<div class="msg result ${e.error ? 'err' : ''}">${esc(e.text)}</div>`
  if (e.kind === 'error') return `<div class="msg result err">${icon('alert')} ${esc(e.text)}</div>`
  if (e.kind === 'plan') return `<div class="msg meta">${e.items.map(i => `${i.done ? '☑' : '☐'} ${esc(i.text)}`).join('<br>')}</div>`
  if (e.kind === 'init') return `<div class="run-meta">${icon('zap')}${esc(e.model || 'default model')}${e.cwd ? ` · ${esc(e.cwd)}` : ''}</div>`
  if (e.kind === 'done') return `<div class="run-meta">${icon('check')}Turn done${e.cost ? ` · ${usd(e.cost)}` : ''}${e.ms ? ` · ${(e.ms / 1000).toFixed(1)}s` : ''}</div>`
  if (e.kind === 'compact') return `<div class="run-meta">${icon('layers')}Compacted ${fmt(e.before)} → ${fmt(e.after)}</div>`
  if (e.kind === 'status') return `<div class="run-meta">${icon('stop')}${esc(e.text)}</div>`
  if (e.kind === 'log') return `<div class="msg meta">${esc(e.text)}</div>`
  return ''
}

const draftHtml = id => drafts.get(id) ? `<div class="msg assistant draft">${esc(drafts.get(id))}<span class="caret"></span></div>` : ''

function streamHtml(id, agent) {
  const list = events.get(id) || []
  return list.map(e => eventHtml(e, agent)).join('') + draftHtml(id)
}

async function loadEvents(id) {
  if (events.has(id)) return
  const data = await api(`/api/runs/${id}`)
  events.set(id, data.events)
}

function headHtml(r, { compact = false } = {}) {
  const active = ACTIVE.has(r.status)
  return `<div class="run-head">
    ${dot(r.agent)}
    <div class="col" style="flex:1;min-width:0"><b class="ellipsis" title="${esc(r.title)}">${esc(r.title)}</b>
      <span class="small muted ellipsis">${esc(shortPath(r.project))} · ${esc(r.providerName)}${r.model ? ` · ${esc(r.model)}` : ''}</span></div>
    ${compact ? '' : `<span class="chip hide-sm">${icon('settings')}${esc(PERM_LABELS[r.agent]?.[r.permission] || r.permission)}</span>${r.effort ? `<span class="chip hide-sm" title="Think level">${icon('sparkles')}${esc(r.effort)}</span>` : ''}${r.worktree ? `<span class="chip hide-sm" title="Isolated worktree">${icon('branch')}</span>` : ''}`}
    <span class="chip" data-elapsed="${r.id}">${icon('clock')}${elapsed(r)}</span>
    ${cacheChip(r)}
    ${r.cost ? `<span class="chip">${usd(r.cost)}</span>` : tokensOf(r) ? `<span class="chip">${fmt(tokensOf(r))}</span>` : ''}
    ${statusChip(r)}
    ${active ? `<button class="btn sm icon danger" data-act="runStop" data-id="${r.id}" title="Stop">${icon('stop')}</button>` : `<button class="btn sm icon" data-act="runDelete" data-id="${r.id}" title="Delete">${icon('trash')}</button>`}
  </div>`
}

const clock = ms => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
const cacheLeft = c => c?.at ? c.at + (c.ttl || 5) * 60000 - Date.now() : -1
const keptTill = c => c.until > Date.now() ? new Date(c.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''
const cacheOf = r => !ACTIVE.has(r.status) && r.sessionId && r.cache?.tokens ? r.cache : null
const burnText = c => `${fmt(c.tokens)} tokens${c.cold != null ? ` ≈ ${usd(c.cold)}` : ''}`

function cacheChip(r) {
  const c = cacheOf(r)
  if (!c) return ''
  const left = cacheLeft(c)
  const kept = left > 0 && keptTill(c)
  if (kept) return `<span class="chip on" data-cache="${r.id}" title="Local cache engine keeps it warm till ${kept}${c.warm != null ? ` · reply ${usd(c.warm)}` : ''}">${icon('zap')}${kept}</span>`
  if (left > 0) return `<span class="chip ${left < 60000 ? 'warn' : 'on'}" data-cache="${r.id}" title="Prompt cache warm, replies are cheap${c.warm != null ? ` (${usd(c.warm)})` : ''}">${icon('flame')}${clock(left)}</span>`
  return `<span class="chip warn" data-cache="${r.id}" title="Cache expired. Next reply re-reads ${burnText(c)}">${icon('alert')}${fmt(c.tokens)}${c.cold != null ? ` · ${usd(c.cold)}` : ''}</span>`
}

const BIG_CHAT = 200000
const compactBtn = (c, id) => id && c.tokens >= BIG_CHAT ? `<button type="button" class="btn sm" data-act="runCompact" data-id="${id}" title="Summarize the chat so each reply re-reads less">${icon('layers')}Compact</button>` : ''

function cacheWarn(c, id) {
  if (!c) return ''
  const left = cacheLeft(c)
  const big = c.tokens >= BIG_CHAT
  if (left > 60000 || (left > 0 && keptTill(c))) return big ? `${icon('layers')}<span>Big chat · <b>${fmt(c.tokens)}</b> re-read each reply</span>${compactBtn(c, id)}` : ''
  if (left > 0) return `${icon('timer')}<span>Cache expires in <b>${clock(left)}</b>, reply now to keep it warm</span>${compactBtn(c, id)}`
  return `${icon('alert')}<span>Cache expired · next reply burns <b>${burnText(c)}</b>${c.warm != null ? ` <span class="muted">(warm ${usd(c.warm)})</span>` : ''}</span>${compactBtn(c, id)}`
}

const cacheWarnHtml = r => `<div class="cache-warn" data-cachewarn="${r.id}">${cacheWarn(cacheOf(r), r.id)}</div>`

const canReply = r => !ACTIVE.has(r.status) && Boolean(r.sessionId)
const replyHint = r => ACTIVE.has(r.status) ? (r.status === 'queued' ? 'Queued, type your next message' : 'Working, type your next message') : r.sessionId ? 'Reply' : 'No session to continue'

function replyHtml(r) {
  const open = ACTIVE.has(r.status) || r.sessionId
  return `<form class="run-reply" data-id="${r.id}">
    ${cacheWarnHtml(r)}
    ${attachList()}
    ${attachButton()}
    <textarea rows="1" placeholder="${replyHint(r)}" ${open ? '' : 'disabled'}></textarea>
    <button class="btn primary icon send-btn" ${canReply(r) ? '' : 'disabled'} title="Send">${icon('send')}</button>
  </form>`
}

function panelHtml(r, opts) {
  return `<div class="run-panel" data-run="${r.id}">${headHtml(r, opts)}<div class="run-stream" data-stream="${r.id}">${streamHtml(r.id, r.agent)}</div>${replyHtml(r)}</div>`
}

const scrollDown = el => {
  if (el) el.scrollTop = el.scrollHeight
}

function bindReply(root) {
  $$('.run-reply', root).forEach(form => {
    const ta = $('textarea', form)
    const files = bindAttach({ button: $('.attach-btn', form), list: $('.attach-list', form), field: ta })
    ta.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        form.requestSubmit()
      }
    })
    ta.addEventListener('input', () => {
      ta.style.height = 'auto'
      ta.style.height = `${Math.min(160, ta.scrollHeight + 2)}px`
    })
    form.addEventListener('submit', async e => {
      e.preventDefault()
      const text = ta.value.trim()
      const btn = $('.send-btn', form)
      if ((!text && !files.count()) || btn.disabled) return
      if (files.busy()) return toast('Still uploading', 'bad')
      btn.disabled = true
      const out = await run(api(`/api/runs/${form.dataset.id}/reply`, { method: 'POST', body: { text, attachments: files.paths() } })).catch(() => null)
      if (!out) return (btn.disabled = !canReply(getRunMeta(form.dataset.id) || {}))
      files.clear()
      ta.value = ''
      ta.style.height = 'auto'
    })
  })
}

function refreshPanel(id) {
  const r = getRunMeta(id)
  $$(`.run-panel[data-run="${id}"]`).forEach(panel => {
    if (!r) return panel.remove()
    const compact = panel.closest('.run-grid') != null
    const head = $('.run-head', panel)
    head.outerHTML = headHtml(r, { compact })
    const form = $('.run-reply', panel)
    const ta = $('textarea', form)
    ta.placeholder = replyHint(r)
    ta.disabled = !(ACTIVE.has(r.status) || r.sessionId)
    $('.cache-warn', form).innerHTML = cacheWarn(cacheOf(r), id)
    $('.send-btn', form).disabled = !canReply(r)
  })
}

export async function openRunDrawer(id) {
  const r = getRunMeta(id)
  if (!r) return toast('Run not found', 'bad')
  drawer(r.title, loading(), { sub: esc(agentName(r.agent)), docked: true, cls: 'run-drawer' })
  await loadEvents(id).catch(() => {})
  const body = $('.drawer-body')
  if (!body || getRunMeta(id) == null) return
  body.innerHTML = panelHtml(getRunMeta(id))
  if (!ACTIVE.has(getRunMeta(id).status)) markRead(id)
  $$('.run-stream', body).forEach(scrollDown)
  bindReply(body)
}

const queued = new Map()
let frame = 0

function paintStreams() {
  frame = 0
  for (const [id, fresh] of queued) {
    const meta = getRunMeta(id)
    const draft = drafts.get(id)
    $$(`[data-stream="${id}"]`).forEach(stream => {
      const stick = stream.scrollTop + stream.clientHeight >= stream.scrollHeight - 40
      let box = $('.draft', stream)
      if (fresh.length) {
        box?.remove()
        box = null
        stream.insertAdjacentHTML('beforeend', fresh.map(e => eventHtml(e, meta?.agent)).join(''))
      }
      if (draft && box) box.firstChild.nodeValue = draft
      else if (draft) stream.insertAdjacentHTML('beforeend', draftHtml(id))
      else box?.remove()
      if (stick) scrollDown(stream)
    })
  }
  queued.clear()
}

subscribe('run.event', ({ id, event }) => {
  const list = events.get(id)
  if (!queued.has(id)) queued.set(id, [])
  if (event.kind === 'delta') drafts.set(id, (drafts.get(id) || '') + event.text)
  else {
    if (event.kind === 'text' || event.kind === 'done' || event.kind === 'error') drafts.delete(id)
    if (list) {
      list.push(event)
      queued.get(id).push(event)
    }
  }
  frame ||= requestAnimationFrame(paintStreams)
})

subscribe('run.update', ({ run: r }) => {
  if (!$(`[data-run="${r.id}"]`)) return
  refreshPanel(r.id)
  if (!ACTIVE.has(r.status) && !document.hidden) markRead(r.id)
})

subscribe('run.delete', ({ id }) => {
  events.delete(id)
  if ($(`.run-drawer [data-run="${id}"]`)) closeLayer()
})

setInterval(() => {
  $$('[data-elapsed]').forEach(el => {
    const r = getRunMeta(el.dataset.elapsed)
    if (r && ACTIVE.has(r.status)) el.innerHTML = `${icon('clock')}${elapsed(r)}`
  })
  $$('[data-cache]').forEach(el => {
    const r = getRunMeta(el.dataset.cache)
    const html = r ? cacheChip(r) : ''
    if (html !== el.outerHTML) el.outerHTML = html
  })
  $$('[data-cachewarn]').forEach(el => {
    const r = getRunMeta(el.dataset.cachewarn)
    const html = r ? cacheWarn(cacheOf(r), r.id) : ''
    if (html !== el.innerHTML) el.innerHTML = html
  })
}, 1000)

on('runOpen', el => openRunDrawer(el.dataset.id))
on('runCompact', el => run(api(`/api/runs/${el.dataset.id}/reply`, { method: 'POST', body: { text: '/compact' } }), 'Compacting'))
on('runStop', el => run(api(`/api/runs/${el.dataset.id}/stop`, { method: 'POST' }), 'Stopping'))
on('runDelete', async el => {
  if (!await confirmBox('Delete run', 'Delete this run and its log? The agent session stays in History.')) return
  await run(api(`/api/runs/${el.dataset.id}`, { method: 'DELETE' }), 'Deleted')
  closeLayer()
})

function agentRow(o, row = {}) {
  const agent = row.agent || 'claude'
  const providers = o.providers.filter(p => p.agent === agent)
  const provider = providers.find(p => p.id === row.providerId) || providers[0]
  const def = o.defaults[agent]
  const models = provider?.models || []
  const model = row.model ?? ''
  return `<div class="agent-row" data-row>
    <select data-f="agent">${['claude', 'codex'].map(a => `<option value="${a}" ${a === agent ? 'selected' : ''}>${esc(agentName(a))}</option>`).join('')}</select>
    <select data-f="providerId">${providers.map(p => `<option value="${p.id}" ${p.id === provider?.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    <input class="input mono" data-f="model" list="models-${agent}-${provider?.id}" value="${esc(model)}" placeholder="${esc(def ? `${def}` : 'default model')}">
    <datalist id="models-${agent}-${provider?.id}">${models.map(m => `<option value="${esc(m)}">`).join('')}</datalist>
    <select data-f="permission">${o.permissions[agent].map(p => `<option value="${p}" ${p === (row.permission || 'auto') ? 'selected' : ''}>${esc(PERM_LABELS[agent][p])}</option>`).join('')}</select>
    ${effortSelect(o, agent, row.effort)}
    <button type="button" class="btn sm icon" data-rm title="Remove">${icon('x')}</button>
  </div>`
}

const rowValue = row => Object.fromEntries($$('[data-f]', row).map(f => [f.dataset.f, f.value.trim()]))

export async function openNewRun(prefill = {}) {
  const [o, projects, sessions] = await Promise.all([loadOptions(true), api('/api/projects/known'), api('/api/sessions')])
  const startProject = prefill.project || state.ui.lastProject || ''
  const savedRow = (project, agent) => agent ? agentPrefs(project, agent) : projectPrefs(project)
  const rows = (prefill.agents || [{ agent: prefill.agent }]).map(r => ({ ...savedRow(startProject, r.agent), ...Object.fromEntries(Object.entries(r).filter(([, v]) => v)) }))
  const m = modal('New run', `
    <div class="field"><label>${icon('folder')} Project</label><input class="input mono" id="rproject" list="rprojects" value="${esc(startProject)}" placeholder="~/MyWork/..."><datalist id="rprojects">${projects.filter(p => p.exists !== false).map(p => `<option value="${esc(p.path)}">${esc(p.name)}</option>`).join('')}</datalist></div>
    <div class="field"><label class="row" style="gap:6px">${icon('msg')} Prompt<span class="sp" style="flex:1"></span>${attachButton()}</label><textarea id="rprompt" rows="6">${esc(prefill.prompt || '')}</textarea>${attachList()}</div>
    <div class="field"><label>${icon('bot')} Agents</label><div id="rrows">${rows.map(r => agentRow(o, r)).join('')}</div>
      <button type="button" class="btn sm" id="radd" style="width:fit-content;margin-top:6px">${icon('plus')}Add agent</button></div>
    <div class="row" style="gap:16px;flex-wrap:wrap">
      <label class="row small" style="gap:8px"><button type="button" class="switch" id="rworktree"></button>${icon('branch')}Isolated worktree</label>
      <label class="row small" style="gap:8px;flex:1;min-width:220px" id="rresumewrap">${icon('history')}<select id="rresume" style="height:32px"></select></label>
    </div>
    <div class="cache-warn" id="rcache"></div>`, `<label class="small muted row" style="gap:6px;order:-1;margin-right:auto" title="Runs at once">${icon('zap')}<select id="rparallel" style="width:64px;height:34px">${[1, 2, 3, 4, 5, 6, 8].map(n => `<option ${n === o.maxParallel ? 'selected' : ''}>${n}</option>`).join('')}</select></label><button type="button" class="btn" data-act="providers">${icon('globe')}<span class="hide-sm">Providers</span></button><button class="btn primary" id="ok">${icon('play')}Start</button>`)
  $('#rparallel', m).addEventListener('change', e => run(api('/api/settings', { method: 'PUT', body: { maxParallel: Number(e.target.value) } }), `Up to ${e.target.value} at once`))
  m.classList.add('wide')
  const rowsEl = $('#rrows', m)
  const wt = $('#rworktree', m)
  const sync = () => {
    const all = $$('[data-row]', m)
    if (all.length > 1 && !wt.dataset.touched) wt.classList.add('on')
    all.forEach(r => {
      $('[data-rm]', r).style.visibility = all.length > 1 ? 'visible' : 'hidden'
    })
    const single = all.length === 1
    $('#rresumewrap', m).style.display = single ? '' : 'none'
    if (!single) return
    const agent = rowValue(all[0]).agent
    const project = $('#rproject', m).value.trim()
    const list = sessions.filter(s => s.agent === agent && project && shortPath(s.project) === shortPath(project.replace(/\/$/, ''))).slice(0, 15)
    const current = $('#rresume', m).value || prefill.resume || ''
    const sid = s => s.agent === 'claude' ? (s.file || '').split('/').pop().replace(/\.jsonl$/, '') : s.session
    $('#rresume', m).innerHTML = `<option value="">New session</option>${list.map(s => `<option value="${esc(sid(s))}" ${sid(s) === current ? 'selected' : ''}>↻ ${esc((s.title || s.firstPrompt || 'Session').slice(0, 60))} · ${ago(s.end)}</option>`).join('')}${current && !list.some(s => sid(s) === current) ? `<option value="${esc(current)}" selected>↻ ${esc(current.slice(0, 12))}…</option>` : ''}`
  }
  const resumeInfo = async () => {
    const box = $('#rcache', m)
    const sid = $('#rresume', m).value
    const all = $$('[data-row]', m)
    box.innerHTML = ''
    if (!sid || all.length !== 1) return
    const c = await api(`/api/sessions/${rowValue(all[0]).agent}/context?id=${encodeURIComponent(sid)}`).catch(() => null)
    if ($('#rresume', m).value === sid && c) box.innerHTML = cacheWarn(c)
  }
  $('#rresume', m).addEventListener('change', resumeInfo)
  rowsEl.addEventListener('change', e => {
    const row = e.target.closest('[data-row]')
    if (e.target.dataset.f === 'agent' || e.target.dataset.f === 'providerId') {
      const v = rowValue(row)
      row.outerHTML = agentRow(o, e.target.dataset.f === 'agent' ? savedRow($('#rproject', m).value, v.agent) : { ...v, model: '' })
    }
    sync()
  })
  rowsEl.addEventListener('click', e => {
    if (!e.target.closest('[data-rm]')) return
    e.target.closest('[data-row]').remove()
    sync()
  })
  $('#radd', m).onclick = () => {
    const last = $$('[data-row]', m).pop()
    const agent = last && rowValue(last).agent === 'claude' ? 'codex' : 'claude'
    rowsEl.insertAdjacentHTML('beforeend', agentRow(o, { agent }))
    sync()
  }
  wt.onclick = () => {
    wt.dataset.touched = '1'
    wt.classList.toggle('on')
  }
  if (prefill.worktree) wt.classList.add('on')
  $('#rproject', m).addEventListener('change', () => {
    const all = $$('[data-row]', m)
    if (all.length === 1) all[0].outerHTML = agentRow(o, savedRow($('#rproject', m).value))
    sync()
    resumeInfo()
  })
  sync()
  resumeInfo()
  $('#rprompt', m).focus()
  const files = bindAttach({ button: $('.attach-btn', m), list: $('.attach-list', m), field: $('#rprompt', m), items: prefill.files || [] })
  $('#ok', m).onclick = async () => {
    if (files.busy()) return toast('Still uploading', 'bad')
    const project = $('#rproject', m).value.trim()
    const agents = $$('[data-row]', m).map(rowValue)
    const body = { project, prompt: $('#rprompt', m).value, attachments: files.paths(), worktree: wt.classList.contains('on'), resume: agents.length === 1 ? $('#rresume', m).value || null : null, source: prefill.source || null, agents }
    const out = await run(api('/api/runs', { method: 'POST', body })).catch(() => null)
    if (!out) return
    state.ui.lastProject = project
    saveAiPrefs(project, agents)
    toast(`Started ${out.length} run${out.length > 1 ? 's' : ''}`)
    files.clear()
    closeLayer()
    openRunDrawer(out[0].id)
  }
}

on('runNew', () => openNewRun())

on('providers', async () => {
  const o = await loadOptions(true)
  const m = modal('Providers', `
    <div class="list" style="margin-bottom:14px">${o.providers.map(p => `
      <div class="item" style="cursor:default">${dot(p.agent)}
        <div class="col" style="flex:1;min-width:0"><b>${esc(p.name)}</b><span class="small muted ellipsis">${esc(agentName(p.agent))}${p.baseUrl ? ` · ${esc(p.baseUrl)}` : p.local ? ' · local' : ' · login'}${p.models.length ? ` · ${p.models.length} models` : ''}</span></div>
        ${p.hasKey ? `<span class="chip ok">${icon('check')}key</span>` : ''}
        ${p.builtin ? '<span class="chip">Built in</span>' : `<button class="btn sm icon danger" data-pdel="${esc(p.id)}" title="Delete">${icon('trash')}</button>`}
      </div>`).join('')}</div>
    <div class="section-title">${icon('plus')}Add provider</div>
    <div class="grid g2" style="gap:10px">
      <div class="field"><label>Agent</label><select id="pagent"><option value="claude">Claude Code</option><option value="codex">Codex</option></select></div>
      <div class="field"><label>Name</label><input class="input" id="pname" placeholder="OpenRouter"></div>
    </div>
    <div class="field"><label>Base URL</label><input class="input mono" id="purl" placeholder="https://"></div>
    <div class="field"><label>API key</label><input class="input mono" id="pkey" type="password" autocomplete="off"></div>
    <div class="field"><label>Models</label><input class="input mono" id="pmodels" placeholder="model-a, model-b"></div>
    <div class="field" id="pclaude"><label>Auth</label><select id="pauth"><option value="bearer">Bearer token</option><option value="x-api-key">x-api-key</option></select></div>
    <div class="field" id="pcodex" hidden><label>API style</label><select id="pwire"><option value="responses">Responses</option><option value="chat">Chat completions</option></select></div>`,
  `<button class="btn primary" id="ok">${icon('save')}Save</button>`)
  $('#pagent', m).onchange = e => {
    $('#pclaude', m).hidden = e.target.value !== 'claude'
    $('#pcodex', m).hidden = e.target.value !== 'codex'
  }
  $$('[data-pdel]', m).forEach(b => b.onclick = async () => {
    await run(api('/api/providers', { method: 'DELETE', body: { id: b.dataset.pdel } }), 'Deleted')
    closeLayer()
    options = null
  })
  $('#ok', m).onclick = async () => {
    const body = { agent: $('#pagent', m).value, name: $('#pname', m).value, baseUrl: $('#purl', m).value, key: $('#pkey', m).value, models: $('#pmodels', m).value, authHeader: $('#pauth', m).value, wireApi: $('#pwire', m).value }
    const out = await run(api('/api/providers', { method: 'POST', body }), 'Provider saved').catch(() => null)
    if (!out) return
    options = null
    closeLayer()
  }
})

const TASK_PROMPT = (text, project) => `Work on this task in ${project}:\n${text}\n\nRead PLAN.md and TASKS.md first. Tick the task in TASKS.md when it is done.`
const FOLLOW_PROMPT = (text, file) => `Follow up on this item:\n${text}\n\nThe context is in ${file}. Read it first. Tick the item there when it is done.`

on('runTask', el => openNewRun({ project: el.dataset.project, prompt: TASK_PROMPT(el.dataset.text, el.dataset.project), source: { kind: 'task', label: el.dataset.text } }))
on('runFollowup', el => openNewRun({ project: el.dataset.project, prompt: FOLLOW_PROMPT(el.dataset.text, el.dataset.file), source: { kind: 'followup', label: el.dataset.text, file: el.dataset.file } }))
on('runProject', el => openNewRun({ project: el.dataset.project }))
on('askLines', el => {
  const box = el.closest('.drawer')
  const sel = box?.editor?.selection()
  const dirty = box?.querySelector('#save') && !box.querySelector('#save').disabled
  if (dirty && !window.confirm('Discard unsaved changes?')) return
  openNewRun({ prompt: askPrompt(el.dataset.path, sel) })
})
on('runLog', el => openNewRun({ project: el.dataset.project, prompt: `Continue the work recorded in ${el.dataset.file}. Read it first, then do the open follow-ups.`, source: { kind: 'log', label: el.dataset.title, file: el.dataset.file } }))
on('continueSession', el => {
  const { agent, id, project, sid } = el.dataset
  const sessionId = sid || (agent === 'claude' ? id.split('/').pop().replace(/\.jsonl$/, '') : (id.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/) || [])[1])
  openNewRun({ project, agents: [{ agent }], resume: sessionId })
})
