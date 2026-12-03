import './drafts.js'
import { icon } from './icons.js'
import { $, $$, esc, api, fmt, usd, bytes, ago, shortPath, toast, run, drawer, modal, closeLayer, confirmBox, loading, empty, debounce } from './core.js'
import { stackedBars, hbars } from './charts.js'
import { PAGES, MODE_LABELS, AGENT_SERIES, state, on, agentOf, agentName, dot, avatar, chartWidth, top, match, pages, fillDays, renderSide, bindSearch, openFile, agentPicker, bindPicker, nav, handlers, setFull } from './shared.js'
import { budgetCard, liveCard, refreshLive, startLivePoll } from './insights.js'
import './tracker.js'
import './runs.js'
import './notify.js'
import './settingspage.js'
import { connect, subscribe, activeCount } from './live.js'
import { installBadge, manageTab } from './manage.js'
import './home.js'
import { extTabs } from './extensions.js'


pages.overview = async (main, arg) => {
  const actions = `<button class="btn" data-act="prices">${icon('dollar')}<span class="hide-sm">Prices</span></button><button class="btn icon" data-act="csv" title="Export CSV">${icon('download')}</button>`
  main.innerHTML = top('Overview', { actions }) + loading()
  const [u, sessions, mcp, skills, plugins, savers, liveList, budgets] = await Promise.all([
    api('/api/usage'),
    api('/api/sessions'),
    api('/api/mcp'),
    api('/api/skills'),
    api('/api/plugins'),
    api('/api/savers'),
    api('/api/live'),
    api('/api/budgets')
  ])
  const installed = state.agents.filter(a => a.installed)
  const missing = state.agents.filter(a => !a.installed && !a.leftover)
  const leftover = state.agents.filter(a => a.leftover)
  const mcpCount = mcp.reduce((s, g) => s + g.servers.length, 0)
  const enabledPlugins = plugins.claude.filter(p => p.enabled).length
  const series = Object.keys(AGENT_SERIES).filter(k => u.agents.some(a => a.agent === k)).map(k => ({ key: k, label: agentName(k), color: AGENT_SERIES[k] }))
  const link = (href, ic, k, v, s = '') => `<a class="card tile click" href="#/${href}" title="${esc(k)}"><div class="k">${icon(ic)}<span class="ellipsis">${k}</span></div><div class="v ellipsis">${v}</div><div class="s ellipsis">${s || '&nbsp;'}</div></a>`
  const rtk = savers.rtk
  const cave = savers.caveman
  const todayDate = new Date().toLocaleDateString('en-CA')
  const today = u.days.find(d => d.date === todayDate)
  const todaySessions = sessions.filter(x => x.end && new Date(x.end).toLocaleDateString('en-CA') === todayDate).length
  const range = state.ui.range || 30
  const days = u.days.length ? fillDays(u.days, range) : []
  const rows = days.map(d => ({ date: d.date, ...d.byAgent }))
  const sum = days.reduce((acc, d) => {
    for (const k of ['input', 'output', 'cacheRead', 'cacheWrite', 'total', 'cost']) acc[k] += d[k] || 0
    return acc
  }, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, cost: 0 })
  state.csvDays = days
  const tile = (ic, k, v) => `<div class="card tile"><div class="k">${icon(ic)}${k}</div><div class="v">${v}</div></div>`
  const view = state.ui.usageView || 'chart'
  main.innerHTML = top('Overview', { actions }) + `
    <div class="stats">
      ${link('overview/usage', 'coins', 'Tokens', fmt(u.total.total), `${fmt(u.total.output)} out`)}
      ${link('overview/usage', 'sun', 'Today', fmt(today?.total || 0), `${todaySessions} session${todaySessions === 1 ? '' : 's'} · ${usd(today?.cost || 0)}`)}
      ${link('insights', 'dollar', 'Cost', usd(u.total.cost), 'all time')}
      ${link('sessions', 'history', 'Sessions', fmt(sessions.length), 'all time')}
      ${link('agents', 'bot', 'Agents', installed.length, `of ${state.agents.length}`)}
      ${link('mcp', 'plug', 'MCP', mcpCount, mcpCount ? '' : 'Add one')}
      ${link('skills', 'sparkles', 'Skills', skills.length)}
      ${link('plugins', 'puzzle', 'Plugins', `${enabledPlugins}/${plugins.claude.length}`, 'enabled')}
      ${rtk.installed ? link('overview/savers', 'terminal', 'rtk', `${Math.round(rtk.gain.summary.avg_savings_pct || 0)}%`, `${fmt(rtk.gain.summary.total_saved)} saved`) : ''}
      ${cave.installed ? link('overview/savers', 'msg', 'Caveman', cave.enabled ? esc(MODE_LABELS[cave.mode] || cave.mode) : 'Off', cave.enabled ? 'default' : 'disabled') : ''}
    </div>
    <div class="grid section" style="grid-template-columns:repeat(auto-fit,minmax(300px,1fr))">${liveCard(liveList)}${budgetCard(budgets, { compact: true })}</div>
    <div class="section-title section" id="usage">${icon('chart')}Usage</div>
    <div class="filters">
      ${[7, 30, 90, 'all'].map(r => `<button class="chip ${r === range ? 'on' : ''}" data-act="range" data-r="${r}">${r === 'all' ? 'All time' : `${r} days`}</button>`).join('')}
      <div class="sp" style="flex:1"></div>
      <div class="tabs"><button class="tab ${view === 'chart' ? 'on' : ''}" data-act="usageView" data-v="chart" title="Chart">${icon('chart')}</button><button class="tab ${view === 'table' ? 'on' : ''}" data-act="usageView" data-v="table" title="Table">${icon('table')}</button></div>
    </div>
    <div class="grid tiles">
      ${tile('coins', 'Total', fmt(sum.total))}${tile('in', 'Input', fmt(sum.input))}${tile('out', 'Output', fmt(sum.output))}${tile('db', 'Cache read', fmt(sum.cacheRead))}${tile('save', 'Cache write', fmt(sum.cacheWrite))}${tile('dollar', 'Cost', usd(sum.cost))}
    </div>
    <div class="card section">
      <h3>${icon('chart')}Tokens per day</h3>
      ${!rows.length ? empty('chart', 'No usage yet') : view === 'chart' ? stackedBars(rows, series, { width: chartWidth() }) : `<div style="overflow:auto;max-height:420px"><table><thead><tr><th>Date</th>${series.map(s => `<th class="n">${esc(s.label)}</th>`).join('')}<th class="n">Input</th><th class="n">Output</th><th class="n">Cache read</th><th class="n">Total</th><th class="n">Cost</th></tr></thead><tbody>${[...days].reverse().map(d => `<tr><td>${d.date}</td>${series.map(s => `<td class="n">${fmt(d.byAgent[s.key] || 0)}</td>`).join('')}<td class="n">${fmt(d.input)}</td><td class="n">${fmt(d.output)}</td><td class="n">${fmt(d.cacheRead)}</td><td class="n">${fmt(d.total)}</td><td class="n">${usd(d.cost || 0)}</td></tr>`).join('')}</tbody></table></div>`}
    </div>
    <div class="grid g2 section">
      <div class="card"><h3>${icon('brain')}By model · all time</h3>${hbars(u.models, { label: m => m.model, value: m => m.total })}</div>
      <div class="card"><h3>${icon('folder')}By project · all time</h3>${hbars(u.projects, { label: p => p.project.split('/').slice(-2).join('/'), title: p => p.project, value: p => p.total })}</div>
    </div>
    <div class="section-title section" id="savers">${icon('zap')}Token savers</div>
    <div class="grid g2">
      <div class="card">
        <h3>${icon('terminal')}rtk<span class="sp"></span>${rtk.installed ? `<span class="chip ok">${esc(rtk.version)}</span>` : '<span class="chip bad">Missing</span>'}</h3>
        <div class="small muted" style="margin:-6px 0 12px">Trims command output before the AI reads it</div>
        ${rtk.installed ? `<div class="grid" style="grid-template-columns:repeat(3,1fr)">
          <div class="tile"><div class="k">Saved</div><div class="v">${fmt(rtk.gain.summary.total_saved)}</div></div>
          <div class="tile"><div class="k">Avg</div><div class="v">${Math.round(rtk.gain.summary.avg_savings_pct || 0)}%</div></div>
          <div class="tile"><div class="k">Commands</div><div class="v">${fmt(rtk.gain.summary.total_commands)}</div></div>
        </div>` : empty('terminal', rtk.error)}
      </div>
      <div class="card">
        <h3>${icon('msg')}Caveman<span class="sp"></span>${cave.installed ? `<button class="switch ${cave.enabled ? 'on' : ''}" data-act="pluginToggle" data-id="${esc(cave.id)}" data-on="${cave.enabled}" aria-label="Enable caveman"></button>` : '<span class="chip">Not installed</span>'}</h3>
        <div class="small muted" style="margin:-6px 0 12px">Makes Claude reply in fewer words</div>
        ${cave.installed ? `
          <div class="small muted" style="margin-bottom:6px">Default mode · new sessions</div>
          <div class="tabs" style="margin-bottom:14px">${cave.modes.map(m => `<button class="tab ${m === cave.mode ? 'on' : ''}" data-act="caveMode" data-mode="${m}" ${cave.enabled ? '' : 'disabled'}>${esc(MODE_LABELS[m] || m)}</button>`).join('')}</div>
          <div class="grid" style="grid-template-columns:repeat(3,1fr)">
            <div class="tile"><div class="k">Last session</div><div class="v" style="font-size:18px">${esc(MODE_LABELS[cave.lastMode] || cave.lastMode || '–')}</div></div>
            <div class="tile"><div class="k">Sessions</div><div class="v" style="font-size:18px">${fmt(cave.sessions)}</div></div>
            <div class="tile"><div class="k">Last used</div><div class="v" style="font-size:18px">${ago(cave.lastUsed) || '–'}</div></div>
          </div>` : ''}
      </div>
    </div>
    <div class="section">
      <div class="section-title section">${icon('bot')}Agents</div>
      <div class="grid g3">
        ${installed.map(a => {
          const servers = mcp.find(g => g.agent === a.id)?.servers.length || 0
          const files = a.files.filter(f => f.exists).length
          return `<a class="card click row" href="#/agents/${a.id}">
            ${avatar(a)}
            <div class="col" style="flex:1"><b>${esc(a.name)}</b><span class="small muted ellipsis">${esc(a.root)}</span></div>
            <div class="chips">${files ? `<span class="chip">${icon('file')}${files}</span>` : ''}${a.hasMcp ? `<span class="chip">${icon('plug')}${servers}</span>` : ''}</div>
          </a>`
        }).join('')}
      </div>
      ${leftover.length ? `<div class="chips" style="margin-top:12px"><span class="small muted">Leftovers</span>${leftover.map(a => `<a class="chip" href="#/agents/${a.id}">${icon('broom')}${esc(a.name)}</a>`).join('')}</div>` : ''}
      ${missing.length ? `<div class="chips" style="margin-top:12px"><span class="small muted">Not installed</span>${missing.map(a => `<span class="chip">${esc(a.name)}</span>`).join('')}</div>` : ''}
    </div>`
  if (arg === 'usage' || arg === 'savers') $(`#${arg}`)?.scrollIntoView({ behavior: 'smooth' })
  startLivePoll(refreshLive)
}

