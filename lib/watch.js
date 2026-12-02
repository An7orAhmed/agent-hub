import fs from 'node:fs'
import { expand } from './files.js'
import { markStale } from './sessions.js'
import { broadcast } from './ws.js'

const TOPICS = {
  sessions: ['~/.claude/projects', '~/.codex/sessions'],
  tracker: ['~/.agents/conversations']
}

export function startWatchers() {
  const timers = {}
  const fire = topic => {
    if (timers[topic]) return
    timers[topic] = setTimeout(() => {
      timers[topic] = null
      if (topic === 'sessions') markStale()
      broadcast({ type: 'changed', topic, at: Date.now() })
    }, 5000)
  }
  for (const [topic, dirs] of Object.entries(TOPICS)) {
    for (const dir of dirs) {
      const full = expand(dir)
      if (!fs.existsSync(full)) continue
      try {
        fs.watch(full, { recursive: true }, () => fire(topic)).on('error', () => {})
      } catch {}
    }
  }
}
