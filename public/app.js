import { icon } from './icons.js'
import { $, $$, esc, api, fmt, bytes, ago, shortPath, toast, run, drawer, modal, closeLayer, confirmBox, loading, empty, debounce } from './core.js'
import { stackedBars, hbars } from './charts.js'

const PAGES = [
  { id: 'overview', label: 'Overview', icon: 'home' },
  { id: 'agents', label: 'Agents', icon: 'bot' },
  { id: 'mcp', label: 'MCP', icon: 'plug' },
  { id: 'plugins', label: 'Plugins', icon: 'puzzle' },
  { id: 'skills', label: 'Skills', icon: 'sparkles' },
  { id: 'context', label: 'Context', icon: 'book' },
  { id: 'sessions', label: 'History', icon: 'history' },
  { id: 'usage', label: 'Usage', icon: 'chart' },
  { id: 'backups', label: 'Backups', icon: 'archive' }
]

const MODE_LABELS = { off: 'Off', lite: 'Lite', full: 'Full', ultra: 'Ultra', 'wenyan-lite': '文 Lite', wenyan: '文', 'wenyan-ultra': '文 Ultra' }
const AGENT_SERIES = { claude: '--series-1', codex: '--series-2' }
const state = { agents: [], ui: {} }
const handlers = {}
const on = (name, fn) => { handlers[name] = fn }