pages.usage = (main, arg) => pages.overview(main, arg || 'usage')

pages.agents = async (main, id) => {
  if (!id) {
    main.innerHTML = top('Agents', { search: 'Search agents, files, memory' }) + loading()
    const [status, ctx] = await Promise.all([api('/api/manage'), api('/api/context')])
    const isOn = a => a.installed
    const sorted = [...state.agents].sort((x, y) => isOn(y) - isOn(x))
    const render = () => {
      const q = state.ui.q
      const agents = sorted.filter(a => match(q, a.name, a.root, a.id))
      const shown = agents.filter(a => isOn(a) || a.leftover || q || state.ui.allAgents)
      const hiddenCount = agents.length - shown.length
      const global = ctx.global.filter(f => match(q, f.label, f.path, agentName(f.agent)))
      const memory = ctx.memory.filter(f => match(q, f.label, f.group))
      const groups = Object.groupBy(memory, f => f.group)
      $('#agentsall').innerHTML = `
        <div class="grid g3">${shown.map(a => `
          <a class="card click row" href="#/agents/${a.id}" style="${isOn(a) ? '' : 'opacity:.55'}">
            ${avatar(a)}
            <div class="col" style="flex:1"><b>${esc(a.name)}</b><span class="small muted ellipsis">${esc(a.root)}</span></div>
            <div class="chips">${status[a.id] ? installBadge(status[a.id]) : `<span class="chip ${a.installed ? 'ok' : ''}">${a.installed ? 'Config' : 'Missing'}</span>`}${a.leftover ? `<span class="chip" title="Leftovers">${icon('broom')}</span>` : ''}</div>
          </a>`).join('') || empty('bot', 'No agents match')}</div>
        ${hiddenCount ? `<button class="btn sm" data-act="allAgents" style="margin-top:10px">${icon('plus')}${hiddenCount} more not installed</button>` : state.ui.allAgents && !q ? `<button class="btn sm" data-act="allAgents" style="margin-top:10px">Show installed only</button>` : ''}
        <div class="section-title section" id="context">${icon('book')}Instructions<span class="chip">${global.length}</span></div>
        <div class="grid g3">${global.map(f => `
          <div class="card click row" data-act="open" data-path="${esc(f.path)}" data-title="${esc(agentName(f.agent))} · ${esc(f.label)}" style="${f.exists ? '' : 'opacity:.6'}">
            ${dot(f.agent)}
            <div class="col" style="flex:1"><b>${esc(agentName(f.agent))} · ${esc(f.label)}</b><span class="small muted mono ellipsis">${esc(f.path)}</span></div>
            <span class="chip">${f.exists ? bytes(f.size) : 'Create'}</span>
          </div>`).join('') || empty('book', 'No instruction files')}</div>
        <div class="section-title section" id="memory">${icon('brain')}Memory<span class="chip">${memory.length}</span></div>
        ${Object.keys(groups).length ? Object.entries(groups).map(([g, files]) => `
          <div class="card" style="margin-bottom:12px"><h3>${icon('folder')}<span class="ellipsis">${esc(g)}</span><span class="chip">${files.length}</span></h3>
            <div class="list">${files.map(f => `<div class="item" data-act="openMem" data-path="${esc(f.path)}" data-title="${esc(f.label)}">${icon(f.label === 'MEMORY' ? 'list' : 'brain')}<span class="ellipsis" style="flex:1">${esc(f.label)}</span><span class="small muted">${ago(f.mtime)}</span><button class="btn sm icon danger play" data-act="memDelete" data-path="${esc(f.path)}" title="Delete">${icon('trash')}</button></div>`).join('')}</div>
          </div>`).join('') : empty('brain', 'No memory files')}`
    }
    main.innerHTML = top('Agents', { search: 'Search agents, files, memory' }) + '<div id="agentsall"></div>'
    render()
    bindSearch(render)
    on('allAgents', () => {
      state.ui.allAgents = !state.ui.allAgents
      render()
    })
    if (state.ui.agentsAnchor) {
      $(`#${state.ui.agentsAnchor}`)?.scrollIntoView({ behavior: 'smooth' })
      state.ui.agentsAnchor = null
    }
    return
  }
  const a = agentOf(id)
  const tab = state.ui.agentTab || 'key'
  const head = `<div class="row" style="margin-bottom:18px">
    <a class="btn icon" href="#/agents">${icon('left')}</a>${avatar(a)}
    <div class="col"><b style="font-size:16px">${esc(a.name)}</b><span class="small muted">${esc(a.root)}</span></div>
    <div class="sp"></div>
    <div class="tabs"><button class="tab ${tab === 'key' ? 'on' : ''}" data-act="agentTab" data-tab="key">Key files</button><button class="tab ${tab === 'all' ? 'on' : ''}" data-act="agentTab" data-tab="all">All files</button><button class="tab ${tab === 'manage' ? 'on' : ''}" data-act="agentTab" data-tab="manage">${icon('settings')} Manage</button></div>
  </div>`
  if (tab === 'manage') {
    main.innerHTML = top(a.name) + head + '<div id="manage"></div>'
    await manageTab($('#manage'), id)
    return
  }
  if (tab === 'key') {
    main.innerHTML = top(a.name) + head + `<div class="card list">${a.files.length ? a.files.map(f => `
      <div class="item" data-act="open" data-path="${esc(f.path)}" data-title="${esc(f.label)}">
        ${icon(f.kind === 'context' ? 'book' : 'file')}
        <div class="col" style="flex:1"><b>${esc(f.label)}</b><span class="small muted mono ellipsis">${esc(f.path)}</span></div>
        ${f.exists ? '' : '<span class="chip">Create</span>'}${icon('right', 'muted')}
      </div>`).join('') : empty('file', 'No key files')}</div>
      ${a.hasMcp ? `<a class="card click row section" href="#/mcp">${icon('plug')}<b>MCP servers</b><div class="sp"></div>${icon('right')}</a>` : ''}`
    return
  }
  main.innerHTML = top(a.name, { search: 'Filter files' }) + head + loading()
  const files = await api(`/api/agents/${id}/files`)
  const render = () => {
    const list = files.filter(f => match(state.ui.q, f.name))
    $('#filelist').innerHTML = list.length ? list.slice(0, 400).map(f => `
      <div class="item" data-act="open" data-path="${esc(f.path)}">
        ${icon('file')}<span class="mono ellipsis" style="flex:1">${esc(f.name)}</span>
        <span class="small muted hide-sm">${bytes(f.size)}</span><span class="small muted">${ago(f.mtime)}</span>
      </div>`).join('') : empty('folder', 'No files')
  }
  main.innerHTML = top(a.name, { search: 'Filter files' }) + head + '<div class="card list" id="filelist"></div>'
  render()
  bindSearch(render)
}

