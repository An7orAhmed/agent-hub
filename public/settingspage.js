import { icon } from './icons.js'
import { $, toast } from './core.js'
import { pages, top, on } from './shared.js'
import { prefs, setPref } from './prefs.js'
import { tung, askPermission } from './notify.js'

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

function render(main) {
  const p = prefs()
  main.innerHTML = top('Settings') + `
    <div class="grid g2">
      <div class="card">
        <h3>${icon('bell')}Notifications</h3>
        ${row('volume', 'Sound', `${sw('sound')}`)}
        ${row('sliders', 'Volume', `<input type="range" min="0" max="1" step="0.05" value="${p.volume}" id="prefvol" ${p.sound ? '' : 'disabled'}><button class="btn sm icon" data-act="prefTest" title="Test">${icon('play')}</button>`)}
        ${row('laptop', 'System popup', `${permissionChip()}${sw('system')}`)}
        ${row('target', 'Notify on', `<div class="chips">${chip('onDone', 'check', 'Done')}${chip('onFailed', 'alert', 'Failed')}${chip('onStopped', 'stop', 'Stopped')}</div>`)}
        ${row('filter', 'From', `<div class="chips">${chip('fromRuns', 'bot', 'AI runs')}${chip('fromTasks', 'terminal', 'Tasks')}</div>`)}
      </div>
      <div class="card">
        <h3>${icon('msg')}Toasts</h3>
        ${row('layers', 'Stack', sw('stack'))}
        ${row('clock', 'Auto dismiss', sw('autoDismiss'))}
        ${row('timer', 'After', `<select id="prefsec" ${p.autoDismiss ? '' : 'disabled'}>${[2, 3, 4, 6, 8, 12, 20].map(n => `<option value="${n}" ${n === p.dismissSeconds ? 'selected' : ''}>${n}s</option>`).join('')}</select>`)}
        ${row('list', 'Max shown', `<select id="prefmax">${[1, 3, 5, 8].map(n => `<option value="${n}" ${n === p.maxToasts ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}
        ${row('eye', 'Preview', `<button class="btn sm" data-act="prefPreview">${icon('play')}Show</button>`)}
      </div>
      <div class="card">
        <h3>${icon('flame')}Prompt cache</h3>
        ${row('timer', 'Expires after', `<select id="prefcache">${[5, 60].map(n => `<option value="${n}" ${n === p.cacheMinutes ? 'selected' : ''}>${n} min</option>`).join('')}</select>`)}
      </div>
    </div>`
  $('#prefvol', main).addEventListener('input', e => setPref('volume', Number(e.target.value)))
  $('#prefvol', main).addEventListener('change', () => tung(true))
  $('#prefsec', main).addEventListener('change', e => setPref('dismissSeconds', Number(e.target.value)))
  $('#prefcache', main).addEventListener('change', e => setPref('cacheMinutes', Number(e.target.value)))
  $('#prefmax', main).addEventListener('change', e => setPref('maxToasts', Number(e.target.value)))
}

pages.settings = main => render(main)

const rerender = () => {
  const main = $('#main')
  if (main && location.hash.startsWith('#/settings')) render(main)
}

on('prefToggle', el => {
  setPref(el.dataset.key, !prefs()[el.dataset.key])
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
