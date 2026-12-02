import { icon } from './icons.js'
import { $, $$, esc, api, run, modal, closeLayer, toast, loading, empty, debounce } from './core.js'
import { on, state, top, pages, nav, agentPicker, bindPicker, match } from './shared.js'

const TABS = [['mcp', 'plug', 'MCP servers'], ['plugins', 'puzzle', 'Plugins'], ['mcp-catalog', 'globe', 'Browse MCP'], ['plugin-catalog', 'store', 'Browse plugins']]

export const extTabs = active => `<div class="tabs" style="margin-bottom:14px">${TABS.map(([id, ic, label]) => `<a class="tab ${id === active ? 'on' : ''}" href="#/${id}">${icon(ic)}<span>${label}</span></a>`).join('')}</div>`

const catalog = { popular: [], servers: [], next: null, q: '', items: new Map() }

const describe = c => c.transport === 'stdio' ? [c.command, ...(c.args || [])].join(' ') : c.url
const kind = c => c.transport === 'stdio' ? (c.command === 'docker' ? 'docker' : c.command === 'uvx' ? 'python' : c.command === 'npx' ? 'npm' : 'local') : 'remote'

function card(item, installed) {
  catalog.items.set(item.id || item.name, item)
  const c = item.configs ? item.configs[0] : item
  return `<div class="card col" style="gap:8px">
    <div class="row"><div class="avatar" style="background:var(--panel-2);color:var(--text)">${icon(c.transport === 'stdio' ? 'terminal' : 'globe')}</div>
      <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(item.title || item.name)}</b><span class="small muted ellipsis mono">${esc(item.id || item.name)}</span></div>
      ${installed ? `<span class="chip ok">${icon('check')}Added</span>` : ''}</div>
    <div class="small muted clamp" title="${esc(item.description)}">${esc(item.description) || '–'}</div>
    <div class="row" style="gap:6px;margin-top:auto">
      <span class="chip">${esc(kind(c))}</span>${item.configs?.length > 1 ? `<span class="chip">+${item.configs.length - 1}</span>` : ''}
      ${item.website ? `<a class="chip" href="${esc(item.website)}" target="_blank" rel="noopener">${icon('link')}</a>` : ''}
      <span class="sp" style="flex:1"></span>
      <button class="btn sm primary" data-act="mcpInstall" data-id="${esc(item.id || item.name)}">${icon('plus')}Add</button>
    </div>
  </div>`
}

pages['mcp-catalog'] = async main => {
  main.innerHTML = top('Extensions') + extTabs('mcp-catalog') + loading()
  const [data, installed] = await Promise.all([api('/api/catalog/mcp').catch(e => ({ popular: [], servers: [], error: e.message })), api('/api/mcp')])
  const names = new Set(installed.flatMap(g => g.servers.map(s => s.name)))
  Object.assign(catalog, { popular: data.popular || [], servers: data.servers || [], next: data.next || null, q: '' })
  main.innerHTML = top('Extensions') + extTabs('mcp-catalog') + `
    <div class="section-title">${icon('zap')}Popular</div>
    <div class="grid g3">${catalog.popular.map(p => card(p, names.has(p.name))).join('')}</div>
    <div class="section-title section">${icon('globe')}MCP Registry<span class="sp"></span>
      <div class="search">${icon('search')}<input id="regq" placeholder="Search registry" autocomplete="off"></div></div>
    <div id="reg">${data.error ? empty('alert', data.error) : ''}</div>`
  const render = () => {
    $('#reg').innerHTML = catalog.servers.length ? `<div class="grid g3">${catalog.servers.map(s => card(s, names.has(s.name))).join('')}</div>${catalog.next ? `<div class="row" style="justify-content:center;margin-top:14px"><button class="btn" data-act="regMore">${icon('download')}More</button></div>` : ''}` : empty('globe', 'Nothing found')
  }
  if (!data.error) render()
  $('#regq').addEventListener('input', debounce(async e => {
    catalog.q = e.target.value.trim()
    $('#reg').innerHTML = loading()
    const out = await api(`/api/catalog/mcp?q=${encodeURIComponent(catalog.q)}`).catch(err => ({ servers: [], error: err.message }))
    catalog.servers = out.servers || []
    catalog.next = out.next || null
    if (out.error) $('#reg').innerHTML = empty('alert', out.error)
    else render()
  }, 350))
  on('regMore', async () => {
    const out = await run(api(`/api/catalog/mcp?q=${encodeURIComponent(catalog.q)}&cursor=${encodeURIComponent(catalog.next)}`))
    catalog.servers.push(...out.servers)
    catalog.next = out.next
    render()
  })
}