pages.mcp = async main => {
  const actions = `<button class="btn primary" data-act="mcpAdd">${icon('plus')}<span class="hide-sm">Add server</span></button>`
  main.innerHTML = top('Extensions', { search: 'Search servers', actions }) + extTabs('mcp') + loading()
  const groups = await api('/api/mcp')
  state.mcp = groups
  const render = () => {
    const visible = groups.filter(g => g.servers.length)
    const idle = groups.filter(g => !g.servers.length && agentOf(g.agent).installed)
    const idleCard = idle.length ? `<div class="card"><h3>${icon('plug')}No servers yet</h3><div class="chips">${idle.map(g => `<button class="chip" style="height:30px;padding:0 12px;cursor:pointer" data-act="open" data-path="${esc(g.file)}" ${g.file.endsWith('.claude.json') ? 'disabled' : ''} title="${esc(g.file)}">${dot(g.agent)}${esc(g.name)}</button>`).join('')}</div></div>` : ''
    $('#mcp').innerHTML = (visible.length ? '' : empty('plug', 'No MCP servers. Add one to get started.')) + visible.map(g => {
      const servers = g.servers.filter(s => match(state.ui.q, s.name, s.command, s.url, (s.args || []).join(' ')))
      return `<div class="card">
        <h3>${dot(g.agent)}${esc(g.name)}<span class="chip">${g.servers.length}</span><span class="sp"></span>
          <button class="btn sm" data-act="open" data-path="${esc(g.file)}" ${g.file.endsWith('.claude.json') ? 'disabled title="Contains login data"' : ''}>${icon('file')}<span class="hide-sm">${esc(g.file)}</span></button>
        </h3>
        ${servers.length ? `<div class="list">${servers.map(s => `
          <div class="item" style="cursor:default">
            ${icon(s.transport === 'stdio' ? 'terminal' : 'globe')}
            <div class="col" style="flex:1">
              <div class="row"><b>${esc(s.name)}</b>${s.scope === 'project' ? `<span class="chip" title="${esc(s.project)}">${icon('folder')}${esc(shortPath(s.project).split('/').pop())}</span>` : ''}${Object.keys(s.env || s.headers || {}).length ? `<span class="chip">${Object.keys(s.env || s.headers).length} vars</span>` : ''}</div>
              <span class="small muted mono ellipsis">${esc(s.transport === 'stdio' ? [s.command, ...(s.args || [])].join(' ') : s.url)}</span>
            </div>
            ${g.agent === 'opencode' ? `<button class="switch ${s.enabled ? 'on' : ''}" data-act="mcpToggle" data-agent="${g.agent}" data-name="${esc(s.name)}" data-on="${s.enabled}" title="Enabled"></button>` : ''}
            <button class="btn sm icon" data-act="mcpCopy" data-agent="${g.agent}" data-name="${esc(s.name)}" data-project="${esc(s.project || '')}" title="Copy to agents">${icon('copy')}</button>
            <button class="btn sm icon danger" data-act="mcpRemove" data-agent="${g.agent}" data-name="${esc(s.name)}" data-project="${esc(s.project || '')}" title="Remove">${icon('trash')}</button>
          </div>`).join('')}</div>` : `<div class="small muted">${g.servers.length ? 'No match' : 'No servers'}</div>`}
      </div>`
    }).join('') + idleCard
  }
  main.innerHTML = top('Extensions', { search: 'Search servers', actions }) + extTabs('mcp') + '<div class="grid" id="mcp"></div>'
  render()
  bindSearch(render)
}

