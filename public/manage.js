import { icon } from './icons.js'
import { $, $$, esc, api, bytes, ago, toast, run, drawer, confirmBox, loading, empty } from './core.js'
import { on, agentOf, state, nav } from './shared.js'

const METHOD = { npm: 'npm', bun: 'bun', formula: 'Homebrew', cask: 'Homebrew cask', native: 'Native', app: 'App', vscode: 'VS Code', binary: 'Binary' }

export function installBadge(status) {
  if (!status) return ''
  const n = status.installs.length
  if (!n) return '<span class="chip">Not installed</span>'
  const v = status.installs[0].version
  return `<span class="chip ok">${icon('check')}${esc(METHOD[status.installs[0].method] || status.installs[0].method)}${v ? ` ${esc(String(v).slice(0, 12))}` : ''}</span>${n > 1 ? `<span class="chip bad" title="Installed ${n} times">×${n}</span>` : ''}`
}

export async function manageTab(el, id) {
  el.innerHTML = loading()
  const s = await api(`/api/manage/${id}`)
  const a = agentOf(id)
  const installed = s.installs.length > 0
  const configFiles = a.files.filter(f => f.kind === 'config' && f.exists)
  const total = s.leftovers.reduce((sum, f) => sum + f.size, 0)
  el.innerHTML = `
    <div class="grid g2">
      <div class="card">
        <h3>${icon('download')}Install<span class="sp"></span>${installed ? '' : s.canInstall ? `<button class="btn primary sm" data-act="agentInstall" data-id="${id}">${icon('download')}Install · ${esc(METHOD[s.installWith] || s.installWith)}</button>` : ''}</h3>
        ${installed ? `<div class="list">${s.installs.map(i => `
          <div class="item" style="cursor:default">
            ${icon(i.method === 'app' || i.method === 'cask' ? 'store' : 'terminal')}
            <div class="col" style="flex:1"><b class="ellipsis">${esc(i.name)}</b><span class="small muted ellipsis">${esc(METHOD[i.method] || i.method)}${i.version ? ` · ${esc(i.version)}` : ''}${i.path ? ` · ${esc(i.path)}` : ''}</span></div>
            ${i.method === 'binary' ? '<span class="chip">Manual</span>' : `<button class="btn sm danger" data-act="agentUninstall" data-id="${id}" data-method="${i.method}" data-name="${esc(i.name)}">${icon('power')}<span class="hide-sm">Uninstall</span></button>`}
          </div>`).join('')}</div>
          ${s.installs.length > 1 ? `<div class="chips" style="margin-top:10px"><span class="chip bad">${icon('alert')}Installed ${s.installs.length} times</span></div>` : ''}` : empty('download', s.canInstall ? 'Not installed' : 'Not installed · no auto installer')}
      </div>
      <div class="card">
        <h3>${icon('settings')}Config</h3>
        <div class="list">
          <div class="item" style="cursor:default">${icon('restore')}<div class="col" style="flex:1"><b>Reset config</b><span class="small muted">${configFiles.length ? `${configFiles.length} file${configFiles.length > 1 ? 's' : ''} to defaults · backup kept` : 'No config files'}</span></div>
            <button class="btn sm warn" data-act="agentReset" data-id="${id}" ${configFiles.length ? '' : 'disabled'}>${icon('restore')}<span class="hide-sm">Reset</span></button></div>
          <div class="item" style="cursor:default">${icon('trash')}<div class="col" style="flex:1"><b>Clear config</b><span class="small muted">${esc(a.root)} to trash · logins and history too</span></div>
            <button class="btn sm danger" data-act="agentClear" data-id="${id}" ${s.leftovers.some(f => f.path === a.root) ? '' : 'disabled'}>${icon('trash')}<span class="hide-sm">Clear</span></button></div>
        </div>
      </div>
    </div>
    <div class="card section">
      <h3>${icon('broom')}${installed ? 'Data on disk' : 'Leftovers'}<span class="chip">${bytes(total)}</span><span class="sp"></span>
        ${s.leftovers.length ? `<button class="btn sm ${installed ? '' : 'primary'}" data-act="agentLeftovers" data-id="${id}" data-installed="${installed}">${icon('broom')}Remove selected</button>` : ''}</h3>
      ${s.leftovers.length ? `<div class="list" id="leftovers">${s.leftovers.map(f => `
        <label class="item"><input type="checkbox" value="${esc(f.path)}" ${installed ? '' : 'checked'}>${icon('folder')}<span class="mono ellipsis" style="flex:1">${esc(f.path)}</span><span class="small muted">${bytes(f.size)}</span></label>`).join('')}</div>` : empty('check', 'Clean')}
    </div>
    ${s.jobs.length ? `<div class="card section"><h3>${icon('terminal')}Recent jobs</h3><div class="list">${s.jobs.map(j => `
      <div class="item" data-act="job" data-job="${j.id}">${icon(j.status === 'done' ? 'check' : j.status === 'failed' ? 'alert' : 'refresh')}<b>${esc(j.action)}</b><span class="sp" style="flex:1"></span><span class="chip ${j.status === 'done' ? 'ok' : j.status === 'failed' ? 'bad' : 'on'}">${esc(j.status)}</span><span class="small muted">${ago(j.started)}</span></div>`).join('')}</div></div>` : ''}`
}

