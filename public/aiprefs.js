import { shortPath } from './core.js'

const KEY = 'hub.aiprefs'
const FIELDS = ['providerId', 'model', 'permission', 'effort']

const load = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}')
  } catch {
    return {}
  }
}
const prefs = load()
const keyOf = project => shortPath(String(project || '').trim().replace(/\/+$/, ''))

export const projectAgent = (project, fallback = 'claude') => prefs[keyOf(project)]?.agent || fallback

export const agentPrefs = (project, agent) => ({ agent, ...prefs[keyOf(project)]?.[agent] })

export const projectPrefs = project => agentPrefs(project, projectAgent(project))

export function saveAiPrefs(project, rows) {
  const key = keyOf(project)
  if (!key || !rows.length) return
  const next = { ...prefs[key], agent: rows[0].agent }
  rows.forEach(row => {
    next[row.agent] = Object.fromEntries(FIELDS.map(f => [f, String(row[f] ?? '').trim()]))
  })
  prefs[key] = next
  localStorage.setItem(KEY, JSON.stringify(prefs))
}