on('mcpAdd', () => {
  const targets = state.agents.filter(a => a.hasMcp && a.installed)
  const m = modal('Add MCP server', `
    <div class="field"><label>Agents</label>${agentPicker(targets, ['claude'])}</div>
    <div class="field"><label>Name</label><input class="input" id="name" placeholder="github"></div>
    <div class="field"><label>Type</label><select id="transport"><option value="stdio">Local command</option><option value="http">HTTP</option><option value="sse">SSE</option></select></div>
    <div id="local">
      <div class="field"><label>Command</label><input class="input mono" id="command" placeholder="npx"></div>
      <div class="field"><label>Arguments · one per line</label><textarea class="mono" id="args" rows="3" placeholder="-y\n@modelcontextprotocol/server-github"></textarea></div>
      <div class="field"><label>Env · KEY=value</label><textarea class="mono" id="env" rows="2"></textarea></div>
    </div>
    <div id="remote" hidden>
      <div class="field"><label>URL</label><input class="input mono" id="url" placeholder="https://"></div>
      <div class="field"><label>Headers · Name: value</label><textarea class="mono" id="headers" rows="2"></textarea></div>
    </div>`, `<button class="btn primary" id="ok">${icon('plus')}Add</button>`)
  const picked = bindPicker(m)
  $('#transport', m).onchange = e => {
    $('#local', m).hidden = e.target.value !== 'stdio'
    $('#remote', m).hidden = e.target.value === 'stdio'
  }
  const pairs = (text, sep) => Object.fromEntries(text.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const i = l.indexOf(sep)
    return i < 0 ? [l, ''] : [l.slice(0, i).trim(), l.slice(i + 1).trim()]
  }))
  $('#ok', m).onclick = async () => {
    const server = {
      name: $('#name', m).value.trim(),
      transport: $('#transport', m).value,
      command: $('#command', m).value.trim(),
      args: $('#args', m).value.split('\n').map(s => s.trim()).filter(Boolean),
      env: pairs($('#env', m).value, '='),
      url: $('#url', m).value.trim(),
      headers: pairs($('#headers', m).value, ':')
    }
    const list = picked()
    if (!list.length) return toast('Pick an agent', 'bad')
    let ok = 0
    for (const agent of list) {
      await run(api('/api/mcp', { method: 'POST', body: { agent, server } })).then(() => ok++).catch(() => {})
    }
    if (ok) {
      toast(`Added to ${ok} agent${ok > 1 ? 's' : ''}`)
      closeLayer()
      route()
    }
  }
})

on('mcpCopy', el => {
  const { agent, name, project } = el.dataset
  const targets = state.agents.filter(a => a.hasMcp && a.installed && a.id !== agent)
  const m = modal(`Copy “${name}”`, `<div class="field"><label>To agents</label>${agentPicker(targets)}</div>`, `<button class="btn primary" id="ok">${icon('copy')}Copy</button>`)
  const picked = bindPicker(m)
  $('#ok', m).onclick = async () => {
    const results = await run(api('/api/mcp/copy', { method: 'POST', body: { from: agent, name, project: project || undefined, targets: picked() } }))
    const bad = results.filter(r => !r.ok)
    bad.forEach(r => toast(`${agentName(r.agent)}: ${r.error}`, 'bad'))
    if (results.length - bad.length) toast(`Copied to ${results.length - bad.length}`)
    closeLayer()
    route()
  }
})

