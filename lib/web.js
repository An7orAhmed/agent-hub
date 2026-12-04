import os from 'node:os'
import { httpError } from './files.js'

const LOCAL = '127.0.0.1'
const ANY = '0.0.0.0'
const NO_WEB_TYPES = new Set(['expo', 'react-native', 'electron'])
const CHAINED = /&&|\|\||;|\bconcurrently\b|\brun-p\b|\bnpm-run-all\b|\bturbo\b|\bnx\b|\blerna\b|--parallel|--filter|\bpnpm\s+(-r|--recursive)\b/

const portHost = (port, host) => `--port ${port} --host ${host}`

const FLAGS = {
  vite: portHost,
  astro: portHost,
  nuxt: portHost,
  ng: portHost,
  uvicorn: portHost,
  flask: portHost,
  next: (port, host) => `-p ${port} -H ${host}`,
  streamlit: (port, host) => `--server.port ${port} --server.address ${host}`,
  django: (port, host) => `${host}:${port}`
}

const NODE_RULES = [
  [/\bnext\s+(dev|start)\b/, 'next', 3000],
  [/\bvite\s+preview\b/, 'vite', 4173],
  [/\bvite\b/, 'vite', 5173],
  [/\bastro\s+(dev|preview)\b/, 'astro', 4321],
  [/\b(nuxt|nuxi)\s+(dev|preview|start)\b/, 'nuxt', 3000],
  [/\bng\s+serve\b/, 'ng', 4200]
]

export function nodeWeb(type, name, body = '', pm) {
  if (NO_WEB_TYPES.has(type)) return null
  if (CHAINED.test(body)) return null
  const rule = NODE_RULES.find(([re]) => re.test(body))
  if (rule) return { style: rule[1], port: rule[2], sep: pm === 'npm' ? '-- ' : '' }
  if (!['dev', 'start', 'serve', 'preview'].includes(name)) return null
  return { style: 'env', port: 3000 }
}

export const PY_WEB = {
  'py:django': { style: 'django', port: 8000 },
  'py:uvicorn': { style: 'uvicorn', port: 8000 },
  'py:streamlit': { style: 'streamlit', port: 8501 },
  'py:flask': { style: 'flask', port: 5000 }
}

export function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    const hit = list?.find(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))
    if (hit) return hit.address
  }
  return null
}

export function webCommand(command, rawPort, lan) {
  if (!command.web || rawPort == null) return { cmd: command.cmd, env: {}, lanUrl: null }
  const port = Number(rawPort)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw httpError(400, 'Port must be 1 to 65535')
  const host = lan ? ANY : LOCAL
  const { style, sep = '' } = command.web
  const env = { PORT: String(port), HOST: host }
  const cmd = FLAGS[style] ? `${command.cmd} ${sep}${FLAGS[style](port, host)}` : command.cmd
  const ip = lan && lanAddress()
  return { cmd, env, lanUrl: ip ? `http://${ip}:${port}` : null }
}
