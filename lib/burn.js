import fsp from 'node:fs/promises'
import path from 'node:path'
import { expand, tilde, readJson } from './files.js'
import { listContext } from './context.js'
import { listSkills, frontmatter } from './skills.js'
import { listPlugins } from './plugins.js'
import { listMcp } from './mcp.js'
import { summaries } from './sessions.js'

const DAY = 86400000
const WINDOW = 30 * DAY
const CHARS_PER_TOKEN = 4
const LONG_CONTEXT = 150000
const tokensOf = chars => Math.round(chars / CHARS_PER_TOKEN)
const level = (tokens, high, mid) => tokens >= high ? 'high' : tokens >= mid ? 'mid' : 'low'
const median = list => {
  if (!list.length) return 0
  const s = [...list].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

const TOOL_TIPS = [
  [/^Read$|read_file/i, 'Read smaller ranges with offset and limit, avoid rereading big files'],
  [/^Bash$|shell|exec_command|^exec$/i, 'Pipe noisy commands through head, tail or grep, use quiet flags'],
  [/^Grep$|^Glob$/i, 'Narrow the path or glob, use files only output mode'],
  [/WebFetch|WebSearch|fetch/i, 'Ask for a summary of the page instead of the full text'],
  [/^Task$|^Agent$/i, 'Subagent reports land in context, ask for shorter reports'],
  [/^mcp__/, 'Big MCP results, ask for fewer fields or smaller pages']
]
const toolTip = name => TOOL_TIPS.find(([rx]) => rx.test(name))?.[1] || 'Large outputs, try to narrow what it returns'

async function imports(file, seen = new Set()) {
  const full = expand(file)
  if (seen.has(full)) return []
  seen.add(full)
  const text = await fsp.readFile(full, 'utf8').catch(() => null)
  if (text == null) return []
  const out = []
  for (const m of text.matchAll(/(?:^|\s)@([~./\w-][^\s`'")]*\.\w+)/gm)) {
    const ref = m[1].startsWith('~') ? m[1] : path.resolve(path.dirname(full), m[1])
    const stat = await fsp.stat(expand(ref)).catch(() => null)
    if (!stat?.isFile()) continue
    out.push({ path: tilde(expand(ref)), size: stat.size }, ...await imports(ref, seen))
  }
  return out
}

async function contextFindings() {
  const { global, memory } = await listContext()
  const out = []
  for (const f of global.filter(x => x.exists && x.size)) {
    const extra = f.agent === 'claude' ? await imports(f.path) : []
    const size = f.size + extra.reduce((a, x) => a + x.size, 0)
    const tokens = tokensOf(size)
    out.push({
      id: `ctx:${f.path}`, kind: 'context', agent: f.agent, title: `${f.label}`, detail: extra.length ? `${f.path} + ${extra.length} imported` : f.path,
      tokens, per: 'session', level: level(tokens, 4000, 1500),
      tip: tokens >= 1500 ? 'Loaded in every session. Keep rules short, move rare details into skills' : 'Small, fine',
      action: { act: 'open', path: f.path, label: 'Trim' }
    })
  }
  for (const m of memory.filter(x => x.label === 'MEMORY' && x.size > 6000)) {
    const tokens = tokensOf(Math.min(m.size, 25000))
    out.push({
      id: `mem:${m.path}`, kind: 'memory', agent: 'claude', title: `Memory index · ${m.group}`, detail: m.path,
      tokens, per: 'session', level: level(tokens, 4000, 1500),
      tip: 'Loaded in every session of this project. Merge or remove old entries',
      action: { act: 'openMem', path: m.path, label: 'Trim' }
    })
  }
  return out
}

async function describeDir(dir) {
  const files = await fsp.readdir(dir).catch(() => [])
  let chars = 0
  for (const f of files.filter(x => x.endsWith('.md'))) {
    const meta = frontmatter(await fsp.readFile(path.join(dir, f), 'utf8').catch(() => ''))
    chars += (meta.description || '').length + f.length + 20
  }
  return { count: files.filter(x => x.endsWith('.md')).length, chars }
}

async function extensionFindings(usedTools) {
  const [skills, plugins, mcp] = await Promise.all([listSkills(), listPlugins(), listMcp()])
  const out = []
  const enabled = new Set(plugins.claude.filter(p => p.enabled).map(p => p.id))
  const skillChars = s => (s.description || '').length + s.name.length + 20
  const userSkills = skills.filter(s => s.agent === 'claude' && s.source !== 'plugin')
  const byName = Object.groupBy(userSkills, s => s.name)
  if (userSkills.length) {
    const tokens = tokensOf(userSkills.reduce((a, s) => a + skillChars(s), 0))
    out.push({
      id: 'skills:user', kind: 'skills', agent: 'claude', title: `${userSkills.length} skills`, detail: 'Names and descriptions load every session',
      tokens, per: 'session', level: level(tokens, 3000, 1200),
      tip: tokens >= 1200 ? 'Shorten long descriptions, delete skills you never use' : 'Small, fine'
    })
  }
  const dupes = Object.entries(byName).filter(([, copies]) => copies.length > 1)
  if (dupes.length) {
    const tokens = tokensOf(dupes.reduce((a, [, copies]) => a + copies.slice(1).reduce((x, c) => x + skillChars(c), 0), 0))
    out.push({
      id: 'skills:dupes', kind: 'skill', agent: 'claude', title: `${dupes.length} skills loaded twice`, detail: dupes.map(([n]) => n).join(', '),
      tokens, per: 'session', level: level(tokens, 1500, 500),
      tip: 'Same skill found in more than one folder, keep one copy',
      action: { act: 'page', page: 'skills', label: 'Skills' }
    })
  }
  for (const [name, copies] of Object.entries(byName)) {
    const s = copies[0]
    if ((s.description || '').length <= 600) continue
    out.push({
      id: `skill:${name}`, kind: 'skill', agent: 'claude', title: `Skill ${name}`, detail: `${s.description.length} char description`,
      tokens: tokensOf(skillChars(s)), per: 'session', level: 'mid',
      tip: 'Long description, cut it to one or two lines', action: s.source === 'synced' ? null : { act: 'open', path: s.path, label: 'Edit' }
    })
  }
  for (const p of plugins.claude.filter(x => x.enabled)) {
    const base = expand(p.path || '')
    const [cmds, agents] = p.path ? await Promise.all([describeDir(path.join(base, 'commands')), describeDir(path.join(base, 'agents'))]) : [{ chars: 0 }, { chars: 0 }]
    const sk = skills.filter(s => s.plugin === p.id)
    const chars = sk.reduce((a, s) => a + skillChars(s), 0) + cmds.chars + agents.chars
    const tokens = tokensOf(chars)
    const prefix = `mcp__plugin_${p.name}_`
    const calls = Object.entries(usedTools).filter(([n]) => n.startsWith(prefix)).reduce((a, [, c]) => a + c, 0)
    const parts = [sk.length && `${sk.length} skills`, p.commands && `${p.commands} commands`, p.agents && `${p.agents} agents`, p.mcp && `${p.mcp} MCP`, p.hooks && 'hooks'].filter(Boolean)
    const idle = p.mcp && !calls
    out.push({
      id: `plugin:${p.id}`, kind: 'plugin', agent: 'claude', title: `Plugin ${p.name}`, detail: parts.join(' · ') || 'No parts',
      tokens, per: 'session', level: idle ? 'high' : level(tokens, 2500, 1000), unused: Boolean(idle),
      tip: idle ? 'Its MCP tools were not used in 30 days, disable it' : tokens >= 1000 ? 'Disable it in projects where you do not need it' : 'Small, fine',
      action: { act: 'burnPlugin', id: p.id, label: 'Disable' }
    })
  }
  for (const a of mcp) {
    for (const s of a.servers.filter(x => x.enabled)) {
      const prefix = `mcp__${s.name}__`
      const calls = Object.entries(usedTools).filter(([n]) => n.startsWith(prefix) || n.startsWith(`${s.name}__`) || n.startsWith(`${s.name}.`)).reduce((x, [, c]) => x + c, 0)
      out.push({
        id: `mcp:${a.agent}:${s.name}:${s.project || ''}`, kind: 'mcp', agent: a.agent, title: `MCP ${s.name}`, detail: `${a.name}${s.project ? ` · ${tilde(s.project)}` : ''} · ${calls} calls in 30 days`,
        tokens: null, per: 'session', level: calls ? 'low' : 'high', unused: !calls,
        tip: calls ? 'Used, keep it' : 'Tool definitions load every session but it was never used, disable it',
        action: s.scope === 'user' ? { act: 'burnMcp', agent: a.agent, name: s.name, label: 'Disable' } : null
      })
    }
  }
  return out
}

async function hookFindings() {
  const settings = await readJson('~/.claude/settings.json', {})
  const out = []
  for (const [event, list] of Object.entries(settings.hooks || {})) {
    if (!/UserPromptSubmit|SessionStart|PostToolUse|PreCompact/.test(event)) continue
    const cmds = (list || []).flatMap(h => h.hooks || []).map(h => h.command).filter(Boolean)
    if (!cmds.length) continue
    out.push({
      id: `hook:${event}`, kind: 'hook', agent: 'claude', title: `${event} hook`, detail: cmds.map(c => c.split('/').pop()).join(', ').slice(0, 120),
      tokens: null, per: event === 'SessionStart' ? 'session' : 'turn', level: event === 'UserPromptSubmit' || event === 'PostToolUse' ? 'mid' : 'low',
      tip: 'Whatever it prints is added to context, keep its output short',
      action: { act: 'open', path: '~/.claude/settings.json', label: 'Review' }
    })
  }
  return out
}

function usageStats(list) {
  const since = Date.now() - WINDOW
  const recent = list.filter(s => (s.end || 0) >= since)
  const usedTools = {}
  const toolOut = {}
  const toolCalls = {}
  for (const s of recent) {
    for (const [n, c] of Object.entries(s.toolNames || {})) {
      usedTools[n] = (usedTools[n] || 0) + c
      toolCalls[n] = (toolCalls[n] || 0) + c
    }
    for (const [n, c] of Object.entries(s.toolOut || {})) toolOut[n] = (toolOut[n] || 0) + c
  }
  const main = recent.filter(s => !s.sub && s.baseline)
  const agents = [...new Set(main.map(s => s.agent))]
  const baseline = agents.map(agent => {
    const rows = main.filter(s => s.agent === agent)
    return { agent, median: median(rows.map(s => s.baseline)), sessions: rows.length }
  })
  const tools = Object.entries(toolOut).map(([name, chars]) => ({ name, tokens: tokensOf(chars), calls: toolCalls[name] || 0 }))
    .filter(t => t.tokens > 2000 && t.tokens / Math.max(1, t.calls) >= 150).sort((a, b) => b.tokens - a.tokens).slice(0, 10)
    .map(t => ({ ...t, perCall: Math.round(t.tokens / Math.max(1, t.calls)), tip: toolTip(t.name) }))
  const long = main.filter(s => s.peak >= LONG_CONTEXT)
  return { usedTools, baseline, tools, long: long.length, sessions: main.length, scanned: recent.some(s => s.toolOut) }
}

export async function burn() {
  const stats = usageStats(await summaries())
  const groups = await Promise.all([contextFindings(), extensionFindings(stats.usedTools), hookFindings()])
  const rank = { high: 0, mid: 1, low: 2 }
  const findings = groups.flat().sort((a, b) => rank[a.level] - rank[b.level] || (b.tokens || 0) - (a.tokens || 0))
  const tips = []
  const claude = stats.baseline.find(b => b.agent === 'claude')
  if (claude?.median > 40000) tips.push({ level: 'high', text: `Sessions start at about ${Math.round(claude.median / 1000)}k tokens before your first word. Disable unused MCP servers and plugins` })
  if (stats.long) tips.push({ level: 'mid', text: `${stats.long} sessions went past ${LONG_CONTEXT / 1000}k context. Use /clear between tasks or /compact earlier` })
  return {
    baseline: stats.baseline,
    findings,
    tools: stats.tools,
    tips,
    staticTokens: findings.filter(f => f.per === 'session' && f.tokens && f.level !== 'low').reduce((a, f) => a + f.tokens, 0),
    scanned: stats.scanned
  }
}