on('mcpRemove', async el => {
  const { agent, name, project } = el.dataset
  if (!await confirmBox('Remove server', `Remove ${name} from ${agentName(agent)}? A backup is kept.`, 'Remove')) return
  await run(api('/api/mcp', { method: 'DELETE', body: { agent, name, project: project || undefined } }), 'Removed')
  route()
})

on('mcpToggle', async el => {
  await run(api('/api/mcp/toggle', { method: 'POST', body: { agent: el.dataset.agent, name: el.dataset.name, enabled: el.dataset.on !== 'true' } }))
  route()
})

pages.plugins = async main => {
  main.innerHTML = top('Extensions', { search: 'Search plugins' }) + extTabs('plugins') + loading()
  const data = await api('/api/plugins')
  const render = () => {
    const list = data.claude.filter(p => match(state.ui.q, p.name, p.description, p.marketplace))
    const count = (ic, n, label) => n ? `<span class="chip" title="${label}">${icon(ic)}${n}</span>` : ''
    $('#plugins').innerHTML = `
      <div class="section-title">${dot('claude')}Claude Code<span class="chip">${data.claude.filter(p => p.enabled).length} on</span></div>
      <div class="grid g3">${list.map(p => `
        <div class="card col" style="gap:10px">
          <div class="row">
            <div class="avatar" style="background:var(--panel-2);color:var(--text)">${icon('puzzle')}</div>
            <div class="col" style="flex:1"><b class="ellipsis">${esc(p.name)}</b><span class="small muted ellipsis">${esc(p.marketplace)} · ${esc(String(p.version || '').slice(0, 12))}</span></div>
            <button class="switch ${p.enabled ? 'on' : ''}" data-act="pluginToggle" data-id="${esc(p.id)}" data-on="${p.enabled}" aria-label="Enable ${esc(p.name)}"></button>
          </div>
          ${p.description ? `<div class="small muted clamp" title="${esc(p.description)}">${esc(p.description)}</div>` : ''}
          <div class="chips">${count('sparkles', p.skills, 'Skills')}${count('terminal', p.commands, 'Commands')}${count('bot', p.agents, 'Agents')}${count('plug', p.mcp, 'MCP servers')}${p.hooks ? `<span class="chip">${icon('link')}hooks</span>` : ''}<span class="chip">${ago(Date.parse(p.updatedAt))}</span></div>
        </div>`).join('') || empty('puzzle', 'No plugins')}</div>
      ${data.extensions.length ? `<div class="section-title section">${icon('wrench')}Extensions</div>
      <div class="card list">${data.extensions.filter(x => match(state.ui.q, x.name, x.agent)).map(x => `
        <div class="item" ${x.folder ? '' : `data-act="open" data-path="${esc(x.path)}"`}>
          ${dot(x.agent)}<b>${esc(x.name)}</b><span class="small muted">${esc(agentName(x.agent))}</span><div class="sp"></div><span class="small muted mono ellipsis hide-sm">${esc(x.path)}</span>
        </div>`).join('')}</div>` : ''}
      ${data.marketplaces.length ? `<div class="section-title section">${icon('store')}Marketplaces</div>
      <div class="card list">${data.marketplaces.map(m => `
        <div class="item" style="cursor:default">${icon('store')}<b>${esc(m.name)}</b><span class="small muted mono ellipsis">${esc(m.source)}</span><div class="sp"></div><span class="small muted">${ago(Date.parse(m.updatedAt))}</span></div>`).join('')}</div>` : ''}`
  }
  main.innerHTML = top('Extensions', { search: 'Search plugins' }) + extTabs('plugins') + '<div id="plugins"></div>'
  render()
  bindSearch(render)
}

on('pluginToggle', async el => {
  const enabled = el.dataset.on !== 'true'
  await run(api('/api/plugins/toggle', { method: 'POST', body: { id: el.dataset.id, enabled } }), enabled ? 'Enabled · restart Claude Code' : 'Disabled · restart Claude Code')
  route()
})

pages.skills = async main => {
  const actions = `<button class="btn primary" data-act="skillNew">${icon('plus')}<span class="hide-sm">New skill</span></button>`
  main.innerHTML = top('Skills', { search: 'Search skills', actions }) + loading()
  const skills = await api('/api/skills')
  state.skills = skills
  const filters = ['all', ...new Set(skills.map(s => s.source === 'plugin' ? 'plugin' : s.agent))]
  const render = () => {
    const f = state.ui.skillFilter || 'all'
    const list = skills.filter(s => (f === 'all' || (f === 'plugin' ? s.source === 'plugin' : s.agent === f && s.source !== 'plugin')) && match(state.ui.q, s.name, s.description, s.plugin))
    $('#skillfilters').innerHTML = filters.map(x => `<button class="chip ${x === f ? 'on' : ''}" data-act="skillFilter" data-f="${x}">${x === 'all' ? 'All' : x === 'plugin' ? 'From plugins' : esc(agentName(x))}</button>`).join('') + `<span class="small muted">${list.length}</span>`
    $('#skills').innerHTML = list.map((s, i) => `
      <div class="card click col" style="gap:8px" data-act="skillOpen" data-i="${skills.indexOf(s)}">
        <div class="row">${dot(s.agent)}<b class="ellipsis" style="flex:1">${esc(s.name)}</b>${s.source === 'plugin' ? `<span class="chip">${icon('puzzle')}${esc(s.plugin.split('@')[0])}</span>` : s.source === 'synced' ? '<span class="chip">synced</span>' : ''}</div>
        <div class="small muted clamp">${esc(s.description) || '–'}</div>
      </div>`).join('') || empty('sparkles', 'No skills')
  }
  main.innerHTML = top('Skills', { search: 'Search skills', actions }) + '<div class="filters" id="skillfilters"></div><div class="grid g3" id="skills"></div>'
  render()
  bindSearch(render)
  on('skillFilter', el => {
    state.ui.skillFilter = el.dataset.f
    render()
  })
}

