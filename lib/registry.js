import { exists, expand, tilde } from './files.js'

const file = (label, path, kind = 'config') => ({ label, path, kind })

export const AGENTS = [
  {
    id: 'claude',
    name: 'Claude Code',
    color: '#d97757',
    root: '~/.claude',
    files: [
      file('Settings', '~/.claude/settings.json'),
      file('Local settings', '~/.claude/settings.local.json'),
      file('Instructions', '~/.claude/CLAUDE.md', 'context'),
      file('RTK', '~/.claude/RTK.md', 'context'),
      file('Keybindings', '~/.claude/keybindings.json')
    ],
    mcp: { format: 'json', path: '~/.claude.json', key: 'mcpServers' },
    skills: '~/.claude/skills',
    history: 'claude',
    skip: ['projects', 'cache', 'file-history', 'shell-snapshots', 'paste-cache', 'session-env', 'telemetry', 'tmp', 'backups', 'state', 'sessions', 'jobs', 'ide', 'marketplaces', 'store', 'debug', 'todos', 'statsig']
  },
  {
    id: 'codex',
    name: 'Codex',
    color: '#10a37f',
    root: '~/.codex',
    files: [
      file('Config', '~/.codex/config.toml'),
      file('Hooks', '~/.codex/hooks.json'),
      file('Instructions', '~/.codex/AGENTS.md', 'context'),
      file('RTK', '~/.codex/RTK.md', 'context')
    ],
    mcp: { format: 'toml', path: '~/.codex/config.toml', key: 'mcp_servers' },
    skills: '~/.codex/skills',
    history: 'codex',
    skip: ['sessions', 'cache', 'logs', 'tmp', 'shell_snapshots', 'packages', 'ipc', 'rollout-migrations', 'thread-writer-locks']
  },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    color: '#4285f4',
    root: '~/.gemini',
    files: [
      file('Settings', '~/.gemini/settings.json'),
      file('Instructions', '~/.gemini/GEMINI.md', 'context'),
      file('Antigravity MCP', '~/.gemini/config/mcp_config.json')
    ],
    mcp: { format: 'json', path: '~/.gemini/settings.json', key: 'mcpServers' },
    skills: '~/.gemini/skills',
    skip: ['bin', 'logs', 'sandbox', 'tmp', 'antigravity']
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    color: '#a78bfa',
    root: '~/.config/opencode',
    files: [
      file('Config', '~/.config/opencode/opencode.json'),
      file('Instructions', '~/.config/opencode/AGENTS.md', 'context')
    ],
    mcp: { format: 'opencode', path: '~/.config/opencode/opencode.json', key: 'mcp' },
    skills: '~/.config/opencode/skills',
    extensions: '~/.config/opencode/plugins',
    skip: ['node_modules']
  },
  {
    id: 'cursor',
    name: 'Cursor',
    color: '#9ca3af',
    root: '~/.cursor',
    files: [file('MCP', '~/.cursor/mcp.json'), file('Hooks', '~/.cursor/hooks.json')],
    mcp: { format: 'json', path: '~/.cursor/mcp.json', key: 'mcpServers' },
    skills: '~/.cursor/skills',
    skip: ['extensions', 'projects', 'ai-tracking', 'logs']
  },
  {
    id: 'copilot',
    name: 'GitHub Copilot',
    color: '#6e7681',
    root: '~/.copilot',
    files: [
      file('Config', '~/.copilot/config.json'),
      file('MCP', '~/.copilot/mcp-config.json'),
      file('Instructions', '~/.copilot/copilot-instructions.md', 'context'),
      file('Hooks', '~/.copilot/hooks/rtk-rewrite.json')
    ],
    mcp: { format: 'json', path: '~/.copilot/mcp-config.json', key: 'mcpServers' },
    skip: ['logs', 'session-state', 'history-session-state', 'pkg']
  },
  {
    id: 'windsurf',
    name: 'Windsurf',
    color: '#38bdf8',
    root: '~/.codeium/windsurf',
    files: [file('MCP', '~/.codeium/windsurf/mcp_config.json'), file('Rules', '~/.windsurfrules', 'context')],
    mcp: { format: 'json', path: '~/.codeium/windsurf/mcp_config.json', key: 'mcpServers' },
    extraRoots: ['~/.windsurfrules']
  },
  {
    id: 'cline',
    name: 'Cline',
    color: '#f472b6',
    root: '~/.clinerules',
    files: [file('Rules', '~/.clinerules', 'context')]
  },
  {
    id: 'factory',
    name: 'Factory Droid',
    color: '#f59e0b',
    root: '~/.factory',
    files: [
      file('Hooks', '~/.factory/hooks.json'),
      file('MCP', '~/.factory/mcp.json'),
      file('Instructions', '~/.factory/AGENTS.md', 'context')
    ],
    mcp: { format: 'json', path: '~/.factory/mcp.json', key: 'mcpServers' },
    skip: ['logs', 'sessions']
  },
  {
    id: 'trae',
    name: 'Trae',
    color: '#22d3ee',
    root: '~/.trae',
    files: [file('Hooks', '~/.trae/hooks.json')]
  },
  {
    id: 'vibe',
    name: 'Mistral Vibe',
    color: '#fb923c',
    root: '~/.vibe',
    files: [file('Config', '~/.vibe/config.toml'), file('Hooks', '~/.vibe/hooks.toml'), file('RTK prompt', '~/.vibe/prompts/rtk.md', 'context')],
    skip: ['logs']
  },
  {
    id: 'pi',
    name: 'Pi',
    color: '#84cc16',
    root: '~/.pi',
    files: [],
    extensions: '~/.pi/agent/extensions'
  },
  {
    id: 'omp',
    name: 'Oh My Pi',
    color: '#e879f9',
    root: '~/.omp',
    files: [],
    extensions: '~/.omp/agent/extensions'
  },
  {
    id: 'hermes',
    name: 'Hermes',
    color: '#facc15',
    root: '~/.hermes',
    files: [file('Config', '~/.hermes/config.yaml')],
    extensions: '~/.hermes/plugins',
    skip: ['logs', 'sessions']
  }
]

export const SHARED_CONTEXT_ROOTS = ['~/.agents']

export function agent(id) {
  return AGENTS.find(a => a.id === id)
}

export function allowedRoots() {
  return [...AGENTS.flatMap(a => [a.root, ...(a.extraRoots || [])]), ...SHARED_CONTEXT_ROOTS]
}

export function summary() {
  return AGENTS.map(a => ({
    id: a.id,
    name: a.name,
    color: a.color,
    root: a.root,
    installed: exists(a.root) || a.files.some(f => exists(f.path)),
    hasMcp: Boolean(a.mcp),
    hasHistory: Boolean(a.history),
    files: a.files.map(f => ({ ...f, exists: exists(f.path) }))
  }))
}

export { expand, tilde }