const agentOf = id => state.agents.find(a => a.id === id) || { id, name: id, color: '#888' }
const agentName = id => agentOf(id).name
const dot = id => `<span class="agent-dot" style="background:${agentOf(id).color}"></span>`
const avatar = a => `<div class="avatar" style="background:${a.color}">${esc(a.name[0])}</div>`
function fillDays(days, count) {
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

const chartWidth = () => Math.max(320, ($('#main').clientWidth || 1000) - 100)

function renderSide(active) {
  $('#side').innerHTML = `
    <div class="brand"><div class="logo">${icon('zap')}</div>Agent Hub</div>
    ${PAGES.map(p => `<a class="nav ${p.id === active ? 'on' : ''}" href="#/${p.id}">${icon(p.icon)}<span>${p.label}</span></a>`).join('')}
    <div class="grow"></div>
    <div class="status"><span class="dot ok"></span>localhost:9999</div>`
}

function top(title, { search, actions = '' } = {}) {
  const theme = document.documentElement.dataset.theme
  return `<div class="top">
    <h1>${esc(title)}</h1>
    <div class="sp"></div>
    ${search ? `<div class="search">${icon('search')}<input id="q" placeholder="${esc(search)}" value="${esc(state.ui.q || '')}"></div>` : ''}
    ${actions}
    <button class="btn icon" data-act="refresh" title="Refresh">${icon('refresh')}</button>
    <button class="btn icon" data-act="theme" title="Theme">${icon(theme === 'dark' ? 'sun' : 'moon')}</button>
  </div>`
}

function bindSearch(render) {
  const q = $('#q')
  if (!q) return
  q.addEventListener('input', debounce(() => {
    state.ui.q = q.value
    render()
  }))
}

const match = (q, ...fields) => !q || fields.join(' ').toLowerCase().includes(q.toLowerCase())

async function openFile(path, { readonly = false, title } = {}) {
  drawer(title || path.split('/').pop(), loading(), { sub: esc(path) })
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
      ${readonly ? '' : `<button class="btn primary sm" id="save" disabled>${icon('save')}Save</button>`}
    </div>
    <textarea id="code" spellcheck="false" ${readonly ? 'readonly' : ''}></textarea>
  </div>`
  const d = drawer(title || path.split('/').pop(), body, {
    sub: esc(file.path),
    onClose: () => {
      const dirty = !readonly && $('#code')?.value !== original
      return dirty ? window.confirm('Discard changes?') : true
    }
  })
  const code = $('#code', d)
  const save = $('#save', d)
  code.value = file.content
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
    if (e.key === 'Tab') {
      e.preventDefault()
      code.setRangeText('  ', code.selectionStart, code.selectionEnd, 'end')
      check()
    }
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

function agentPicker(list, selected = []) {
  return `<div class="chips" id="targets">${list.map(a => `<button type="button" class="chip ${selected.includes(a.id) ? 'on' : ''}" data-id="${a.id}" style="height:30px;padding:0 12px;cursor:pointer">${dot(a.id)}${esc(a.name)}</button>`).join('')}</div>`
}

function bindPicker(root) {
  $$('#targets .chip', root).forEach(c => c.addEventListener('click', () => c.classList.toggle('on')))
  return () => $$('#targets .chip.on', root).map(c => c.dataset.id)
}

const pages = {}

pages.overview = async main => {
  main.innerHTML = top('Overview') + loading()
  const [usage, sessions, mcp, skills, plugins, savers] = await Promise.all([
    api('/api/usage'),
    api('/api/sessions'),
    api('/api/mcp'),
    api('/api/skills'),
    api('/api/plugins'),
    api('/api/savers')
  ])
  const installed = state.agents.filter(a => a.installed)
  const missing = state.agents.filter(a => !a.installed)
  const mcpCount = mcp.reduce((s, g) => s + g.servers.length, 0)
  const enabledPlugins = plugins.claude.filter(p => p.enabled).length
  const days = fillDays(usage.days, 30).map(d => ({ date: d.date, ...d.byAgent }))
  const series = Object.keys(AGENT_SERIES).filter(k => usage.agents.some(a => a.agent === k)).map(k => ({ key: k, label: agentName(k), color: AGENT_SERIES[k] }))
  const tile = (href, ic, k, v, s = '') => `<a class="card tile click" href="#/${href}"><div class="k">${icon(ic)}${k}</div><div class="v">${v}</div>${s ? `<div class="s">${s}</div>` : ''}</a>`
  const rtk = savers.rtk
  const cave = savers.caveman
  const todayDate = new Date().toLocaleDateString('en-CA')
  const today = usage.days.find(d => d.date === todayDate)
  const todaySessions = sessions.filter(x => x.end && new Date(x.end).toLocaleDateString('en-CA') === todayDate).length
  main.innerHTML = top('Overview') + `
    <div class="grid tiles">
      ${tile('usage', 'coins', 'Tokens used', fmt(usage.total.total), `${fmt(usage.total.output)} output`)}
      ${tile('usage', 'sun', 'Today', fmt(today?.total || 0), `${todaySessions} session${todaySessions === 1 ? '' : 's'}`)}
      ${tile('sessions', 'history', 'Sessions', fmt(sessions.length), 'Claude and Codex')}
      ${tile('agents', 'bot', 'Agents', installed.length, `of ${state.agents.length} known`)}
      ${tile('mcp', 'plug', 'MCP servers', mcpCount, mcpCount ? '' : 'Add one')}
      ${tile('skills', 'sparkles', 'Skills', skills.length)}
      ${tile('plugins', 'puzzle', 'Plugins', `${enabledPlugins}/${plugins.claude.length}`, 'enabled')}
      ${rtk.installed ? tile('usage/savers', 'terminal', 'rtk savings', `${Math.round(rtk.gain.summary.avg_savings_pct || 0)}%`, `${fmt(rtk.gain.summary.total_saved)} tokens saved`) : ''}
      ${cave.installed ? tile('usage/savers', 'msg', 'Caveman', cave.enabled ? esc(MODE_LABELS[cave.mode] || cave.mode) : 'Off', cave.enabled ? (cave.mode === 'off' ? 'Off by default' : 'Default mode') : 'Plugin disabled') : ''}
    </div>
    <div class="card section">
      <h3>${icon('chart')}Daily tokens<span class="sp"></span><a class="small" href="#/usage">Details</a></h3>
      ${usage.days.length ? stackedBars(days, series, { width: chartWidth() }) : empty('chart', 'No usage yet')}
    </div>
    <div class="section">
      <div class="section-title">${icon('bot')}Agents</div>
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
      ${missing.length ? `<div class="chips" style="margin-top:12px"><span class="small muted">Not installed</span>${missing.map(a => `<span class="chip">${esc(a.name)}</span>`).join('')}</div>` : ''}
    </div>`
}

pages.agents = async (main, id) => {
  if (!id) {
    main.innerHTML = top('Agents') + `<div class="grid g3">${state.agents.map(a => `
      <a class="card click row" href="#/agents/${a.id}" style="${a.installed ? '' : 'opacity:.55'}">
        ${avatar(a)}
        <div class="col" style="flex:1"><b>${esc(a.name)}</b><span class="small muted ellipsis">${esc(a.root)}</span></div>
        <span class="chip ${a.installed ? 'ok' : ''}">${a.installed ? 'Installed' : 'Missing'}</span>
      </a>`).join('')}</div>`
    return
  }
  const a = agentOf(id)
  const tab = state.ui.agentTab || 'key'
  const head = `<div class="row" style="margin-bottom:18px">
    <a class="btn icon" href="#/agents">${icon('left')}</a>${avatar(a)}
    <div class="col"><b style="font-size:16px">${esc(a.name)}</b><span class="small muted">${esc(a.root)}</span></div>
    <div class="sp"></div>
    <div class="tabs"><button class="tab ${tab === 'key' ? 'on' : ''}" data-act="agentTab" data-tab="key">Key files</button><button class="tab ${tab === 'all' ? 'on' : ''}" data-act="agentTab" data-tab="all">All files</button></div>
  </div>`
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
  main.innerHTML = top('MCP servers', { search: 'Search servers', actions }) + loading()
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
  main.innerHTML = top('MCP servers', { search: 'Search servers', actions }) + '<div class="grid" id="mcp"></div>'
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
  main.innerHTML = top('Plugins', { search: 'Search plugins' }) + loading()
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
  main.innerHTML = top('Plugins', { search: 'Search plugins' }) + '<div id="plugins"></div>'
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

pages.context = async main => {
  main.innerHTML = top('Context', { search: 'Search' }) + loading()
  const data = await api('/api/context')
  const render = () => {
    const global = data.global.filter(f => match(state.ui.q, f.label, f.path, f.agent))
    const memory = data.memory.filter(f => match(state.ui.q, f.label, f.group))
    const groups = Object.groupBy(memory, f => f.group)
    $('#ctx').innerHTML = `
      <div class="section-title">${icon('book')}Instructions</div>
      <div class="grid g3">${global.map(f => `
        <div class="card click row" data-act="open" data-path="${esc(f.path)}" data-title="${esc(agentName(f.agent))} · ${esc(f.label)}" style="${f.exists ? '' : 'opacity:.6'}">
          ${dot(f.agent)}
          <div class="col" style="flex:1"><b>${esc(agentName(f.agent))} · ${esc(f.label)}</b><span class="small muted mono ellipsis">${esc(f.path)}</span></div>
          <span class="chip">${f.exists ? bytes(f.size) : 'Create'}</span>
        </div>`).join('')}</div>
      <div class="section-title section">${icon('brain')}Memory<span class="chip">${memory.length}</span></div>
      ${Object.keys(groups).length ? Object.entries(groups).map(([g, files]) => `
        <div class="card" style="margin-bottom:12px"><h3>${icon('folder')}<span class="ellipsis">${esc(g)}</span><span class="chip">${files.length}</span></h3>
          <div class="list">${files.map(f => `<div class="item" data-act="open" data-path="${esc(f.path)}">${icon('file')}<span class="ellipsis" style="flex:1">${esc(f.label)}</span><span class="small muted">${ago(f.mtime)}</span></div>`).join('')}</div>
        </div>`).join('') : empty('brain', 'No memory files')}`
  }
  main.innerHTML = top('Context', { search: 'Search' }) + '<div id="ctx"></div>'
  render()
  bindSearch(render)
}

pages.sessions = async main => {
  const tab = state.ui.histTab || 'sessions'
  const tabs = `<div class="tabs" style="margin-bottom:14px"><button class="tab ${tab === 'sessions' ? 'on' : ''}" data-act="histTab" data-tab="sessions">Sessions</button><button class="tab ${tab === 'prompts' ? 'on' : ''}" data-act="histTab" data-tab="prompts">Prompts</button></div>`
  main.innerHTML = top('History', { search: 'Search history' }) + tabs + loading()
  const data = await api(tab === 'sessions' ? '/api/sessions' : '/api/prompts')
  const agentsIn = [...new Set(data.map(s => s.agent))]
  const render = () => {
    const f = state.ui.histAgent || 'all'
    const list = data.filter(s => (f === 'all' || s.agent === f) && match(state.ui.q, s.title, s.firstPrompt, s.project, s.text))
    $('#histfilters').innerHTML = ['all', ...agentsIn].map(x => `<button class="chip ${x === f ? 'on' : ''}" data-act="histAgent" data-f="${x}">${x === 'all' ? 'All' : `${dot(x)}${esc(agentName(x))}`}</button>`).join('') + `<span class="small muted">${list.length}</span>`
    $('#hist').innerHTML = !list.length ? empty('history', 'Nothing found') : tab === 'sessions'
      ? list.slice(0, 300).map(s => `
        <div class="item" data-act="session" data-agent="${s.agent}" data-id="${esc(s.file || '')}" data-title="${esc(s.title || s.firstPrompt || 'Session')}">
          ${dot(s.agent)}
          <div class="col" style="flex:1">
            <b class="ellipsis">${esc(s.title || s.firstPrompt || 'Untitled')}</b>
            <span class="small muted ellipsis">${esc(shortPath(s.project))} · ${ago(s.end)} · ${s.prompts} prompt${s.prompts === 1 ? '' : 's'}${s.subagents ? ` · ${s.subagents} sub` : ''}</span>
          </div>
          <span class="chip hide-sm">${esc((s.models[0] || '').replace(/^claude-/, ''))}</span>
          <span class="chip">${icon('coins')}${fmt(s.tokens.input + s.tokens.output + s.tokens.cacheRead + s.tokens.cacheWrite)}</span>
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
  const { agent, id, title } = el.dataset
  if (!id) return toast('Only subagent logs found', 'bad')
  drawer(title, loading(), { sub: agentName(agent) })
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

pages.usage = async (main, arg) => {
  main.innerHTML = top('Usage') + loading()
  const [u, savers] = await Promise.all([api('/api/usage'), api('/api/savers')])
  const range = state.ui.range || 30
  const days = u.days.length ? fillDays(u.days, range) : []
  const series = Object.keys(AGENT_SERIES).filter(k => u.agents.some(a => a.agent === k)).map(k => ({ key: k, label: agentName(k), color: AGENT_SERIES[k] }))
  const rows = days.map(d => ({ date: d.date, ...d.byAgent }))
  const sum = days.reduce((acc, d) => {
    for (const k of ['input', 'output', 'cacheRead', 'cacheWrite', 'total']) acc[k] += d[k]
    return acc
  }, { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 })
  const tile = (ic, k, v) => `<div class="card tile"><div class="k">${icon(ic)}${k}</div><div class="v">${fmt(v)}</div></div>`
  const view = state.ui.usageView || 'chart'
  const rtk = savers.rtk
  const cave = savers.caveman
  main.innerHTML = top('Usage') + `
    <div class="filters">
      ${[7, 30, 90, 'all'].map(r => `<button class="chip ${r === range ? 'on' : ''}" data-act="range" data-r="${r}">${r === 'all' ? 'All time' : `${r} days`}</button>`).join('')}
      <div class="sp" style="flex:1"></div>
      <div class="tabs"><button class="tab ${view === 'chart' ? 'on' : ''}" data-act="usageView" data-v="chart">${icon('chart')}</button><button class="tab ${view === 'table' ? 'on' : ''}" data-act="usageView" data-v="table">${icon('table')}</button></div>
    </div>
    <div class="grid tiles">
      ${tile('coins', 'Total', sum.total)}${tile('in', 'Input', sum.input)}${tile('out', 'Output', sum.output)}${tile('db', 'Cache read', sum.cacheRead)}${tile('save', 'Cache write', sum.cacheWrite)}
    </div>
    <div class="card section">
      <h3>${icon('chart')}Tokens per day</h3>
      ${!rows.length ? empty('chart', 'No usage') : view === 'chart' ? stackedBars(rows, series, { width: chartWidth() }) : `<div style="overflow:auto;max-height:420px"><table><thead><tr><th>Date</th>${series.map(s => `<th class="n">${esc(s.label)}</th>`).join('')}<th class="n">Input</th><th class="n">Output</th><th class="n">Cache read</th><th class="n">Total</th></tr></thead><tbody>${[...days].reverse().map(d => `<tr><td>${d.date}</td>${series.map(s => `<td class="n">${fmt(d.byAgent[s.key] || 0)}</td>`).join('')}<td class="n">${fmt(d.input)}</td><td class="n">${fmt(d.output)}</td><td class="n">${fmt(d.cacheRead)}</td><td class="n">${fmt(d.total)}</td></tr>`).join('')}</tbody></table></div>`}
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
    </div>`
  if (arg === 'savers') $('#savers').scrollIntoView({ behavior: 'smooth' })
}

on('caveMode', async el => {
  await run(api('/api/caveman/mode', { method: 'POST', body: { mode: el.dataset.mode } }), `Caveman ${MODE_LABELS[el.dataset.mode]} · new sessions`)
  route()
})

on('range', el => {
  state.ui.range = el.dataset.r === 'all' ? 'all' : Number(el.dataset.r)
  route()
})

on('usageView', el => {
  state.ui.usageView = el.dataset.v
  route()
})

pages.backups = async main => {
  main.innerHTML = top('Backups', { search: 'Search backups' }) + loading()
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
  main.innerHTML = top('Backups', { search: 'Search backups' }) + '<div id="bk"></div>'
  render()
  bindSearch(render)
}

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
on('close', () => closeLayer())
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
  if (e.key === 'Escape' && $('#layer').innerHTML) closeLayer()
  if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA' && $('#q')) {
    e.preventDefault()
    $('#q').focus()
  }
})

let lastPage = null

async function route() {
  const [page = 'overview', arg] = location.hash.replace(/^#\/?/, '').split('/')
  const fn = pages[page] || pages.overview
  if (page !== lastPage) {
    state.ui.q = ''
    lastPage = page
  }
  renderSide(page)
  const main = $('#main')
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

state.agents = await api('/api/agents')
route()