on('skillOpen', async el => {
  const s = state.skills[el.dataset.i]
  const readonly = s.source === 'plugin'
  await openFile(s.path, { readonly, title: s.name })
  const head = $('.drawer-head')
  if (!head) return
  const extra = document.createElement('div')
  extra.className = 'row'
  extra.innerHTML = `<button class="btn sm" id="scopy">${icon('copy')}<span class="hide-sm">Copy to</span></button>${readonly || s.source === 'synced' ? '' : `<button class="btn sm icon danger" id="sdel" title="Delete">${icon('trash')}</button>`}`
  head.insertBefore(extra, head.lastElementChild)
  $('#scopy').onclick = () => {
    const targets = state.agents.filter(a => ['claude', 'codex', 'gemini', 'opencode', 'cursor'].includes(a.id) && a.installed)
    const m = modal(`Copy “${s.name}”`, `<div class="field"><label>To agents</label>${agentPicker(targets)}</div>`, `<button class="btn primary" id="ok">${icon('copy')}Copy</button>`)
    const picked = bindPicker(m)
    $('#ok', m).onclick = async () => {
      const results = await run(api('/api/skills/copy', { method: 'POST', body: { dir: s.dir, targets: picked() } }))
      results.filter(r => !r.ok).forEach(r => toast(`${agentName(r.agent)}: ${r.error}`, 'bad'))
      const ok = results.filter(r => r.ok).length
      if (ok) toast(`Copied to ${ok}`)
      closeLayer()
      route()
    }
  }
  const del = $('#sdel')
  if (del) del.onclick = async () => {
    if (!await confirmBox('Delete skill', `Move ${s.name} to ~/.agent-hub/trash?`)) return
    await run(api('/api/skills', { method: 'DELETE', body: { dir: s.dir } }), 'Moved to trash')
    route()
  }
})

on('skillNew', () => {
  const targets = state.agents.filter(a => ['claude', 'codex', 'gemini', 'opencode', 'cursor'].includes(a.id) && a.installed)
  const m = modal('New skill', `
    <div class="field"><label>Agent</label><select id="agent">${targets.map(a => `<option value="${a.id}">${esc(a.name)}</option>`).join('')}</select></div>
    <div class="field"><label>Name</label><input class="input mono" id="name" placeholder="my-skill"></div>
    <div class="field"><label>When to use</label><textarea id="desc" rows="3"></textarea></div>`, `<button class="btn primary" id="ok">${icon('plus')}Create</button>`)
  $('#ok', m).onclick = async () => {
    const out = await run(api('/api/skills', { method: 'POST', body: { agent: $('#agent', m).value, name: $('#name', m).value.trim(), description: $('#desc', m).value.trim() } }), 'Skill created').catch(() => null)
    if (!out) return
    closeLayer()
    await route()
    openFile(out.path)
  }
})

pages.context = (main, arg) => {
  state.ui.agentsAnchor = arg === 'memory' ? 'memory' : 'context'
  return pages.agents(main)
}

pages.sessions = async main => {
  const tab = state.ui.histTab || 'sessions'
  const tabs = `<div class="tabs" style="margin-bottom:14px"><button class="tab ${tab === 'sessions' ? 'on' : ''}" data-act="histTab" data-tab="sessions">Sessions</button><button class="tab ${tab === 'prompts' ? 'on' : ''}" data-act="histTab" data-tab="prompts">Prompts</button></div>`
  main.innerHTML = top('History', { search: 'Search history' }) + tabs + loading()
  const data = await api(tab === 'sessions' ? '/api/sessions' : '/api/prompts')
  const agentsIn = [...new Set(data.map(s => s.agent))]
  const render = () => {
    const f = state.ui.histAgent || 'all'
    const sort = state.ui.histSort || 'recent'
    const tokensOf = s => s.tokens ? s.tokens.input + s.tokens.output + s.tokens.cacheRead + s.tokens.cacheWrite : 0
    const list = data.filter(s => (f === 'all' || s.agent === f) && match(state.ui.q, s.title, s.firstPrompt, s.project, s.text))
    if (tab === 'sessions' && sort !== 'recent') list.sort(sort === 'cost' ? (a, b) => (b.cost || 0) - (a.cost || 0) : (a, b) => tokensOf(b) - tokensOf(a))
    $('#histfilters').innerHTML = ['all', ...agentsIn].map(x => `<button class="chip ${x === f ? 'on' : ''}" data-act="histAgent" data-f="${x}">${x === 'all' ? 'All' : `${dot(x)}${esc(agentName(x))}`}</button>`).join('') + `<span class="small muted">${list.length}</span>` + (tab === 'sessions' ? `<div class="sp" style="flex:1"></div><div class="tabs">${[['recent', 'clock'], ['tokens', 'coins'], ['cost', 'dollar']].map(([k, ic]) => `<button class="tab ${sort === k ? 'on' : ''}" data-act="histSort" data-s="${k}" title="Sort by ${k}">${icon(ic)}</button>`).join('')}</div>` : '')
    $('#hist').innerHTML = !list.length ? empty('history', 'Nothing found') : tab === 'sessions'
      ? list.slice(0, 300).map(s => `
        <div class="item" data-act="session" data-agent="${s.agent}" data-id="${esc(s.file || '')}" data-sid="${esc(s.session || '')}" data-project="${esc(shortPath(s.project))}" data-title="${esc(s.title || s.firstPrompt || 'Session')}">
          ${dot(s.agent)}
          <div class="col" style="flex:1">
            <b class="ellipsis">${esc(s.title || s.firstPrompt || 'Untitled')}</b>
            <span class="small muted ellipsis">${esc(shortPath(s.project))} · ${ago(s.end)} · ${s.prompts} prompt${s.prompts === 1 ? '' : 's'}${s.subagents ? ` · ${s.subagents} sub` : ''}</span>
          </div>
          <span class="chip hide-sm">${esc((s.models[0] || '').replace(/^claude-/, ''))}</span>
          <span class="chip">${icon('coins')}${fmt(tokensOf(s))}</span>
          ${s.cost ? `<span class="chip hide-sm">${usd(s.cost)}</span>` : ''}
        </div>`).join('')
      : list.slice(0, 400).map(p => `
        <div class="item" data-act="copyText" data-text="${esc(p.text)}" title="Click to copy">
          ${dot(p.agent)}
          <div class="col" style="flex:1"><span class="clamp">${esc(p.text)}</span><span class="small muted ellipsis">${esc(p.project || '')} · ${ago(p.time)}</span></div>
          ${icon('copy', 'muted')}
        </div>`).join('')
  }
  main.innerHTML = top('History', { search: 'Search history' }) + tabs + '<div class="filters" id="histfilters"></div><div class="card list" id="hist"></div>'
  render()
  bindSearch(render)
  on('histAgent', el => {
    state.ui.histAgent = el.dataset.f
    render()
  })
  on('histSort', el => {
    state.ui.histSort = el.dataset.s
    render()
  })
}

