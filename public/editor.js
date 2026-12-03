import { esc } from './core.js'

const MAX_HIGHLIGHT = 300000

const words = s => new Set(s.split(' '))
const C_KW = 'if else for while do switch case default break continue return goto try catch finally throw throws new delete class struct enum union interface extends implements import package namespace using public private protected internal static final const volatile abstract virtual override sealed readonly void var let val fun func fn def go defer chan select map range type typedef template typename this self super is as in of where match impl trait pub mod use crate mut ref move async await yield lazy lateinit open data object companion init deinit guard extension protocol inout operator sizeof inline extern register signed unsigned auto export from get set static_cast dynamic_cast required late factory dynamic with assert loop unsafe dyn'
const LANGS = {
  js: { kw: 'await break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield async get set as interface type enum implements private public protected readonly declare namespace abstract satisfies keyof infer', lit: 'true false null undefined NaN Infinity', line: '//', block: true, str: ['"', "'", '`'], deco: true },
  c: { kw: C_KW, lit: 'true false null nil None NULL nullptr', line: '//', block: true, str: ['"""', '"', "'", '`'], deco: true },
  py: { kw: 'and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case self cls print', lit: 'True False None', line: '#', str: ['"""', "'''", '"', "'"], deco: true },
  sh: { kw: 'if then else elif fi for while until do done case esac function in return export local echo exit source alias set unset readonly shift cd sudo npm npx yarn pnpm git brew', lit: 'true false', line: '#', str: ['"', "'"], vars: true },
  rb: { kw: 'alias and begin break case class def defined do else elsif end ensure for if in module next not or redo rescue retry return self super then undef unless until when while yield require attr_accessor puts', lit: 'true false nil', line: '#', str: ['"', "'"] },
  sql: { kw: 'select from where insert into values update set delete create table drop alter add index primary key foreign references join left right inner outer on group by order having limit offset as and or not null is in exists distinct union all case when then else end view returning default unique check constraint', lit: 'true false null', line: '--', block: true, str: ["'", '"'], nocase: true },
  lua: { kw: 'and break do else elseif end for function goto if in local not or repeat return then until while', lit: 'true false nil', line: '--', str: ['"', "'"] },
  json: { json: true },
  yaml: { conf: 'yaml', lit: 'true false null yes no on off', line: '#', str: ['"', "'"] },
  toml: { conf: 'toml', lit: 'true false', line: '#', str: ['"""', '"', "'"] },
  ini: { conf: 'toml', lit: 'true false', line: '[#;]', str: ['"', "'"] },
  css: { css: true },
  html: { html: true },
  md: { md: true },
  docker: { kw: 'FROM RUN CMD LABEL EXPOSE ENV ADD COPY ENTRYPOINT VOLUME USER WORKDIR ARG ONBUILD STOPSIGNAL HEALTHCHECK SHELL AS', lit: '', line: '#', str: ['"', "'"], vars: true },
  make: { kw: 'ifeq ifneq ifdef ifndef else endif include define endef export', lit: '', line: '#', str: ['"', "'"], vars: true }
}

const EXT = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js', vue: 'html', svelte: 'html',
  c: 'c', h: 'c', cc: 'c', cpp: 'c', hpp: 'c', cs: 'c', java: 'c', kt: 'c', kts: 'c', swift: 'c', go: 'c', rs: 'c', dart: 'c', php: 'c', scala: 'c', m: 'c', mm: 'c', gradle: 'c', groovy: 'c', zig: 'c',
  py: 'py', pyi: 'py', sh: 'sh', bash: 'sh', zsh: 'sh', fish: 'sh', rb: 'rb', sql: 'sql', lua: 'lua',
  json: 'json', jsonc: 'js', json5: 'js', lock: 'json', yml: 'yaml', yaml: 'yaml', toml: 'toml', ini: 'ini', cfg: 'ini', conf: 'ini', properties: 'ini', env: 'sh',
  css: 'css', scss: 'css', sass: 'css', less: 'css', html: 'html', htm: 'html', xml: 'html', svg: 'html', plist: 'html', xib: 'html', storyboard: 'html',
  md: 'md', markdown: 'md', mdx: 'md'
}
const NAMES = { dockerfile: 'docker', makefile: 'make', gemfile: 'rb', podfile: 'rb', rakefile: 'rb', '.gitignore': 'sh', '.npmrc': 'ini', '.editorconfig': 'ini', '.zshrc': 'sh', '.bashrc': 'sh' }

