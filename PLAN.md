# Agent Hub plan

One local control panel for every AI coding agent on this Mac.
Runs at `http://localhost:9999` as a launchd user service.

## Stack
- Node 26, no npm packages
- Vanilla JS single page app in `public/`
- Data lives in `~/.agent-hub` (cache, backups, logs)

## Layout
| Path | Role |
|---|---|
| `server.js` | HTTP server, routing, security checks |
| `lib/registry.js` | Every agent: config files, context files, MCP location, skill dirs |
| `lib/files.js` | Safe read, atomic write, backups, secret file blocklist |
| `lib/toml.js` | Small TOML reader for Codex MCP |
| `lib/mcp.js` | List, add, remove, copy MCP servers across agents |
| `lib/skills.js` | Find, create, copy skills |
| `lib/plugins.js` | Claude plugins and marketplaces, other agents' extensions |
| `lib/sessions.js` | Claude and Codex history, transcripts, token usage with cache |
| `lib/rtk.js` | rtk savings |
| `service/` | launchd install and uninstall scripts |

## Pages
Overview, Agents, MCP, Plugins, Skills, Context, Sessions, Usage, Backups

## Rules
- Binds to 127.0.0.1 only, checks Host and Origin headers
- Never serves auth or token files
- Every write makes a backup first