on('histTab', el => {
  state.ui.histTab = el.dataset.tab
  route()
})

on('copyText', async el => {
  await navigator.clipboard.writeText(el.dataset.text)
  toast('Copied')
})

on('session', async el => {
  const { agent, id, title, project, sid } = el.dataset
  if (!id) return toast('Only subagent logs found', 'bad')
  const cont = project ? `<button class="btn sm primary" data-act="continueSession" data-agent="${agent}" data-id="${esc(id)}" data-sid="${esc(sid || '')}" data-project="${esc(project)}">${icon('play')}<span class="hide-sm">Continue</span></button>` : ''
  drawer(title, loading(), { sub: agentName(agent), actions: cont })
  const t = await api(`/api/sessions/${agent}/transcript?id=${encodeURIComponent(id)}`).catch(e => ({ error: e.message }))
  if (t.error) return ($('.drawer-body').innerHTML = empty('alert', t.error))
  const time = v => v ? new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''
  const body = (t.total > t.items.length ? `<div class="chip" style="margin-bottom:10px">Last ${t.items.length} of ${t.total}</div>` : '') + t.items.map(m => {
    if (m.role === 'tool') return `<div class="msg tool"><b>${esc(m.name)}</b> ${esc(m.text)}</div>`
    if (m.role === 'result') return `<div class="msg result ${m.error ? 'err' : ''}">${esc(m.text)}</div>`
    if (m.role === 'meta') return `<div class="msg meta">${esc(m.text.slice(0, 300))}</div>`
    return `<div class="msg ${m.role}"><div class="who">${icon(m.role === 'user' ? 'msg' : 'bot')}${m.role === 'user' ? 'You' : esc(m.model || agentName(agent))}<span>${time(m.time)}</span></div>${esc(m.text)}</div>`
  }).join('')
  $('.drawer-body').innerHTML = body || empty('msg', 'Empty session')
  const d = $('.drawer-body')
  d.scrollTop = d.scrollHeight
})

on('caveMode', async el => {
  await run(api('/api/caveman/mode', { method: 'POST', body: { mode: el.dataset.mode } }), `Caveman ${MODE_LABELS[el.dataset.mode]} · new sessions`)
  route()
})

