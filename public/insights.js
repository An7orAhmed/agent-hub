import { icon } from './icons.js'
import { $, $$, esc, api, fmt, usd, pct, ago, run, modal, closeLayer, loading, empty, confirmBox } from './core.js'
import { stackedBars, hbars, heatmap, meter } from './charts.js'
import { AGENT_SERIES, on, agentName, dot, chartWidth, top, pages, fillDays, nav } from './shared.js'

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const PERIODS = { daily: 'Today', weekly: 'This week', monthly: 'This month' }

const kpi = (ic, k, v, s = '') => `<div class="tile"><div class="k">${icon(ic)}${k}</div><div class="v">${v}</div><div class="s">${s || '&nbsp;'}</div></div>`

function delta(now, before) {
  if (!before) return ''
  const change = (now - before) / before
  return `<span class="delta ${change > 0 ? 'up' : 'down'}">${change > 0 ? '▲' : '▼'} ${pct(Math.abs(change))}</span>`
}

export function budgetCard(list, { compact = false } = {}) {
  const rows = list.filter(b => b.budget || !compact)
  if (!rows.length) return ''
  return `<div class="card${compact ? '' : ' section'}">
    <h3>${icon('gauge')}Budgets<span class="sp"></span><button class="btn sm" data-act="settings">${icon('settings')}<span class="hide-sm">Edit</span></button></h3>
    <div class="col" style="gap:12px">${rows.map(b => {
      const isTokens = b.budget?.unit === 'tokens'
      const used = isTokens ? fmt(b.used.tokens) : usd(b.used.cost)
      const limit = b.budget ? (isTokens ? fmt(b.budget.limit) : usd(b.budget.limit)) : null
      return `<div class="col" style="gap:6px">
        <div class="row small"><b>${PERIODS[b.period]}</b><span class="sp"></span><span>${used}${limit ? ` / ${limit}` : ''}</span>${b.budget ? `<span class="chip ${b.pct >= 1 ? 'bad' : b.pct >= 0.8 ? '' : 'ok'}">${pct(b.pct)}</span>` : '<span class="chip">No limit</span>'}</div>
        ${b.budget ? meter(b.pct) : ''}
      </div>`
    }).join('')}</div>
  </div>`
}

