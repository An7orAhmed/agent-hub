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
| `lib/savers.js` | rtk and caveman status |
| `lib/pricing.js` | Model prices ($/1M tokens), user overrides in `~/.agent-hub/prices.json` |
| `lib/insights.js` | Cost, streaks, heatmap, tools, budgets, live sessions |
| `lib/tracker.js` | Projects (TASKS.md, branch), conversation logs and follow-ups from `~/.agents/conversations` |
| `lib/manager.js` | Detect installs, install, uninstall, reset or clear config, leftovers, job runner |
| `lib/trash.js` | Restorable trash in `~/.agent-hub/trash` with a manifest per entry |
| `lib/settings.js` | Budgets and live window in `~/.agent-hub/settings.json` |
| `public/shared.js` | Shared UI state, helpers, page registry |
| `public/insights.js` `tracker.js` `manage.js` | Insights page, Tracker page, agent Manage tab |
| `service/` | launchd install and uninstall scripts |

## Pages
Overview, Agents (with Manage tab), MCP, Plugins, Skills, Context, History, Tracker, Usage, Insights, Backups (with Trash)

## Rules
- Binds to 127.0.0.1 only, checks Host and Origin headers
- Never serves auth or token files
- Every write makes a backup first
- Removals go to the restorable trash, never straight to delete
- Never touch `~/.agents`, `~/.agent-hub` or other shared roots from the manager
