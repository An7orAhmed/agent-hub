import { icon } from './icons.js'
import { $, esc, api, fmt, usd, ago, shortPath, run, drawer, loading, empty } from './core.js'
import { meter } from './charts.js'
import { on, agentId, dot, top, pages, bindSearch, match, state, nav } from './shared.js'

const TABS = [['projects', 'Overview', 'grid'], ['followups', 'Follow-ups', 'checkbox'], ['logs', 'Logs', 'book']]
const sameProject = (a, b) => shortPath(a) === shortPath(b)
const rel = (file, root) => file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file.split('/').pop()

function check(item, attrs, play = '') {
  return `<div class="check ${item.done ? 'done' : ''}" ${attrs}>${icon(item.done ? 'checkbox' : 'square')}<span style="flex:1">${esc(item.text)}</span>${item.doc ? `<span class="chip" title="${esc(item.file)}">${icon('file')}${esc(item.doc)}</span>` : ''}${!item.done && play ? `<button class="btn sm icon play" ${play} title="Run agent">${icon('play')}</button>` : ''}</div>`
}

function projectCard(p) {
  const tasks = p.tasks
  return `<div class="card click col" style="gap:10px" data-act="project" data-path="${esc(p.path)}">
    <div class="row"><div class="avatar" style="background:var(--panel-2);color:var(--text)">${icon('folder')}</div>
      <div class="col" style="flex:1"><b class="ellipsis">${esc(p.name)}</b><span class="small muted ellipsis">${esc(p.path)}</span></div>
      ${p.exists === false ? '<span class="chip bad">Missing</span>' : ''}
    </div>
    ${tasks?.total ? `<div class="col" style="gap:6px"><div class="row small"><span class="muted">${icon('checkbox')}</span><span>${tasks.done}/${tasks.total} tasks</span><span class="sp"></span><b>${Math.round((tasks.done / tasks.total) * 100)}%</b></div>${meter(tasks.done / tasks.total, { progress: true })}</div>` : ''}
    <div class="chips">
      ${Object.keys(p.agents).map(a => dot(agentId(a))).join('')}
      ${p.branch ? `<span class="chip">${icon('branch')}${esc(p.branch)}</span>` : ''}
      ${p.sessions ? `<span class="chip">${icon('history')}${p.sessions}</span>` : ''}
      ${p.cost ? `<span class="chip">${usd(p.cost)}</span>` : ''}
      ${p.open ? `<span class="chip on">${icon('target')}${p.open} open</span>` : ''}
      <span class="chip">${ago(p.last)}</span>
    </div>
  </div>`
}