pages.insights = async main => {
  const actions = `<button class="btn" data-act="settings">${icon('gauge')}<span class="hide-sm">Budgets</span></button><button class="btn" data-act="prices">${icon('dollar')}<span class="hide-sm">Prices</span></button>`
  main.innerHTML = top('Insights', { actions }) + loading()
  const [ins, usage, budgets] = await Promise.all([api('/api/insights'), api('/api/usage'), api('/api/budgets')])
  const series = Object.keys(AGENT_SERIES).filter(k => usage.agents.some(a => a.agent === k)).map(k => ({ key: k, label: agentName(k), color: AGENT_SERIES[k] }))
  const costDays = fillDays(usage.days, 30).map(d => ({ date: d.date, ...(d.costByAgent || {}) }))
  const unpriced = usage.models.filter(m => !m.priced)
  const a = ins.averages
  main.innerHTML = top('Insights', { actions }) + `
    <div class="kpis">
      ${kpi('dollar', 'This month', usd(ins.month.cost), `≈ ${usd(ins.month.projected)} by month end`)}
      ${kpi('trend', 'Last 7 days', usd(ins.last7.cost), `${fmt(ins.last7.tokens)} tokens ${delta(ins.last7.tokens, ins.prev7.tokens)}`)}
      ${kpi('flame', 'Streak', `${ins.streak.current}d`, `best ${ins.streak.longest}d · ${ins.streak.activeDays} active days`)}
      ${kpi('db', 'Cache hit', pct(ins.cacheHit), `${pct(ins.outputShare, 1)} output`)}
      ${kpi('wrench', 'Tool calls', fmt(ins.toolCalls), `${pct(ins.errorRate, 1)} errors`)}
      ${kpi('clock', 'Avg session', `${Math.round(a.minutes)}m`, `${fmt(a.tokens)} tokens · ${usd(a.cost)}`)}
      ${kpi('msg', 'Per prompt', usd(a.costPerPrompt), `${a.prompts.toFixed(1)} prompts per session`)}
      ${ins.busiest ? kpi('sun', 'Busiest day', fmt(ins.busiest.tokens), `${esc(ins.busiest.date)} · ${usd(ins.busiest.cost)}`) : ''}
    </div>
    ${budgetCard(budgets)}
    <div class="card section" id="burn"><h3>${icon('flame')}Token burn</h3>${loading()}</div>
    <div class="card section">
      <h3>${icon('clock')}When you work<span class="sp"></span><span class="chip">${icon('flame')}${DAYS[ins.peakDay]}</span><span class="chip">${icon('clock')}${String(ins.peakHour).padStart(2, '0')}:00</span></h3>
      ${ins.heat.flat().some(Boolean) ? heatmap(ins.heat) : empty('clock', 'No activity yet')}
    </div>
    <div class="card section">
      <h3>${icon('dollar')}Cost per day · 30 days</h3>
      ${stackedBars(costDays, series, { width: chartWidth(), format: usd })}
      ${unpriced.length ? `<div class="chips" style="margin-top:10px"><span class="small muted">No price</span>${unpriced.map(m => `<button class="chip" data-act="prices">${esc(m.model)}</button>`).join('')}</div>` : ''}
    </div>
    <div class="grid g2 section">
      <div class="card"><h3>${icon('wrench')}Top tools</h3>${ins.tools.length ? hbars(ins.tools, { label: t => t.name, value: t => t.count, limit: 10 }) : empty('wrench', 'No tool calls')}</div>
      <div class="card"><h3>${icon('brain')}Cost by model</h3>${hbars(usage.models.filter(m => m.cost), { label: m => m.model, value: m => m.cost, format: usd }) || empty('dollar', 'No priced usage')}</div>
    </div>
    <div class="grid g2 section">
      <div class="card"><h3>${icon('folder')}Cost by project</h3>${hbars(usage.projects.filter(p => p.cost), { label: p => p.project.split('/').slice(-2).join('/'), title: p => p.project, value: p => p.cost, format: usd }) || empty('folder', 'No priced usage')}</div>
      <div class="card"><h3>${icon('coins')}Costliest sessions</h3><div class="list">${ins.topSessions.map(s => `
        <div class="item" data-act="session" data-agent="${s.agent}" data-id="${esc(s.file || '')}" data-sid="${esc(s.session || '')}" data-project="${esc(s.project)}" data-title="${esc(s.title)}">
          ${dot(s.agent)}<div class="col" style="flex:1"><span class="ellipsis">${esc(s.title)}</span><span class="small muted ellipsis">${esc(s.project)} · ${ago(s.end)}</span></div>
          <span class="chip">${usd(s.cost)}</span>
        </div>`).join('') || empty('coins', 'No sessions')}</div></div>
    </div>`
  loadBurn()
}

const KIND_ICON = { context: 'file', memory: 'brain', skills: 'sparkles', skill: 'sparkles', plugin: 'plug', mcp: 'puzzle', hook: 'zap' }
const LEVEL = { high: ['bad', 'High'], mid: ['', 'Medium'], low: ['ok', 'Low'] }
const k = n => n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n)

function burnAction(a) {
  if (!a) return ''
  const data = Object.entries(a).filter(([key]) => key !== 'label' && key !== 'act').map(([key, v]) => `data-${key}="${esc(v)}"`).join(' ')
  return `<button class="btn sm ${a.act.startsWith('burn') ? 'danger' : ''}" data-act="${a.act}" ${data}>${esc(a.label)}</button>`
}

function burnRow(f) {
  const [cls, label] = LEVEL[f.level]
  return `<div class="item burn-row">
    <span class="burn-lvl ${f.level}" title="${label}"></span>
    ${icon(KIND_ICON[f.kind] || 'wrench', 'muted')}
    <div class="col" style="flex:1;min-width:0"><span class="ellipsis"><b>${esc(f.title)}</b>${f.agent !== 'claude' ? ` · ${esc(agentName(f.agent))}` : ''}</span><span class="small muted ellipsis" title="${esc(f.detail)}">${esc(f.detail)}</span><span class="small burn-tip">${esc(f.tip)}</span></div>
    ${f.tokens ? `<span class="chip ${cls}" title="Estimated tokens">~${k(f.tokens)} / ${f.per}</span>` : f.unused ? '<span class="chip bad">unused</span>' : ''}
    ${burnAction(f.action)}
  </div>`
}