on('csv', () => {
  const rows = [['date', 'input', 'output', 'cache_read', 'cache_write', 'total', 'cost_usd', 'claude', 'codex'], ...(state.csvDays || []).map(d => [d.date, d.input, d.output, d.cacheRead, d.cacheWrite, d.total, (d.cost || 0).toFixed(4), d.byAgent.claude || 0, d.byAgent.codex || 0])]
  const blob = new Blob([rows.map(r => r.join(',')).join('\n')], { type: 'text/csv' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `agent-usage-${new Date().toLocaleDateString('en-CA')}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
})

async function keepScroll(fn) {
  const y = scrollY
  fn()
  await route()
  scrollTo(0, y)
}

on('range', el => keepScroll(() => {
  state.ui.range = el.dataset.r === 'all' ? 'all' : Number(el.dataset.r)
}))

on('usageView', el => keepScroll(() => {
  state.ui.usageView = el.dataset.v
}))

pages.backups = async main => {
  const btab = state.ui.backupTab || 'backups'
  const btabs = `<div class="tabs" style="margin-bottom:14px"><button class="tab ${btab === 'backups' ? 'on' : ''}" data-act="backupTab" data-tab="backups">${icon('archive')} Backups</button><button class="tab ${btab === 'trash' ? 'on' : ''}" data-act="backupTab" data-tab="trash">${icon('trash')} Trash</button></div>`
  if (btab === 'trash') return trashPage(main, btabs)
  main.innerHTML = top('Backups', { search: 'Search backups' }) + btabs + loading()
  const list = await api('/api/backups')
  const render = () => {
    const filtered = list.filter(b => match(state.ui.q, b.original))
    const groups = Object.groupBy(filtered, b => b.stamp)
    $('#bk').innerHTML = Object.keys(groups).length ? Object.entries(groups).map(([stamp, files]) => {
      const when = new Date(stamp.replace(/T(\d+)-(\d+)-(\d+)-(\d+)Z/, 'T$1:$2:$3.$4Z'))
      return `<div class="card" style="margin-bottom:12px"><h3>${icon('archive')}${when.toLocaleString()}<span class="sp"></span><span class="small muted">${ago(when.getTime())}</span></h3>
        <div class="list">${files.map(b => `<div class="item" style="cursor:default">${icon('file')}<span class="mono ellipsis" style="flex:1">${esc(b.original)}</span>
          <button class="btn sm icon" data-act="bkView" data-id="${esc(b.id)}" data-name="${esc(b.original)}" title="View">${icon('eye')}</button>
          <button class="btn sm" data-act="bkRestore" data-id="${esc(b.id)}" data-name="${esc(b.original)}">${icon('restore')}<span class="hide-sm">Restore</span></button></div>`).join('')}</div></div>`
    }).join('') : empty('archive', 'No backups yet')
  }
  main.innerHTML = top('Backups', { search: 'Search backups' }) + btabs + '<div id="bk"></div>'
  render()
  bindSearch(render)
}

async function trashPage(main, tabs) {
  const actions = `<button class="btn danger" data-act="trashPurge" data-id="*">${icon('trash')}<span class="hide-sm">Empty trash</span></button>`
  main.innerHTML = top('Backups') + tabs + loading()
  const list = await api('/api/trash')
  const total = list.reduce((a, t) => a + t.size, 0)
  main.innerHTML = top('Backups', { actions: list.length ? actions : '' }) + tabs + (list.length ? `<div class="filters"><span class="chip">${list.length} item${list.length > 1 ? 's' : ''}</span><span class="chip">${bytes(total)}</span></div><div class="card list">${list.map(t => `
    <div class="item" style="cursor:default">${icon('trash')}
      <div class="col" style="flex:1"><b class="ellipsis">${esc(t.label)}</b><span class="small muted ellipsis mono">${esc(t.items.join(' · ') || t.id)}</span></div>
      <span class="small muted hide-sm">${bytes(t.size)} · ${ago(t.time)}</span>
      ${t.restorable ? `<button class="btn sm" data-act="trashRestore" data-id="${esc(t.id)}">${icon('restore')}<span class="hide-sm">Restore</span></button>` : ''}
      <button class="btn sm icon danger" data-act="trashPurge" data-id="${esc(t.id)}" title="Delete forever">${icon('x')}</button>
    </div>`).join('')}</div>` : empty('trash', 'Trash is empty'))
}

on('backupTab', el => {
  state.ui.backupTab = el.dataset.tab
  route()
})

on('trashRestore', async el => {
  await run(api('/api/trash/restore', { method: 'POST', body: { id: el.dataset.id } }), 'Restored')
  state.agents = await api('/api/agents')
  route()
})

on('trashPurge', async el => {
  const all = el.dataset.id === '*'
  if (!await confirmBox(all ? 'Empty trash' : 'Delete forever', all ? 'Delete everything in trash? This cannot be undone.' : 'Delete this item for good? This cannot be undone.')) return
  await run(api('/api/trash/purge', { method: 'POST', body: { id: el.dataset.id } }), 'Deleted')
  route()
})

on('bkView', async el => {
  drawer(el.dataset.name, loading())
  const b = await api(`/api/backups/view?id=${encodeURIComponent(el.dataset.id)}`).catch(e => ({ error: e.message }))
  $('.drawer-body').innerHTML = b.error ? empty('alert', b.error) : `<pre class="code">${esc(b.content)}</pre>`
})

on('bkRestore', async el => {
  if (!await confirmBox('Restore backup', `Replace ${el.dataset.name} with this copy? The current file is backed up first.`, 'Restore')) return
  await run(api('/api/backups/restore', { method: 'POST', body: { id: el.dataset.id } }), 'Restored')
  route()
})

on('open', el => openFile(el.dataset.path, { title: el.dataset.title }))
on('openMem', el => openFile(el.dataset.path, { title: el.dataset.title, deletable: true }))
on('memDelete', async el => {
  const name = el.dataset.path.split('/').pop()
  if (!await confirmBox('Delete memory', `Delete ${name}? Its line in MEMORY.md is removed too. You can restore it from Backups → Trash.`)) return
  const out = await run(api('/api/memory', { method: 'DELETE', body: { path: el.dataset.path } }), 'Memory deleted').catch(() => null)
  if (!out) return
  closeLayer()
  route()
})
on('close', () => closeLayer())
on('toggleSide', () => {
  const next = document.documentElement.dataset.side === 'closed' ? 'open' : 'closed'
  document.documentElement.dataset.side = next
  localStorage.setItem('side', next)
})
on('agentTab', el => {
  state.ui.agentTab = el.dataset.tab
  route()
})
on('theme', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
  document.documentElement.dataset.theme = next
  localStorage.setItem('theme', next)
  route()
})
on('refresh', async () => {
  await run(api('/api/rescan', { method: 'POST' }))
  state.agents = await api('/api/agents')
  route()
  toast('Refreshed')
})

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]')
  if (!el || el.disabled) return
  const fn = handlers[el.dataset.act]
  if (!fn) return
  e.preventDefault()
  Promise.resolve(fn(el, e)).catch(err => console.error(err))
})

document.addEventListener('keydown', e => {
  const full = $('.full')
  if (e.key === 'Escape' && full) return setFull(full, false)
  if (e.key === 'Escape' && $('#layer').innerHTML) closeLayer()
  if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA' && $('#q')) {
    e.preventDefault()
    $('#q').focus()
  }
})

let lastPage = null

async function route() {
  const [page = 'home', arg] = location.hash.replace(/^#\/?/, '').split('/')
  const fn = pages[page] || pages.home
  if (page !== lastPage) {
    state.ui.q = ''
    lastPage = page
  }
  renderSide(page)
  updateRunBadge()
  const main = $('#main')
  main.classList.toggle('canvas-page', page === 'home' || !pages[page])
  try {
    await fn(main, arg && decodeURIComponent(arg))
  } catch (e) {
    main.innerHTML = top('Error') + empty('alert', e.message)
  }
}

window.addEventListener('hashchange', () => {
  closeLayer()
  route()
})
window.addEventListener('resize', debounce(() => {
  if (['overview', 'usage'].includes(lastPage) && !$('#layer').innerHTML) route()
}, 300))

nav.route = route

function updateRunBadge() {
  const el = $('#runcount')
  if (!el) return
  const n = activeCount()
  el.textContent = n || ''
  el.classList.toggle('busy', n > 0)
}

const REFRESH = { sessions: ['sessions', 'usage', 'insights', 'tracker'], tracker: ['tracker'] }
let refreshTimer = null
let lastRefresh = 0

subscribe('run.update', updateRunBadge)
subscribe('hello', updateRunBadge)
subscribe('connection', ({ online }) => {
  const t = $('#livetext')
  if (t) t.textContent = online ? 'Live' : 'Offline'
})
subscribe('changed', ({ topic }) => {
  if (lastPage === 'overview') {
    api('/api/live').then(refreshLive).catch(() => {})
    return
  }
  if (!REFRESH[topic]?.includes(lastPage)) return
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(async () => {
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)
    if (typing || $('#layer').innerHTML) return
    lastRefresh = Date.now()
    const y = scrollY
    await route()
    scrollTo(0, y)
  }, Math.max(1500, 15000 - (Date.now() - lastRefresh)))
})

connect()
state.agents = await api('/api/agents')
route()