const refreshAgents = async () => {
  state.agents = await api('/api/agents')
  nav.route()
}

async function followJob(job) {
  drawer(`${agentOf(job.agent).name} · ${job.action}`, '<pre class="joblog" id="joblog"></pre>', { sub: '<span id="jobstate">running</span>' })
  for (;;) {
    const j = await api(`/api/jobs/${job.id}`).catch(() => null)
    const log = $('#joblog')
    if (!j || !log) return
    const stick = log.scrollTop + log.clientHeight >= log.scrollHeight - 20
    log.textContent = j.log || '…'
    if (stick) log.scrollTop = log.scrollHeight
    $('#jobstate').textContent = j.status
    if (j.status !== 'running') {
      toast(`${j.action} ${j.status}`, j.status === 'done' ? 'ok' : 'bad')
      refreshAgents()
      return
    }
    await new Promise(r => setTimeout(r, 1000))
  }
}

on('job', async el => followJob({ ...(await api(`/api/jobs/${el.dataset.job}`)), id: el.dataset.job }))

on('agentInstall', async el => {
  const job = await run(api(`/api/manage/${el.dataset.id}/install`, { method: 'POST' }))
  followJob(job)
})

on('agentUninstall', async el => {
  const { id, method, name } = el.dataset
  if (!await confirmBox('Uninstall', `Uninstall ${name} (${METHOD[method] || method})? Config stays until you clear it.`, 'Uninstall')) return
  const job = await run(api(`/api/manage/${id}/uninstall`, { method: 'POST', body: { method } }))
  followJob(job)
})

on('agentReset', async el => {
  const a = agentOf(el.dataset.id)
  if (!await confirmBox('Reset config', `Reset ${a.name} config files to defaults? A backup is kept.`, 'Reset')) return
  const out = await run(api(`/api/manage/${a.id}/reset`, { method: 'POST' }))
  toast(`Reset ${out.reset.length} file${out.reset.length === 1 ? '' : 's'}`)
  refreshAgents()
})

on('agentClear', async el => {
  const a = agentOf(el.dataset.id)
  if (!await confirmBox('Clear config', `Move ${a.root} to trash? Logins, history and settings go with it. Restore from Backups → Trash.`, 'Clear')) return
  await run(api(`/api/manage/${a.id}/clear`, { method: 'POST' }), 'Moved to trash')
  refreshAgents()
})

on('agentLeftovers', async el => {
  const paths = $$('#leftovers input:checked').map(i => i.value)
  if (!paths.length) return toast('Pick something', 'bad')
  const installed = el.dataset.installed === 'true'
  if (!await confirmBox(installed ? 'Remove data' : 'Remove leftovers', `Move ${paths.length} item${paths.length > 1 ? 's' : ''} to trash?${installed ? ' The agent is still installed.' : ''}`, 'Remove')) return
  await run(api(`/api/manage/${el.dataset.id}/leftovers`, { method: 'POST', body: { paths } }), 'Moved to trash')
  refreshAgents()
})