let burnAll = false

async function loadBurn() {
  const el = $('#burn')
  const b = await api('/api/burn').catch(e => ({ error: e.message }))
  if (!el?.isConnected) return
  if (b.error) return (el.innerHTML = `<h3>${icon('flame')}Token burn</h3>${empty('alert', b.error)}`)
  const shown = burnAll ? b.findings : b.findings.filter(f => f.level !== 'low').slice(0, 8)
  const hidden = b.findings.length - shown.length
  el.innerHTML = `<h3>${icon('flame')}Token burn<span class="sp"></span>
      ${b.baseline.map(x => `<span class="chip" title="Median context at the first turn, ${x.sessions} sessions in 30 days">${dot(x.agent)}starts at ~${k(x.median)}</span>`).join('')}
      ${b.staticTokens ? `<span class="chip bad" title="Fixable tokens loaded every session">${icon('flame')}~${k(b.staticTokens)} fixable</span>` : ''}
    </h3>
    ${b.tips.map(t => `<div class="burn-tipbox ${t.level}">${icon('alert')}<span>${esc(t.text)}</span></div>`).join('')}
    <div class="grid g2" style="margin-top:10px">
      <div><div class="pp-title">${icon('layers')}Loaded every session</div>
        <div class="list">${shown.map(burnRow).join('') || empty('check', 'Nothing heavy')}</div>
        ${hidden > 0 || burnAll ? `<button class="btn sm" data-act="burnMore" style="margin-top:8px">${burnAll ? 'Show less' : `Show ${hidden} more`}</button>` : ''}
      </div>
      <div><div class="pp-title">${icon('wrench')}Tool output · 30 days</div>
        ${b.tools.length ? `<div class="list">${b.tools.map(t => `<div class="item burn-row">
          <div class="col" style="flex:1;min-width:0"><span class="ellipsis mono" title="${esc(t.name)}">${esc(t.name)}</span><span class="small muted">${fmt(t.calls)} calls · ~${k(t.perCall)} per call</span><span class="small burn-tip">${esc(t.tip)}</span></div>
          <span class="chip">~${k(t.tokens)}</span>
        </div>`).join('')}</div>` : empty('wrench', b.scanned ? 'No heavy tools' : 'Rescanning sessions')}
      </div>
    </div>`
}

on('burnMore', () => {
  burnAll = !burnAll
  loadBurn()
})
on('burnPlugin', async el => {
  if (!await confirmBox('Disable plugin', `Turn off ${el.dataset.id}? You can turn it back on in Extensions.`, 'Disable')) return
  await run(api('/api/plugins/toggle', { method: 'POST', body: { id: el.dataset.id, enabled: false } }), 'Plugin disabled')
  loadBurn()
})
on('burnMcp', async el => {
  if (!await confirmBox('Disable MCP server', `Turn off ${el.dataset.name}? You can turn it back on in Extensions.`, 'Disable')) return
  await run(api('/api/mcp/toggle', { method: 'POST', body: { agent: el.dataset.agent, name: el.dataset.name, enabled: false } }), 'Server disabled')
  loadBurn()
})
on('page', el => {
  location.hash = `#/${el.dataset.page}`
})

on('settings', async () => {
  const s = await api('/api/settings')
  const row = (period, label) => {
    const b = s.budgets[period]
    return `<div class="field"><label>${label}</label><div class="row">
      <input class="input" type="number" min="0" step="any" id="b-${period}" value="${b?.limit ?? ''}" placeholder="No limit">
      <select id="u-${period}" style="width:130px"><option value="usd" ${b?.unit !== 'tokens' ? 'selected' : ''}>USD</option><option value="tokens" ${b?.unit === 'tokens' ? 'selected' : ''}>Tokens</option></select>
    </div></div>`
  }
  const m = modal('Budgets', `${row('daily', 'Daily')}${row('weekly', 'Weekly')}${row('monthly', 'Monthly')}
    <div class="field"><label>Live session window · minutes</label><input class="input" type="number" min="1" max="120" id="live" value="${s.liveMinutes}"></div>`, `<button class="btn primary" id="ok">${icon('save')}Save</button>`)
  $('#ok', m).onclick = async () => {
    const budgets = Object.fromEntries(Object.keys(PERIODS).map(p => [p, { limit: Number($(`#b-${p}`, m).value), unit: $(`#u-${p}`, m).value }]))
    const out = await run(api('/api/settings', { method: 'PUT', body: { budgets, liveMinutes: Number($('#live', m).value) } }), 'Saved').catch(() => null)
    if (!out) return
    closeLayer()
    nav.route()
  }
})