export function detectLang(path = '', text = '') {
  const name = path.split('/').pop().toLowerCase()
  if (NAMES[name]) return NAMES[name]
  if (name.startsWith('.env')) return 'sh'
  if (name.startsWith('dockerfile')) return 'docker'
  const ext = name.includes('.') ? name.split('.').pop() : ''
  if (EXT[ext]) return EXT[ext]
  const head = text.slice(0, 200)
  const bang = head.match(/^#!.*\b(python|node|bash|sh|zsh|ruby)/)
  if (bang) return { python: 'py', node: 'js', ruby: 'rb' }[bang[1]] || 'sh'
  const first = head.trimStart()[0]
  if (first === '{' || first === '[') return 'json'
  if (first === '<') return 'html'
  return null
}

const END = '$(?![\\s\\S])'
const escRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const strRe = q => q.length === 3 ? `${escRe(q)}[\\s\\S]*?(?:${escRe(q)}|${END})` : q === '`' ? '`(?:\\\\[\\s\\S]|[^`\\\\])*`?' : `${escRe(q)}(?:\\\\.|[^${escRe(q)}\\\\\\n])*${escRe(q)}?`
const NUM = '\\b(?:0[xob][\\da-f_]+|\\d[\\d_]*(?:\\.\\d+)?(?:e[+-]?\\d+)?)[a-z]*\\b'

function rulesFor(lang) {
  const L = LANGS[lang]
  if (L.json) return [['str key', '"(?:\\\\.|[^"\\\\\\n])*"(?=\\s*:)'], ['str', '"(?:\\\\.|[^"\\\\\\n])*"?'], ['num', '-?' + NUM], ['lit', '\\b(?:true|false|null)\\b'], ['com', '//.*']]
  if (L.css) return [['com', `/\\*[\\s\\S]*?(?:\\*/|${END})`], ['str', strRe('"')], ['str', strRe("'")], ['kw', '@[\\w-]+'], ['num', '#[\\da-fA-F]{3,8}\\b'], ['key', '[\\w-]+(?=\\s*:[^:{]*[;}\\n])'], ['num', '-?\\d*\\.?\\d+(?:px|r?em|%|vh|vw|s|ms|deg|fr|ch)?\\b'], ['fn', '[\\w-]+(?=\\()'], ['type', '[.#][\\w-]+']]
  if (L.html) return [['com', `<!--[\\s\\S]*?(?:-->|${END})`], ['kw', '<!?/?[\\w:.-]+|/?>'], ['key', '[\\w:@.#-]+(?==)'], ['str', strRe('"')], ['str', strRe("'")], ['lit', '&\\w+;']]
  if (L.md) return [['kw', '^#{1,6} .*'], ['str', '^\\s*(?:```|~~~)[\\s\\S]*?(?:^\\s*(?:```|~~~)|$(?![\\s\\S]))'], ['str', '`[^`\\n]+`'], ['key', '\\*\\*[^*\\n]+\\*\\*|__[^_\\n]+__'], ['fn', '!?\\[[^\\]\\n]*\\]\\([^)\\n]*\\)'], ['num', '^\\s*(?:[-*+]|\\d+\\.)(?= )'], ['com', '^\\s*>.*|<!--[\\s\\S]*?-->']]
  const rules = []
  if (L.block) rules.push(['com', `/\\*[\\s\\S]*?(?:\\*/|${END})`])
  if (L.line) rules.push(['com', `${L.line.startsWith('[') ? L.line : escRe(L.line)}.*`])
  for (const q of L.str) rules.push(['str', strRe(q)])
  if (L.conf === 'toml') rules.push(['type', '^\\s*\\[\\[?[^\\]\\n]*\\]\\]?'], ['key', '^\\s*[\\w.-]+(?=\\s*=)'])
  if (L.conf === 'yaml') rules.push(['key', '^\\s*(?:- )?[\\w./-]+(?=\\s*:(?:\\s|$))'], ['kw', '^---$|[&*][\\w-]+|!!\\w+'])
  if (L.vars) rules.push(['key', '\\$\\{[^}\\n]*\\}|\\$\\(|\\$[\\w@#?$!*-]+'])
  if (L.deco) rules.push(['type', '@[\\w.]+'])
  rules.push(['num', NUM], ['word', '[A-Za-z_$][\\w$]*'])
  return rules
}

const compiled = new Map()
function grammar(lang) {
  if (compiled.has(lang)) return compiled.get(lang)
  const L = LANGS[lang]
  const rules = rulesFor(lang)
  const g = {
    re: new RegExp(rules.map(([, r]) => `(${r})`).join('|'), L.nocase ? 'gmi' : 'gm'),
    classes: rules.map(([c]) => c),
    kw: L.kw ? words(L.nocase ? L.kw.toLowerCase() : L.kw) : null,
    lit: L.lit ? words(L.lit) : null,
    nocase: L.nocase
  }
  compiled.set(lang, g)
  return g
}

export function tokens(text, lang) {
  if (!lang || !LANGS[lang] || text.length > MAX_HIGHLIGHT) return [[null, text]]
  const g = grammar(lang)
  const out = []
  let last = 0
  g.re.lastIndex = 0
  for (let m; (m = g.re.exec(text));) {
    if (!m[0]) {
      g.re.lastIndex++
      continue
    }
    if (m.index > last) out.push([null, text.slice(last, m.index)])
    let cls = g.classes[m.slice(1).findIndex(x => x !== undefined)]
    if (cls === 'word') {
      const w = g.nocase ? m[0].toLowerCase() : m[0]
      cls = g.kw?.has(w) ? 'kw' : g.lit?.has(m[0]) ? 'lit' : /^\s*\(/.test(text.slice(g.re.lastIndex, g.re.lastIndex + 3)) ? 'fn' : /^[A-Z][a-z]/.test(m[0]) ? 'type' : null
    }
    out.push([cls, m[0]])
    last = g.re.lastIndex
  }
  if (last < text.length) out.push([null, text.slice(last)])
  return out
}

export function highlightLines(text, lang) {
  const lines = ['']
  for (const [cls, t] of tokens(text, lang)) {
    t.split('\n').forEach((part, i) => {
      if (i) lines.push('')
      if (part) lines[lines.length - 1] += cls ? `<span class="${cls.split(' ').map(c => `t-${c}`).join(' ')}">${esc(part)}</span>` : esc(part)
    })
  }
  return lines
}

export function createEditor(host, { value = '', path = '', readonly = false, onSelect } = {}) {
  host.innerHTML = '<div class="ce"><div class="ce-inner"><pre class="ce-hl" aria-hidden="true"></pre><textarea class="ce-input" spellcheck="false" autocomplete="off" autocapitalize="off"></textarea></div></div>'
  const box = host.firstChild
  const pre = $q(box, '.ce-hl')
  const input = $q(box, '.ce-input')
  input.readOnly = readonly
  input.value = value
  const lang = detectLang(path, value)
  let starts = [0]
  let selected = null
  let anchor = null
  let frame = 0

  const lineAt = i => {
    let lo = 0
    let hi = starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (starts[mid] <= i) lo = mid
      else hi = mid - 1
    }
    return lo
  }

  function paint() {
    frame = 0
    const text = input.value
    starts = [0]
    for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1)
    box.style.setProperty('--g', `${String(starts.length).length + 1}ch`)
    pre.innerHTML = highlightLines(text, lang).map((l, i) => `<div class="l" data-n="${i + 1}">${l || ' '}</div>`).join('')
    selected = null
    mark()
  }

  function mark() {
    const s = selection()
    const key = s ? `${s.from}:${s.to}` : ''
    if (key === selected) return
    pre.querySelectorAll('.l.sel').forEach(l => l.classList.remove('sel'))
    if (s) for (let n = s.from; n <= s.to; n++) pre.children[n - 1]?.classList.add('sel')
    selected = key
    onSelect?.(s)
  }

  function selection() {
    const { selectionStart: a, selectionEnd: b } = input
    if (a === b) return null
    const end = input.value[b - 1] === '\n' ? b - 1 : b
    const from = lineAt(a) + 1
    const to = Math.max(from, lineAt(end) + 1)
    return { from, to, text: input.value.slice(starts[from - 1], to < starts.length ? starts[to] - 1 : undefined), lang }
  }

  const schedule = () => {
    frame ||= requestAnimationFrame(paint)
  }

  function selectLines(from, to) {
    const [a, b] = from <= to ? [from, to] : [to, from]
    input.focus({ preventScroll: true })
    input.setSelectionRange(starts[a], b + 1 < starts.length ? starts[b + 1] : input.value.length)
    mark()
  }

  input.addEventListener('input', schedule)
  for (const ev of ['select', 'keyup', 'mouseup', 'focus']) input.addEventListener(ev, mark)
  document.addEventListener('selectionchange', () => document.activeElement === input && mark())
  box.addEventListener('scroll', () => box.style.setProperty('--sx', `${box.scrollLeft}px`), { passive: true })
  input.addEventListener('mousedown', e => {
    const gutter = parseFloat(getComputedStyle(pre).paddingLeft) - 6
    if (e.clientX - box.getBoundingClientRect().left > gutter) return
    e.preventDefault()
    const y = e.clientY - pre.getBoundingClientRect().top
    const rows = pre.children
    let lo = 0
    let hi = rows.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (rows[mid].offsetTop - pre.offsetTop <= y) lo = mid
      else hi = mid - 1
    }
    if (!e.shiftKey || anchor == null) anchor = lo
    selectLines(anchor, lo)
  })
  input.addEventListener('keydown', e => {
    if (e.key !== 'Tab' || readonly) return
    e.preventDefault()
    input.setRangeText('  ', input.selectionStart, input.selectionEnd, 'end')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  box.addEventListener('mousedown', e => {
    if (e.target !== box && e.target !== box.firstChild) return
    e.preventDefault()
    input.focus()
  })
  paint()

  return {
    input,
    lang,
    selection,
    refresh: paint,
    setWrap: on => box.classList.toggle('wrap', on)
  }
}

function $q(root, sel) {
  return root.querySelector(sel)
}

export function askPrompt(path, sel) {
  if (!sel) return `In ${path}: `
  const where = sel.from === sel.to ? `line ${sel.from}` : `lines ${sel.from}-${sel.to}`
  return `In ${path} ${where}:\n\`\`\`${sel.lang || ''}\n${sel.text}\n\`\`\`\n`
}