pages.tracker = pages.projects = async main => {
  const tab = state.ui.trackTab || 'projects'
  const tabs = `<div class="tabs" style="margin-bottom:14px">${TABS.map(([id, label, ic]) => `<button class="tab ${tab === id ? 'on' : ''}" data-act="trackTab" data-tab="${id}">${icon(ic)}<span>${label}</span></button>`).join('')}</div>`
  main.innerHTML = top('Projects', { search: 'Search' }) + tabs + loading()
  const [projects, tracker] = await Promise.all([api('/api/projects/known'), api('/api/tracker')])
  state.projects = projects
  const openCount = tracker.followups.filter(f => !f.done).length
  const doneTasks = projects.reduce((a, p) => a + (p.tasks?.done || 0), 0)
  const allTasks = projects.reduce((a, p) => a + (p.tasks?.total || 0), 0)
  const summary = `<div class="kpis" style="margin-bottom:16px">
    <div class="tile"><div class="k">${icon('folder')}Projects</div><div class="v">${projects.length}</div></div>
    <div class="tile"><div class="k">${icon('checkbox')}Tasks done</div><div class="v">${doneTasks}/${allTasks}</div></div>
    <div class="tile"><div class="k">${icon('target')}Open follow-ups</div><div class="v">${openCount}</div></div>
    <div class="tile"><div class="k">${icon('book')}Logs</div><div class="v">${tracker.logs.length}</div></div>
  </div>`
  const render = () => {
    const q = state.ui.q
    const el = $('#track')
    if (tab === 'projects') {
      const list = projects.filter(p => match(q, p.name, p.path, p.branch))
      el.innerHTML = list.length ? `<div class="grid g3">${list.map(projectCard).join('')}</div>` : empty('folder', 'No projects')
      return
    }
    if (tab === 'followups') {
      const f = state.ui.fuFilter || 'open'
      const list = tracker.followups.filter(x => (f === 'all' || (f === 'open' ? !x.done : x.done)) && match(q, x.text, x.title, x.project))
      const groups = Object.groupBy(list, x => x.file)
      el.innerHTML = `<div class="filters">${['open', 'done', 'all'].map(x => `<button class="chip ${x === f ? 'on' : ''}" data-act="fuFilter" data-f="${x}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('')}<span class="small muted">${list.length}</span></div>` +
        (Object.keys(groups).length ? Object.entries(groups).map(([file, items]) => `<div class="card" style="margin-bottom:12px">
          <h3>${dot(agentId(items[0].tool))}<span class="ellipsis">${esc(items[0].title)}</span><span class="sp"></span><span class="small muted hide-sm">${esc(shortPath(items[0].project))}</span><button class="btn sm icon" data-act="open" data-path="${esc(file)}" title="Open log">${icon('file')}</button></h3>
          ${items.map(x => check(x, `data-act="fuToggle" data-file="${esc(x.file)}" data-line="${x.line}" data-done="${x.done}"`, `data-act="runFollowup" data-project="${esc(shortPath(x.project))}" data-file="${esc(x.file)}" data-text="${esc(x.text)}"`)).join('')}
        </div>`).join('') : empty('checkbox', f === 'open' ? 'All caught up' : 'Nothing here'))
      return
    }
    const list = tracker.logs.filter(l => match(q, l.title, l.project, l.tool, l.status, l.next))
    el.innerHTML = list.length ? `<div class="card list">${list.slice(0, 300).map(l => `
      <div class="item" data-act="open" data-path="${esc(l.file)}" data-title="${esc(l.title)}">
        ${dot(agentId(l.tool))}
        <div class="col" style="flex:1"><b class="ellipsis">${esc(l.title)}</b><span class="small muted ellipsis">${esc(shortPath(l.project))} · ${ago(l.time)}${l.next ? ` · next: ${esc(l.next)}` : ''}</span></div>
        ${l.open ? `<span class="chip on">${icon('target')}${l.open}</span>` : ''}
        <span class="chip status-chip ${esc(l.status)}">${esc(l.status)}</span>
        <button class="btn sm icon play" data-act="runLog" data-project="${esc(shortPath(l.project))}" data-file="${esc(l.file)}" data-title="${esc(l.title)}" title="Continue">${icon('play')}</button>
      </div>`).join('')}</div>` : empty('book', 'No logs')
  }
  main.innerHTML = top('Projects', { search: 'Search' }) + tabs + summary + '<div id="track"></div>'
  render()
  bindSearch(render)
  on('fuFilter', el => {
    state.ui.fuFilter = el.dataset.f
    render()
  })
}

on('trackTab', el => {
  state.ui.trackTab = el.dataset.tab
  nav.route()
})

on('fuToggle', async el => {
  const done = el.dataset.done !== 'true'
  await run(api('/api/tracker/toggle', { method: 'POST', body: { file: el.dataset.file, line: Number(el.dataset.line), done } }))
  await nav.route()
  if ($('.drawer') && state.openProject) showProject(state.openProject)
})