on('prices', async () => {
  const [p, usage] = await Promise.all([api('/api/prices'), api('/api/usage')])
  const models = [...new Set([...usage.models.map(m => m.model), ...Object.keys(p.custom)])]
  const fields = ['input', 'output', 'cacheRead', 'cacheWrite']
  const priceOf = model => p.custom[model] || p.defaults[model.replace(/^.*\//, '')] || null
  const m = modal('Prices · $ per 1M tokens', `
    <div style="overflow:auto"><table><thead><tr><th>Model</th><th class="n">In</th><th class="n">Out</th><th class="n">Cache read</th><th class="n">Cache write</th></tr></thead>
    <tbody>${models.map(model => {
      const price = priceOf(model)
      return `<tr data-model="${esc(model)}"><td class="mono ellipsis" style="max-width:180px" title="${esc(model)}">${esc(model)}${p.custom[model] ? ' <span class="chip on">custom</span>' : ''}</td>${fields.map(f => `<td class="n"><input class="input" type="number" min="0" step="any" data-f="${f}" value="${price ? price[f] : ''}" placeholder="–" style="width:78px;height:30px;padding:0 6px;text-align:right"></td>`).join('')}</tr>`
    }).join('')}</tbody></table></div>`, `<button class="btn primary" id="ok">${icon('save')}Save</button>`)
  $('#ok', m).onclick = async () => {
    const custom = { ...p.custom }
    for (const tr of $$('tr[data-model]', m)) {
      const model = tr.dataset.model
      const values = Object.fromEntries($$('input', tr).map(i => [i.dataset.f, i.value === '' ? null : Number(i.value)]))
      const filled = Object.values(values).some(v => v != null)
      const base = priceOf(model)
      const changed = fields.some(f => (values[f] ?? null) !== (base ? base[f] : null))
      if (!filled) delete custom[model]
      else if (changed || custom[model]) custom[model] = Object.fromEntries(fields.map(f => [f, values[f] || 0]))
    }
    const out = await run(api('/api/prices', { method: 'PUT', body: { custom } }), 'Prices saved').catch(() => null)
    if (!out) return
    await api('/api/rescan', { method: 'POST' })
    closeLayer()
    nav.route()
  }
})

let liveTimer = null

export function startLivePoll(render) {
  clearInterval(liveTimer)
  liveTimer = setInterval(async () => {
    if (!document.getElementById('live')) return clearInterval(liveTimer)
    render(await api('/api/live').catch(() => []))
  }, 20000)
}

export function liveCard(list) {
  if (!list.length) return `<div class="card row" id="live"><span class="dot"></span><span class="small muted">No active sessions</span></div>`
  return `<div class="card" id="live"><h3><span class="live-dot"></span>Live now<span class="chip">${list.length}</span></h3><div class="list">${list.map(s => `
    <div class="item" data-act="session" data-agent="${s.agent}" data-id="${esc(s.file || '')}" data-sid="${esc(s.session || '')}" data-project="${esc(s.project)}" data-title="${esc(s.title)}">
      ${dot(s.agent)}<div class="col" style="flex:1"><span class="ellipsis">${esc(s.title)}</span><span class="small muted ellipsis">${esc(s.project)} · ${ago(s.end)} · ${s.prompts} prompts</span></div>
      <span class="chip">${icon('coins')}${fmt(s.tokens)}</span><span class="chip">${usd(s.cost)}</span>
    </div>`).join('')}</div></div>`
}

export const refreshLive = list => {
  const el = document.getElementById('live')
  if (el) el.outerHTML = liveCard(list)
}

