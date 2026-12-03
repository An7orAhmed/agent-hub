import { icon } from './icons.js'
import { $, $$, esc, api, ago, toast, run, confirmBox, loading, empty } from './core.js'
import { detectLang, tokens } from './editor.js'

const WORKTREE = 'WORKTREE'
const BIG = 2500
const STATUS = { M: ['', 'M', 'Modified'], A: ['ok', 'A', 'Added'], D: ['bad', 'D', 'Deleted'], R: ['on', 'R', 'Renamed'], C: ['on', 'C', 'Copied'], T: ['', 'T', 'Type changed'], U: ['bad', 'U', 'Conflict'] }

const pref = (key, fallback) => {
  try {
    return localStorage.getItem(`hub.diff.${key}`) ?? fallback
  } catch {
    return fallback
  }
}
const savePref = (key, value) => {
  try {
    localStorage.setItem(`hub.diff.${key}`, value)
  } catch {}
}

let view = null
let keyHandler = null

function mount(cls) {
  close()
  const el = document.createElement('div')
  el.className = `dv ${cls}`
  el.setAttribute('role', 'dialog')
  document.body.appendChild(el)
  keyHandler = e => {
    if ($('#layer').innerHTML) return
    if (e.key === 'Escape') {
      e.stopImmediatePropagation()
      e.preventDefault()
      close()
      return
    }
    view?.onKey?.(e)
  }
  window.addEventListener('keydown', keyHandler, true)
  return el
}

function close() {
  if (keyHandler) window.removeEventListener('keydown', keyHandler, true)
  keyHandler = null
  view?.observer?.disconnect()
  view?.el.remove()
  const done = view?.onClose
  view = null
  done?.()
}

const q = (path, params) => `${path}?${new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '')).toString()}`

export function parsePatch(text) {
  const meta = []
  const hunks = []
  let hunk = null
  let binary = false
  for (const line of text.split('\n')) {
    const h = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/)
    if (h) {
      hunk = { oldStart: Number(h[1]), newStart: Number(h[2]), title: h[3].trim(), lines: [] }
      hunks.push(hunk)
    } else if (hunk) {
      const t = line[0]
      if (t === '+' || t === '-' || t === ' ') hunk.lines.push({ t, text: line.slice(1) })
      else if (t === '\\') hunk.lines.push({ t: '\\', text: line.slice(2) })
    } else {
      if (/^Binary files|^GIT binary patch/.test(line)) binary = true
      if (/^(new|deleted) file mode|^old mode|^new mode|^similarity index|^rename (from|to)|^copy (from|to)/.test(line)) meta.push(line)
    }
  }
  return { meta, hunks, binary }
}