async function showProject(path) {
  const p = state.projects.find(x => x.path === path)
  if (!p) return
  state.openProject = path
  drawer(p.name, loading(), { sub: esc(p.path) })
  const [sessions, tracker] = await Promise.all([api('/api/sessions'), api('/api/tracker')])
  const own = sessions.filter(s => sameProject(s.project, p.path))
  const logs = tracker.logs.filter(l => sameProject(l.project, p.path))
  const follow = tracker.followups.filter(f => sameProject(f.project, p.path) && !f.done)
  const docs = (p.followups || []).filter(f => !f.done)
  const tasks = p.tasks
  const body = `
    <div class="kpis" style="margin-bottom:16px">
      <div class="tile"><div class="k">${icon('history')}Sessions</div><div class="v">${own.length}</div></div>
      <div class="tile"><div class="k">${icon('coins')}Tokens</div><div class="v">${fmt(p.tokens)}</div></div>
      <div class="tile"><div class="k">${icon('dollar')}Cost</div><div class="v">${usd(p.cost)}</div></div>
      <div class="tile"><div class="k">${icon('clock')}Active</div><div class="v" style="font-size:16px">${ago(p.last)}</div></div>
    </div>
    <div class="chips" style="margin-bottom:16px">
      ${p.exists !== false ? `<button class="btn sm primary" data-act="runProject" data-project="${esc(p.path)}">${icon('play')}Run agent</button>` : ''}
      ${p.branch ? `<span class="chip">${icon('branch')}${esc(p.branch)}</span>` : ''}
      ${tasks ? `<button class="chip" data-act="open" data-path="${esc(tasks.file)}">${icon('file')}${esc(rel(tasks.file, p.path))}</button>` : ''}
      ${p.plan ? `<button class="chip" data-act="open" data-path="${esc(p.plan)}">${icon('file')}${esc(rel(p.plan, p.path))}</button>` : ''}
    </div>
    ${tasks?.items.length ? `<div class="section-title">${icon('checkbox')}Tasks<span class="chip">${tasks.done}/${tasks.total}</span></div>
      <div class="card" style="margin-bottom:16px">${meter(tasks.done / tasks.total, { progress: true })}<div style="margin-top:8px">${tasks.items.map(t => check(t, `data-act="taskToggle" data-project="${esc(p.path)}" data-line="${t.line}" data-done="${t.done}"`, `data-act="runTask" data-project="${esc(p.path)}" data-text="${esc(t.text)}"`)).join('')}</div></div>` : ''}
    ${follow.length || docs.length ? `<div class="section-title">${icon('target')}Open follow-ups</div><div class="card" style="margin-bottom:16px">${docs.map(x => check(x, `data-act="docFuToggle" data-project="${esc(p.path)}" data-file="${esc(x.file)}" data-line="${x.line}"`, `data-act="runFollowup" data-project="${esc(p.path)}" data-file="${esc(x.file)}" data-text="${esc(x.text)}"`)).join('')}${follow.map(x => check(x, `data-act="fuToggle" data-file="${esc(x.file)}" data-line="${x.line}" data-done="false"`, `data-act="runFollowup" data-project="${esc(p.path)}" data-file="${esc(x.file)}" data-text="${esc(x.text)}"`)).join('')}</div>` : ''}
    ${logs.length ? `<div class="section-title">${icon('book')}Logs</div><div class="card list" style="margin-bottom:16px">${logs.map(l => `<div class="item" data-act="open" data-path="${esc(l.file)}" data-title="${esc(l.title)}">${dot(agentId(l.tool))}<span class="ellipsis" style="flex:1">${esc(l.title)}</span><span class="chip status-chip ${esc(l.status)}">${esc(l.status)}</span></div>`).join('')}</div>` : ''}
    ${own.length ? `<div class="section-title">${icon('history')}Sessions</div><div class="card list">${own.slice(0, 60).map(s => `<div class="item" data-act="session" data-agent="${s.agent}" data-id="${esc(s.file || '')}" data-sid="${esc(s.session || '')}" data-project="${esc(p.path)}" data-title="${esc(s.title || s.firstPrompt || 'Session')}">${dot(s.agent)}<span class="ellipsis" style="flex:1">${esc(s.title || s.firstPrompt || 'Untitled')}</span><span class="chip">${usd(s.cost)}</span><span class="small muted">${ago(s.end)}</span></div>`).join('')}</div>` : ''}`
  $('.drawer-body').innerHTML = body
}

on('project', el => showProject(el.dataset.path))

on('docFuToggle', async el => {
  await run(api('/api/projects/followup', { method: 'POST', body: { project: el.dataset.project, file: el.dataset.file, line: Number(el.dataset.line), done: true } }))
  state.projects = await api('/api/projects/known')
  showProject(el.dataset.project)
})

on('taskToggle', async el => {
  const done = el.dataset.done !== 'true'
  await run(api('/api/projects/task', { method: 'POST', body: { project: el.dataset.project, line: Number(el.dataset.line), done } }))
  state.projects = await api('/api/projects/known')
  showProject(el.dataset.project)
})