on('mcpInstall', el => {
  const item = catalog.items.get(el.dataset.id)
  if (!item) return
  const configs = item.configs || [item]
  const targets = state.agents.filter(a => a.hasMcp && a.installed)
  const m = modal(`Add ${item.title || item.name}`, `
    <div class="field"><label>Agents</label>${agentPicker(targets, targets.filter(a => ['claude', 'codex'].includes(a.id)).map(a => a.id))}</div>
    <div class="field"><label>Name</label><input class="input mono" id="iname" value="${esc(item.name)}"></div>
    ${configs.length > 1 ? `<div class="field"><label>Install from</label><select id="iconf">${configs.map((c, i) => `<option value="${i}">${esc(kind(c))} · ${esc(describe(c)).slice(0, 70)}</option>`).join('')}</select></div>` : ''}
    <div id="ifields"></div>`, `<button class="btn primary" id="ok">${icon('plus')}Add</button>`)
  const picked = bindPicker(m)
  const fields = () => {
    const c = configs[Number($('#iconf', m)?.value || 0)]
    const vars = Object.entries(c.transport === 'stdio' ? c.env || {} : c.headers || {})
    $('#ifields', m).innerHTML = c.transport === 'stdio'
      ? `<div class="field"><label>Command</label><input class="input mono" id="icmd" value="${esc(c.command)}"></div>
         <div class="field"><label>Arguments · one per line</label><textarea class="mono" id="iargs" rows="3">${esc((c.args || []).join('\n'))}</textarea></div>`
      : `<div class="field"><label>URL</label><input class="input mono" id="iurl" value="${esc(c.url)}"></div>`
    $('#ifields', m).insertAdjacentHTML('beforeend', vars.map(([k, v]) => `<div class="field"><label class="mono">${esc(k)}</label><input class="input mono" data-var="${esc(k)}" value="${esc(v)}" type="${/key|token|secret|authorization|password/i.test(k) ? 'password' : 'text'}" autocomplete="off"></div>`).join(''))
  }
  fields()
  $('#iconf', m)?.addEventListener('change', fields)
  $('#ok', m).onclick = async () => {
    const c = configs[Number($('#iconf', m)?.value || 0)]
    const vars = Object.fromEntries($$('[data-var]', m).map(i => [i.dataset.var, i.value]))
    const server = c.transport === 'stdio'
      ? { name: $('#iname', m).value.trim(), transport: 'stdio', command: $('#icmd', m).value.trim(), args: $('#iargs', m).value.split('\n').map(s => s.trim()).filter(Boolean), env: vars }
      : { name: $('#iname', m).value.trim(), transport: c.transport, url: $('#iurl', m).value.trim(), headers: Object.fromEntries(Object.entries(vars).filter(([, v]) => v.trim())) }
    const list = picked()
    if (!list.length) return toast('Pick an agent', 'bad')
    let ok = 0
    for (const agent of list) await run(api('/api/mcp', { method: 'POST', body: { agent, server } })).then(() => ok++).catch(() => {})
    if (!ok) return
    toast(`Added to ${ok} agent${ok > 1 ? 's' : ''} · restart them`)
    closeLayer()
    nav.route()
  }
})