function changedRange(a, b) {
  const max = Math.min(a.length, b.length)
  let p = 0
  while (p < max && a[p] === b[p]) p++
  let s = 0
  while (s < max - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++
  if (!p && !s) return [null, null]
  return [[p, a.length - s], [p, b.length - s]]
}

function seg(cls, text, mark) {
  const list = cls ? cls.split(' ').map(c => `t-${c}`) : []
  if (mark) list.push('x')
  return list.length ? `<span class="${list.join(' ')}">${esc(text)}</span>` : esc(text)
}

function code(text, lang, range) {
  const parts = tokens(text, lang)
  if (!range || range[0] >= range[1]) return parts.map(([c, t]) => seg(c, t)).join('')
  let pos = 0
  let out = ''
  for (const [c, t] of parts) {
    const end = pos + t.length
    const cuts = [pos, Math.max(pos, Math.min(end, range[0])), Math.max(pos, Math.min(end, range[1])), end]
    for (let i = 0; i < 3; i++) {
      const piece = text.slice(cuts[i], cuts[i + 1])
      if (piece) out += seg(c, piece, i === 1)
    }
    pos = end
  }
  return out
}

function pairs(lines) {
  const rows = []
  for (let i = 0; i < lines.length;) {
    const l = lines[i]
    if (l.t === '-' || l.t === '+') {
      const dels = []
      const adds = []
      while (i < lines.length && lines[i].t === '-') dels.push(lines[i++])
      while (i < lines.length && lines[i].t === '+') adds.push(lines[i++])
      for (let k = 0; k < Math.max(dels.length, adds.length); k++) rows.push({ del: dels[k], add: adds[k] })
    } else {
      rows.push({ ctx: l })
      i++
    }
  }
  return rows
}

export function renderPatch(text, path, { split = true } = {}) {
  const { hunks, binary, meta } = parsePatch(text)
  const metaHtml = meta.length ? `<div class="dv-meta">${meta.map(m => `<span>${esc(m)}</span>`).join('')}</div>` : ''
  if (binary) return `${metaHtml}<div class="dv-note">${icon('file')}Binary file</div>`
  if (!hunks.length) return `${metaHtml}<div class="dv-note">${icon('check')}No content changes</div>`
  const lang = detectLang(path)
  const body = hunks.map(h => {
    let o = h.oldStart
    let n = h.newStart
    const head = `<tr class="hk"><td colspan="${split ? 4 : 3}">@@ −${h.oldStart} +${h.newStart} @@ ${esc(h.title)}</td></tr>`
    if (!split) {
      let out = head
      let dels = ''
      let adds = ''
      const flushRun = () => {
        out += dels + adds
        dels = ''
        adds = ''
      }
      for (const r of pairs(h.lines)) {
        if (r.ctx) {
          flushRun()
          out += r.ctx.t === '\\' ? `<tr class="nl"><td></td><td></td><td>${esc(r.ctx.text)}</td></tr>` : `<tr><td class="n">${o++}</td><td class="n">${n++}</td><td class="c"> ${code(r.ctx.text, lang)}</td></tr>`
          continue
        }
        const [rd, ra] = r.del && r.add ? changedRange(r.del.text, r.add.text) : [null, null]
        if (r.del) dels += `<tr class="d"><td class="n">${o++}</td><td class="n"></td><td class="c">-${code(r.del.text, lang, rd)}</td></tr>`
        if (r.add) adds += `<tr class="a"><td class="n"></td><td class="n">${n++}</td><td class="c">+${code(r.add.text, lang, ra)}</td></tr>`
      }
      flushRun()
      return out
    }
    return head + pairs(h.lines).map(r => {
      if (r.ctx) {
        if (r.ctx.t === '\\') return `<tr class="nl"><td></td><td>${esc(r.ctx.text)}</td><td></td><td></td></tr>`
        const html = code(r.ctx.text, lang)
        return `<tr><td class="n">${o++}</td><td class="c">${html}</td><td class="n">${n++}</td><td class="c">${html}</td></tr>`
      }
      const [rd, ra] = r.del && r.add ? changedRange(r.del.text, r.add.text) : [null, null]
      const left = r.del ? `<td class="n d">${o++}</td><td class="c d">${code(r.del.text, lang, rd)}</td>` : '<td class="n e"></td><td class="c e"></td>'
      const right = r.add ? `<td class="n a">${n++}</td><td class="c a">${code(r.add.text, lang, ra)}</td>` : '<td class="n e"></td><td class="c e"></td>'
      return `<tr>${left}${right}</tr>`
    }).join('')
  }).join('')
  return `${metaHtml}<table class="dv-table ${split ? 'split' : 'unified'}">${split ? '<colgroup><col class="cn"><col><col class="cn"><col></colgroup>' : '<colgroup><col class="cn"><col class="cn"><col></colgroup>'}<tbody>${body}</tbody></table>`
}

const lineCount = f => (f.add || 0) + (f.del || 0)
const splitName = p => {
  const i = p.lastIndexOf('/')
  return i < 0 ? ['', p] : [p.slice(0, i + 1), p.slice(i + 1)]
}

function statusChip(f) {
  const code = f.untracked ? 'A' : f.status
  const [cls, letter, title] = STATUS[code] || ['', code, code]
  return `<span class="chip ${cls} dv-st" title="${f.untracked ? 'New file' : title}">${letter}</span>`
}

const bar = f => {
  const total = lineCount(f)
  if (!total) return ''
  const a = Math.round((f.add / total) * 5)
  return `<span class="dv-bar">${'<i class="a"></i>'.repeat(a)}${'<i class="d"></i>'.repeat(5 - a)}</span>`
}

export async function openDiffView(project, { to = WORKTREE, from = '', file = null, name = '' } = {}) {
  const el = mount('dv-compare')
  view = {
    el,
    project,
    to,
    from,
    file,
    commits: [],
    refs: [],
    more: false,
    data: null,
    q: '',
    fq: '',
    split: pref('mode', 'split') === 'split',
    wrap: pref('wrap', 'on') === 'on',
    side: pref('side', 'on') === 'on',
    open: new Set(),
    closed: new Set(),
    onKey
  }
  el.innerHTML = `
    <header class="dv-head">
      <button class="btn sm icon" data-dv="side" title="Commits">${icon('sidebar')}</button>
      <div class="dv-title">${icon('diff')}<span class="ellipsis">${esc(name || project.split('/').pop())}</span></div>
      <div class="dv-cmp" id="dvcmp"></div>
      <span class="sp"></span>
      <span class="dv-sum" id="dvsum"></span>
      <div class="tabs dv-mode"><button class="tab" data-dv="split" title="Side by side">${icon('columns')}<span class="hide-sm">Split</span></button><button class="tab" data-dv="unified" title="Unified">${icon('rows')}<span class="hide-sm">Unified</span></button></div>
      <button class="btn sm" data-dv="wrap" title="Wrap lines">${icon('wrap')}<span class="hide-sm">Wrap</span></button>
      <button class="btn sm icon" data-dv="close" title="Close (Esc)">${icon('x')}</button>
    </header>
    <div class="dv-body">
      <aside class="dv-commits">
        <div class="dv-search"><input class="input" id="dvq" placeholder="Filter commits" autocomplete="off"></div>
        <div class="dv-clist" id="dvclist">${loading()}</div>
      </aside>
      <aside class="dv-files">
        <div class="dv-info" id="dvinfo"></div>
        <div class="dv-search"><input class="input" id="dvfq" placeholder="Filter files" autocomplete="off"></div>
        <div class="dv-flist" id="dvflist"></div>
      </aside>
      <section class="dv-diff" id="dvdiff">${loading()}</section>
    </div>`
  syncToggles()
  el.addEventListener('click', onClick)
  $('#dvq', el).addEventListener('input', e => {
    view.q = e.target.value.toLowerCase()
    renderCommits()
  })
  $('#dvfq', el).addEventListener('input', e => {
    view.fq = e.target.value.toLowerCase()
    renderFiles()
  })
  loadLog()
  loadCompare()
}

function syncToggles() {
  const el = view.el
  el.classList.toggle('no-side', !view.side)
  el.classList.toggle('wrap', view.wrap)
  $$('[data-dv="split"]', el).forEach(b => b.classList.toggle('on', view.split))
  $$('[data-dv="unified"]', el).forEach(b => b.classList.toggle('on', !view.split))
  $('[data-dv="wrap"]', el).classList.toggle('on', view.wrap)
  $('[data-dv="side"]', el).classList.toggle('on', view.side)
}

async function loadLog(append = false) {
  const v = view
  const out = await api(q('/api/git/log', { project: v.project, skip: append ? v.commits.length : 0, limit: 150 })).catch(e => ({ error: e.message }))
  if (view !== v) return
  if (out.error) return ($('#dvclist', v.el).innerHTML = empty('alert', out.error))
  v.commits = append ? v.commits.concat(out.commits) : out.commits
  v.more = out.more
  v.refs = out.refs
  renderCommits()
  renderCompare()
}

async function loadCompare() {
  const v = view
  $('#dvdiff', v.el).innerHTML = loading()
  $('#dvflist', v.el).innerHTML = ''
  $('#dvinfo', v.el).innerHTML = ''
  $('#dvsum', v.el).innerHTML = ''
  renderCompare()
  renderCommits()
  const key = `${v.to}|${v.from}`
  const data = await api(q('/api/git/compare', { project: v.project, to: v.to, from: v.from })).catch(e => ({ error: e.message }))
  if (view !== v || key !== `${v.to}|${v.from}`) return
  if (data.error) {
    v.data = null
    $('#dvdiff', v.el).innerHTML = empty('alert', data.error)
    return
  }
  v.data = data
  v.open = new Set()
  v.closed = new Set(data.files.filter(f => lineCount(f) > BIG || f.cut).map(f => f.path))
  if (v.file) v.closed.delete(v.file)
  renderCompare()
  renderInfo()
  renderFiles()
  renderDiff()
}

function refLabel(ref) {
  if (!ref) return ''
  if (ref === WORKTREE) return 'Uncommitted'
  const c = view.commits.find(x => x.hash === ref || x.short === ref)
  return c ? c.short : ref.length === 40 ? ref.slice(0, 7) : ref
}

function refOptions(current, extra) {
  const groups = [['branch', 'Branches'], ['remote', 'Remote'], ['tag', 'Tags']]
  const known = new Set(view.refs.map(r => r.name))
  const custom = current && !known.has(current) && !extra.some(([v]) => v === current) ? `<option value="${esc(current)}" selected>${esc(refLabel(current))}</option>` : ''
  return extra.map(([v, label]) => `<option value="${esc(v)}" ${v === current ? 'selected' : ''}>${esc(label)}</option>`).join('') + custom
    + groups.map(([kind, label]) => {
      const list = view.refs.filter(r => r.kind === kind)
      return list.length ? `<optgroup label="${label}">${list.map(r => `<option value="${esc(r.name)}" ${r.name === current ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</optgroup>` : ''
    }).join('')
}

function renderCompare() {
  const v = view
  const box = $('#dvcmp', v.el)
  if (!box) return
  const parentLabel = v.to === WORKTREE ? 'HEAD' : 'Parent'
  box.innerHTML = `
    <label class="dv-pick" title="Base"><span>${icon('target')}</span><select id="dvfrom">${refOptions(v.from, [['', parentLabel]])}</select></label>
    <button class="btn sm icon" data-dv="swap" title="Swap" ${v.from && v.to !== WORKTREE ? '' : 'disabled'}>${icon('swap')}</button>
    <label class="dv-pick" title="Target"><span>${icon('right')}</span><select id="dvto">${refOptions(v.to, [[WORKTREE, 'Uncommitted']])}</select></label>
    ${v.from ? `<button class="btn sm icon" data-dv="clearbase" title="Back to parent">${icon('x')}</button>` : ''}`
  $('#dvfrom', box).onchange = e => setRange(v.to, e.target.value)
  $('#dvto', box).onchange = e => setRange(e.target.value, v.from)
}

function setRange(to, from) {
  view.to = to
  view.from = from === to ? '' : from
  view.file = null
  loadCompare()
}

function renderCommits() {
  const v = view
  const list = $('#dvclist', v.el)
  if (!list) return
  const shown = v.commits.filter(c => !v.q || `${c.subject} ${c.author} ${c.short} ${c.refs.join(' ')}`.toLowerCase().includes(v.q))
  const isFrom = c => v.from && (v.from === c.hash || v.from === c.short)
  const isTo = c => v.to === c.hash || v.to === c.short
  list.innerHTML = `
    <div class="dv-commit ${v.to === WORKTREE ? 'on' : ''}" data-dv="pick" data-hash="${WORKTREE}">
      <span class="dv-dot wt"></span>
      <div class="col"><span class="ellipsis">Uncommitted changes</span><span class="small muted">Working tree</span></div>
    </div>
    ${shown.map(c => `
    <div class="dv-commit ${isTo(c) ? 'on' : ''} ${isFrom(c) ? 'base' : ''}" data-dv="pick" data-hash="${c.hash}" title="${esc(c.hash)}\nShift click to set as base">
      <span class="dv-dot ${c.parents.length > 1 ? 'mg' : ''}"></span>
      <div class="col">
        <span class="ellipsis">${esc(c.subject)}</span>
        <span class="small muted ellipsis"><span class="mono">${c.short}</span> · ${esc(c.author)} · ${ago(c.time)}</span>
        ${c.refs.length ? `<span class="chips">${c.refs.slice(0, 3).map(r => `<span class="chip ${r.startsWith('HEAD') ? 'on' : ''}">${esc(r.replace('HEAD -> ', ''))}</span>`).join('')}</span>` : ''}
      </div>
      <button class="btn sm icon dv-base ${isFrom(c) ? 'on' : ''}" data-dv="base" data-hash="${c.hash}" title="${isFrom(c) ? 'Clear base' : 'Compare from here'}">${icon('target')}</button>
    </div>`).join('')}
    ${v.more && !v.q ? `<button class="btn sm dv-more" data-dv="more">${icon('in')}Load more</button>` : ''}`
}

function renderInfo() {
  const v = view
  const d = v.data
  const box = $('#dvinfo', v.el)
  const c = d.commit
  let html = ''
  if (d.custom) {
    html = `<div class="dv-range"><span class="chip mono">${esc(d.fromCommit?.short || 'root')}</span>${icon('right')}<span class="chip mono">${esc(c ? c.short : 'Uncommitted')}</span></div>
      <div class="small muted">${d.fromCommit ? esc(d.fromCommit.subject) : ''}${c ? ` → ${esc(c.subject)}` : ''}</div>`
  } else if (c) {
    html = `<div class="dv-subj">${esc(c.subject)}</div>
      ${c.body ? `<div class="dv-msg">${esc(c.body)}</div>` : ''}
      <div class="small muted row" style="gap:6px;flex-wrap:wrap"><button class="chip mono" data-dv="copy" data-text="${c.hash}" title="Copy hash">${c.short}${icon('copy')}</button>${esc(c.author)} · ${ago(c.time)}${c.parents.length > 1 ? ' · merge' : ''}</div>`
  } else html = `<div class="dv-subj">Uncommitted changes</div><div class="small muted">Against ${d.head ? 'HEAD' : 'empty repo'}</div>`
  box.innerHTML = html
  $('#dvsum', v.el).innerHTML = `<span class="muted">${d.files.length} file${d.files.length === 1 ? '' : 's'}</span><span class="add">+${d.add}</span><span class="del">−${d.del}</span>`
}

function renderFiles() {
  const v = view
  const box = $('#dvflist', v.el)
  if (!box || !v.data) return
  const files = v.data.files.filter(f => !v.fq || f.path.toLowerCase().includes(v.fq))
  box.innerHTML = files.map(f => {
    const [dir, base] = splitName(f.path)
    return `<div class="dv-file ${v.file === f.path ? 'on' : ''}" data-dv="jump" data-path="${esc(f.path)}" title="${esc(f.from ? `${f.from} → ${f.path}` : f.path)}">
      ${statusChip(f)}
      <span class="dv-fname"><b>${esc(base)}</b><span class="muted">${esc(dir)}</span></span>
      <span class="dv-n">${f.binary ? '<span class="muted">bin</span>' : `<span class="add">+${f.add}</span><span class="del">−${f.del}</span>`}</span>
    </div>`
  }).join('') || '<div class="small muted" style="padding:10px">No files</div>'
}

function renderDiff() {
  const v = view
  const box = $('#dvdiff', v.el)
  v.observer?.disconnect()
  if (!v.data.files.length) return (box.innerHTML = empty('check', v.to === WORKTREE ? 'Working tree clean' : 'No changes'))
  box.innerHTML = v.data.files.map((f, i) => `
    <article class="dv-sec" data-i="${i}" id="dvf-${i}">
      <div class="dv-sh" data-dv="toggle" data-i="${i}">
        <span class="dv-car">${icon('right')}</span>
        ${statusChip(f)}
        <span class="mono ellipsis dv-sp">${f.from ? `<span class="muted">${esc(f.from)} → </span>` : ''}${esc(f.path)}</span>
        <span class="sp"></span>
        ${f.binary ? '' : `<span class="dv-n"><span class="add">+${f.add}</span><span class="del">−${f.del}</span></span>${bar(f)}`}
        <button class="btn sm icon" data-dv="copy" data-text="${esc(f.path)}" title="Copy path">${icon('copy')}</button>
      </div>
      <div class="dv-sb"></div>
    </article>`).join('')
  v.observer = new IntersectionObserver(entries => {
    for (const e of entries) if (e.isIntersecting) fill(Number(e.target.dataset.i))
  }, { root: box, rootMargin: '1200px 0px' })
  $$('.dv-sec', box).forEach(sec => {
    const f = v.data.files[Number(sec.dataset.i)]
    sec.classList.toggle('shut', v.closed.has(f.path))
    v.observer.observe(sec)
  })
  if (v.file) requestAnimationFrame(() => jump(v.file))
}

async function fill(i, force = false) {
  const v = view
  const sec = $(`#dvf-${i}`, v.el)
  const f = v.data.files[i]
  if (!sec || (!force && sec.dataset.done)) return
  const body = $('.dv-sb', sec)
  if (v.closed.has(f.path)) {
    body.innerHTML = `<button class="dv-load" data-dv="load" data-i="${i}">${icon('eye')}${f.cut ? 'Large diff, load it' : `${lineCount(f)} lines changed, show`}</button>`
    return
  }
  sec.dataset.done = '1'
  if (f.patch == null) {
    body.innerHTML = loading()
    const out = await api(q('/api/git/compare/file', { project: v.project, to: v.to, from: v.from, path: f.path, old: f.from })).catch(e => ({ error: e.message }))
    if (view !== v) return
    if (out.error) return (body.innerHTML = empty('alert', out.error))
    f.patch = out.patch
  }
  body.innerHTML = renderPatch(f.patch, f.path, { split: v.split })
}

function rerender() {
  const box = $('#dvdiff', view.el)
  const top = box.scrollTop
  $$('.dv-sec', box).forEach(sec => {
    delete sec.dataset.done
    $('.dv-sb', sec).innerHTML = ''
  })
  view.observer?.disconnect()
  $$('.dv-sec', box).forEach(sec => view.observer.observe(sec))
  box.scrollTop = top
}

function jump(path) {
  const v = view
  const i = v.data.files.findIndex(f => f.path === path)
  if (i < 0) return
  v.file = path
  $$('.dv-file', v.el).forEach(el => el.classList.toggle('on', el.dataset.path === path))
  $(`.dv-file.on`, v.el)?.scrollIntoView({ block: 'nearest' })
  $(`#dvf-${i}`, v.el)?.scrollIntoView({ block: 'start' })
}

function onKey(e) {
  const tag = document.activeElement?.tagName
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return
  const v = view
  if (!v.data?.files.length) return
  if (e.key === 'j' || e.key === 'k') {
    e.preventDefault()
    const i = v.data.files.findIndex(f => f.path === v.file)
    const next = Math.min(Math.max(i + (e.key === 'j' ? 1 : -1), 0), v.data.files.length - 1)
    jump(v.data.files[next].path)
  }
}

async function onClick(e) {
  const el = e.target.closest('[data-dv]')
  if (!el || !view) return
  const v = view
  const act = el.dataset.dv
  if (act === 'close') return close()
  if (act === 'side') {
    v.side = !v.side
    savePref('side', v.side ? 'on' : 'off')
    return syncToggles()
  }
  if (act === 'split' || act === 'unified') {
    if (v.split === (act === 'split')) return
    v.split = act === 'split'
    savePref('mode', v.split ? 'split' : 'unified')
    syncToggles()
    return v.data && rerender()
  }
  if (act === 'wrap') {
    v.wrap = !v.wrap
    savePref('wrap', v.wrap ? 'on' : 'off')
    return syncToggles()
  }
  if (act === 'more') return loadLog(true)
  if (act === 'pick') {
    const hash = el.dataset.hash
    if (e.shiftKey && hash !== WORKTREE) return setRange(v.to, v.from === hash ? '' : hash)
    return setRange(hash, v.from)
  }
  if (act === 'base') {
    e.stopPropagation()
    const hash = el.dataset.hash
    return setRange(v.to, v.from === hash ? '' : hash)
  }
  if (act === 'clearbase') return setRange(v.to, '')
  if (act === 'swap') return setRange(v.from, v.to)
  if (act === 'jump') return jump(el.dataset.path)
  if (act === 'copy') {
    e.stopPropagation()
    await navigator.clipboard?.writeText(el.dataset.text).catch(() => {})
    return toast('Copied')
  }
  if (act === 'toggle') {
    const i = Number(el.dataset.i)
    const f = v.data.files[i]
    const sec = $(`#dvf-${i}`, v.el)
    if (sec.classList.contains('shut')) {
      v.closed.delete(f.path)
      sec.classList.remove('shut')
      fill(i, true)
    } else {
      v.closed.add(f.path)
      sec.classList.add('shut')
    }
    return
  }
  if (act === 'load') {
    const i = Number(el.dataset.i)
    v.closed.delete(v.data.files[i].path)
    $(`#dvf-${i}`, v.el).classList.remove('shut')
    return fill(i, true)
  }
}

export function parseConflicts(text) {
  const lines = text.split('\n')
  const parts = []
  let plain = []
  let block = null
  let side = null
  let size = 0
  const flush = () => {
    if (plain.length) parts.push({ plain: plain.join('\n'), lines: plain.length })
    plain = []
  }
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '')
    if (!block && /^<{7}(?: |$)/.test(line)) {
      flush()
      size = 1
      block = { ours: [], base: null, theirs: [], oursLabel: line.slice(8).trim(), theirsLabel: '' }
      side = 'ours'
    } else if (block && side === 'ours' && /^\|{7}(?: |$)/.test(line)) {
      block.base = []
      side = 'base'
      size++
    } else if (block && side !== 'theirs' && /^={7}$/.test(line)) {
      side = 'theirs'
      size++
    }
    else if (block && side === 'theirs' && /^>{7}(?: |$)/.test(line)) {
      block.theirsLabel = line.slice(8).trim()
      parts.push({ conflict: { ...block, ours: block.ours.join('\n'), theirs: block.theirs.join('\n'), base: block.base && block.base.join('\n') }, lines: size + 1, choice: null, value: null })
      block = null
    } else if (block) {
      block[side].push(raw)
      size++
    }
    else plain.push(raw)
  }
  if (block) plain.unshift(...[`<<<<<<< ${block.oursLabel}`, ...block.ours, ...(block.base ? ['|||||||', ...block.base] : []), ...(side === 'theirs' ? ['=======', ...block.theirs] : [])])
  flush()
  return parts
}

const joinNonEmpty = (...xs) => xs.filter(x => x !== '').join('\n')
const CHOICES = { ours: c => c.ours, theirs: c => c.theirs, both: c => joinNonEmpty(c.ours, c.theirs), 'both-rev': c => joinNonEmpty(c.theirs, c.ours), base: c => c.base ?? '' }

export function buildResolved(parts) {
  return parts.map(p => p.plain ?? p.value).join('\n')
}

export async function openResolver(project, file, { onDone } = {}) {
  const el = mount('dv-resolve')
  view = { el, project, file, parts: [], state: null, onClose: null, onKey: resolverKey }
  el.innerHTML = `
    <header class="dv-head">
      <div class="dv-title">${icon('merge')}<span class="mono ellipsis">${esc(file)}</span></div>
      <span class="sp"></span>
      <span class="dv-sum" id="rvsum"></span>
      <button class="btn sm icon" data-rv="prev" title="Previous conflict (k)">${icon('left')}</button>
      <button class="btn sm icon" data-rv="next" title="Next conflict (j)">${icon('right')}</button>
      <button class="btn sm" data-rv="all" data-side="ours" title="Pick ours everywhere">All ours</button>
      <button class="btn sm" data-rv="all" data-side="theirs" title="Pick theirs everywhere">All theirs</button>
      <button class="btn sm primary" data-rv="save" disabled>${icon('check')}Mark resolved</button>
      <button class="btn sm icon" data-rv="close" title="Close (Esc)">${icon('x')}</button>
    </header>
    <div class="rv-body" id="rvbody">${loading()}</div>`
  el.addEventListener('click', e => resolverClick(e, onDone))
  const v = view
  const out = await api(q('/api/git/conflict', { project, path: file })).catch(e => ({ error: e.message }))
  if (view !== v) return
  const body = $('#rvbody', el)
  if (out.error) {
    body.innerHTML = `${empty('alert', out.error)}<div class="row" style="justify-content:center;gap:8px"><button class="btn sm" data-rv="take" data-side="ours">${icon('left')}Keep ours</button><button class="btn sm" data-rv="take" data-side="theirs">Keep theirs${icon('right')}</button></div>`
    return
  }
  v.state = out.state
  v.parts = parseConflicts(out.text)
  v.lang = detectLang(file, out.text)
  renderResolver()
}

const conflictsOf = () => view.parts.filter(p => p.conflict)

function blockCode(text, lang) {
  if (text === '') return '<div class="rv-empty">empty</div>'
  return text.split('\n').map(l => `<div class="rv-l">${code(l.replace(/\r$/, ''), lang) || ' '}</div>`).join('')
}

function contextHtml(text, i, first, last) {
  const lines = text.split('\n')
  const keep = 4
  const lang = view.lang
  const show = (ls, from) => ls.map((l, k) => `<div class="rv-l"><span class="rv-n">${from + k}</span>${code(l, lang) || ' '}</div>`).join('')
  const start = view.parts.slice(0, i).reduce((n, p) => n + p.lines, 1)
  if (view.expanded?.has(i) || lines.length <= keep * 2 + 2) return `<div class="rv-ctx">${show(lines, start)}</div>`
  const head = first ? [] : lines.slice(0, keep)
  const tail = last ? [] : lines.slice(-keep)
  const hidden = lines.length - head.length - tail.length
  return `<div class="rv-ctx">${show(head, start)}<button class="rv-fold" data-rv="expand" data-i="${i}">⋯ ${hidden} lines</button>${show(tail, start + lines.length - tail.length)}</div>`
}

function renderResolver() {
  const v = view
  const st = v.state
  const oursName = st?.ours || 'Ours'
  const theirsName = st?.theirs || 'Theirs'
  const list = conflictsOf()
  if (!list.length) {
    $('#rvbody', v.el).innerHTML = `${empty('check', 'No conflict markers left')}<div class="row" style="justify-content:center"><button class="btn sm primary" data-rv="save">${icon('check')}Mark resolved</button></div>`
    updateResolverBar()
    return
  }
  let n = 0
  $('#rvbody', v.el).innerHTML = v.parts.map((p, i) => {
    if (p.plain != null) return contextHtml(p.plain, i, i === 0, i === v.parts.length - 1)
    const c = p.conflict
    const k = ++n
    const pick = side => `<button class="btn sm ${p.choice === side ? 'primary' : ''}" data-rv="pick" data-i="${i}" data-side="${side}">`
    return `<div class="rv-card ${p.choice ? 'done' : ''}" id="rv-${i}" data-k="${k}">
      <div class="rv-top">
        <span class="chip ${p.choice ? 'ok' : 'bad'}">${p.choice ? icon('check') : icon('alert')}${k} / ${list.length}</span>
        <span class="sp"></span>
        ${pick('ours')}${icon('left')}Ours</button>
        ${pick('theirs')}Theirs${icon('right')}</button>
        ${pick('both')}Both</button>
        ${pick('both-rev')}Both, theirs first</button>
        ${c.base != null ? `${pick('base')}Base</button>` : ''}
        ${p.choice ? `<button class="btn sm icon" data-rv="reset" data-i="${i}" title="Undo">${icon('restore')}</button>` : ''}
      </div>
      <div class="rv-sides">
        <div class="rv-side ours ${p.choice === 'ours' ? 'picked' : ''}" data-rv="pick" data-i="${i}" data-side="ours">
          <div class="rv-lab">${icon('left')}<span class="ellipsis">Ours · ${esc(oursName)}</span></div>
          <div class="rv-code">${blockCode(c.ours, v.lang)}</div>
        </div>
        <div class="rv-side theirs ${p.choice === 'theirs' ? 'picked' : ''}" data-rv="pick" data-i="${i}" data-side="theirs">
          <div class="rv-lab"><span class="ellipsis">Theirs · ${esc(theirsName)}</span>${icon('right')}</div>
          <div class="rv-code">${blockCode(c.theirs, v.lang)}</div>
        </div>
      </div>
      ${c.base != null ? `<details class="rv-base"><summary class="small muted">Base</summary><div class="rv-code">${blockCode(c.base, v.lang)}</div></details>` : ''}
      <div class="rv-res">
        <div class="rv-lab">${icon('check')}Result${p.choice === 'custom' ? ' · edited' : ''}</div>
        <textarea class="mono rv-edit" data-i="${i}" rows="${Math.min(Math.max((p.value ?? '').split('\n').length, 2), 18)}" placeholder="Pick a side or type the result" spellcheck="false">${esc(p.value ?? '')}</textarea>
      </div>
    </div>`
  }).join('')
  $$('.rv-edit', v.el).forEach(ta => ta.addEventListener('input', () => {
    const p = v.parts[Number(ta.dataset.i)]
    p.value = ta.value
    p.choice = 'custom'
    const card = ta.closest('.rv-card')
    card.classList.add('done')
    const chip = $('.rv-top .chip', card)
    chip.className = 'chip ok'
    chip.innerHTML = `${icon('check')}${card.dataset.k} / ${conflictsOf().length}`
    ta.rows = Math.min(Math.max(ta.value.split('\n').length, 2), 18)
    updateResolverBar()
  }))
  updateResolverBar()
}

function updateResolverBar() {
  const list = conflictsOf()
  const done = list.filter(p => p.choice).length
  const sum = $('#rvsum', view.el)
  if (sum) sum.innerHTML = list.length ? `<span class="${done === list.length ? 'add' : 'del'}">${done} / ${list.length} resolved</span>` : ''
  const save = $('[data-rv="save"]', view.el)
  if (save) save.disabled = done !== list.length
}

function focusConflict(dir) {
  const v = view
  const cards = $$('.rv-card', v.el)
  if (!cards.length) return
  const body = $('#rvbody', v.el)
  const top = body.getBoundingClientRect().top + 8
  const pending = cards.filter(c => !c.classList.contains('done'))
  const pool = pending.length ? pending : cards
  const target = dir > 0
    ? pool.find(c => c.getBoundingClientRect().top > top + 4) || pool[0]
    : [...pool].reverse().find(c => c.getBoundingClientRect().top < top - 4) || pool[pool.length - 1]
  target.scrollIntoView({ block: 'start', behavior: 'smooth' })
}

function resolverKey(e) {
  const tag = document.activeElement?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return
  if (e.key === 'j' || e.key === 'k') {
    e.preventDefault()
    focusConflict(e.key === 'j' ? 1 : -1)
  }
}

async function resolverClick(e, onDone) {
  const el = e.target.closest('[data-rv]')
  if (!el || !view) return
  const v = view
  const act = el.dataset.rv
  if (act === 'close') return close()
  if (act === 'prev' || act === 'next') return focusConflict(act === 'next' ? 1 : -1)
  if (act === 'expand') {
    v.expanded = v.expanded || new Set()
    v.expanded.add(Number(el.dataset.i))
    return renderResolver()
  }
  if (act === 'pick' || act === 'reset') {
    if (e.target.closest('textarea')) return
    const p = v.parts[Number(el.dataset.i)]
    if (act === 'reset') {
      p.choice = null
      p.value = null
    } else {
      p.choice = el.dataset.side
      p.value = CHOICES[p.choice](p.conflict)
    }
    const body = $('#rvbody', v.el)
    const top = body.scrollTop
    renderResolver()
    body.scrollTop = top
    return
  }
  if (act === 'all') {
    conflictsOf().forEach(p => {
      p.choice = el.dataset.side
      p.value = CHOICES[p.choice](p.conflict)
    })
    return renderResolver()
  }
  if (act === 'take') {
    if (!await confirmBox('Keep one side', `Replace ${v.file} with the ${el.dataset.side} version and mark it resolved?`, `Keep ${el.dataset.side}`)) return
    const out = await run(api('/api/git/merge/take', { method: 'POST', body: { project: v.project, paths: [v.file], side: el.dataset.side } }), 'Resolved').catch(() => null)
    if (!out) return
    close()
    return onDone?.()
  }
  if (act === 'save') {
    const content = buildResolved(v.parts)
    el.disabled = true
    const out = await run(api('/api/git/resolve', { method: 'POST', body: { project: v.project, path: v.file, content } }), 'Resolved and staged').catch(() => null)
    if (!out) {
      el.disabled = false
      return
    }
    close()
    onDone?.()
  }
}