pages['plugin-catalog'] = async main => {
  const actions = `<button class="btn" data-act="mktUpdate" title="Update marketplaces">${icon('refresh')}<span class="hide-sm">Update</span></button>`
  main.innerHTML = top('Extensions', { search: 'Search plugins', actions }) + extTabs('plugin-catalog') + loading()
  const data = await api('/api/catalog/plugins')
  const cats = ['all', 'installed', ...[...new Set(data.plugins.map(p => p.category))].sort()]
  const render = () => {
    const f = state.ui.plugCat || 'all'
    const list = data.plugins.filter(p => (f === 'all' || (f === 'installed' ? p.installed : p.category === f)) && match(state.ui.q, p.name, p.title, p.description, p.author))
    $('#pcats').innerHTML = cats.map(c => `<button class="chip ${c === f ? 'on' : ''}" data-act="plugCat" data-c="${esc(c)}">${esc(c)}</button>`).join('') + `<span class="small muted">${list.length}</span>`
    $('#plist').innerHTML = list.length ? `<div class="grid g3">${list.slice(0, 240).map(p => `
      <div class="card col" style="gap:8px">
        <div class="row"><div class="avatar" style="background:var(--panel-2);color:var(--text)">${icon('puzzle')}</div>
          <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(p.title)}</b><span class="small muted ellipsis">${esc(p.marketplace)}${p.author ? ` · ${esc(p.author)}` : ''}</span></div></div>
        <div class="small muted clamp" title="${esc(p.description)}">${esc(p.description) || '–'}</div>
        <div class="row" style="gap:6px;margin-top:auto">
          <span class="chip">${esc(p.category)}</span>
          ${p.homepage ? `<a class="chip" href="${esc(p.homepage)}" target="_blank" rel="noopener">${icon('link')}</a>` : ''}
          <span class="sp" style="flex:1"></span>
          ${p.installed ? `<button class="btn sm danger" data-act="plugUninstall" data-id="${esc(p.id)}">${icon('trash')}Remove</button>` : `<button class="btn sm primary" data-act="plugInstall" data-id="${esc(p.id)}">${icon('download')}Install</button>`}
        </div>
      </div>`).join('')}</div>` : empty('puzzle', 'Nothing found')
  }
  main.innerHTML = top('Extensions', { search: 'Search plugins', actions }) + extTabs('plugin-catalog') + `
    <div class="card row" style="gap:10px;margin-bottom:14px;flex-wrap:wrap">${icon('store')}
      ${data.marketplaces.map(mk => `<span class="chip" title="${esc(mk.source)}">${esc(mk.name)}</span>`).join('')}
      <span class="sp" style="flex:1"></span>
      <form class="row" id="mktadd" style="gap:6px"><input class="input mono" placeholder="owner/repo" style="width:200px;height:32px"><button class="btn sm">${icon('plus')}Marketplace</button></form>
    </div>
    <div class="filters" id="pcats"></div><div id="plist"></div>`
  render()
  const q = $('#q')
  q?.addEventListener('input', debounce(() => {
    state.ui.q = q.value
    render()
  }))
  on('plugCat', el => {
    state.ui.plugCat = el.dataset.c
    render()
  })
  $('#mktadd').addEventListener('submit', async e => {
    e.preventDefault()
    const input = $('input', e.target)
    const out = await run(api('/api/catalog/marketplaces', { method: 'POST', body: { source: input.value.trim() } }), 'Marketplace added').catch(() => null)
    if (out) nav.route()
  })
}

async function busy(el, label, fn) {
  el.disabled = true
  el.innerHTML = `<span class="spin sm"></span>${label}`
  const out = await fn().catch(() => null)
  if (!out) {
    el.disabled = false
    nav.route()
    return
  }
  nav.route()
}

on('plugInstall', el => busy(el, 'Installing', () => run(api('/api/catalog/plugins/install', { method: 'POST', body: { id: el.dataset.id } }), 'Installed · restart Claude Code')))
on('plugUninstall', el => busy(el, 'Removing', () => run(api('/api/catalog/plugins/uninstall', { method: 'POST', body: { id: el.dataset.id } }), 'Removed · restart Claude Code')))
on('mktUpdate', el => busy(el, 'Updating', () => run(api('/api/catalog/marketplaces/update', { method: 'POST' }), 'Marketplaces updated')))
