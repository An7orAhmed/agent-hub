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
| `lib/layouts.js` | Named Home canvas layouts in `~/.agent-hub/layouts.json` |
| `lib/study.js` | Study overview for research projects (marker `study.json`) |
| `public/shared.js` | Shared UI state, helpers, page registry |
| `public/insights.js` `tracker.js` `manage.js` | Insights page, Tracker page, agent Manage tab |
| `service/` | launchd install and uninstall scripts |
| `desktop/mac/` | Native macOS app (Swift, WKWebView, about 2 MB): runs `server.js` with the installed Node (or reuses a running hub). `build.sh` makes the .app, .zip and .dmg |
| `desktop/main.js` | Electron shell for Windows and Linux: starts `server.js` with Electron's Node (or reuses a running hub) |
| `build/icon.png` | Desktop app icon |

## Pages
Home (canvas), Overview (with usage, token savers, agents), Agents (Manage tab), Extensions (MCP servers, Plugins, Browse MCP, Browse plugins), Skills, Context, History, Projects, Insights, Backups (with Trash). Runs open in a docked side panel, no Runs page

## Rules
- Binds to 127.0.0.1 only, checks Host and Origin headers
- Never serves auth or token files
- Every write makes a backup first
- Removals go to the restorable trash, never straight to delete
- Never touch `~/.agents`, `~/.agent-hub` or other shared roots from the manager

## Phase 2: run agents from the web
Start, watch and continue Claude Code and Codex runs from the browser, several at once.

- `lib/ws.js`: small WebSocket server (no packages), Host and Origin checked, heartbeat
- `lib/runs.js`: run queue with max parallel, spawns `claude -p --output-format stream-json` or `codex exec --json`, normalizes events, resumes by session id for replies, stop kills the process group. Runs saved in `~/.agent-hub/runs/<id>.json` plus `<id>.jsonl` events
- `lib/providers.js`: providers per agent (Anthropic login, OpenAI login, Ollama, LM Studio, custom base URL). Keys in `~/.agent-hub/credentials.json` (600, never sent to the UI)
- `lib/watch.js`: fs.watch on session and log folders, pushes `changed` events so pages refresh live
- `public/live.js`: WebSocket client with reconnect and topic subscribe
- `public/runs.js`: Runs page (list, live stream, reply, stop, split view), New run modal (project, agents rows with provider, model, permission, worktree, resume)
- Entry points: Tracker task and follow-up play buttons, project drawer, History session Continue
- Permission modes: Claude auto, acceptEdits, plan, bypassPermissions. Codex auto review, read-only, workspace-write, full access
- Worktree option uses each CLI's own `--worktree` so parallel runs on one repo stay apart

## Phase 3: Home canvas
Home is a pan and zoom mindmap: the laptop in the center, projects around it, running servers and agent runs as small satellites.

- `lib/workspace.js`: project list (tracker projects plus pinned, minus hidden), type detection (Next, React, Vite, Expo, Flutter, Python, Django, FastAPI, Streamlit, Flask, Go, Rust, Docker Compose, Make, Node), commands per type, custom commands, git status, system stats, open in Finder, VS Code, Terminal
- `lib/procs.js`: dev process manager. Runs commands in a login shell, own process group, live log over WebSocket, URL detection, stdin input (Flutter hot reload), stop escalation, orphan cleanup on restart, kill all on service stop
- `lib/fsbrowse.js`: browse, read, edit, raw image files inside known projects only, secret files blocked, realpath checked
- `public/canvas.js`: pan, zoom, pinch, node drag, fit
- `public/home.js`: nodes, edges, satellites, search, layout saved per browser
- `public/projectpanel.js`: side panel tabs: Run, Files, Logs, AI, Tasks

## Phase 4: polish
- `lib/catalog.js`: popular MCP servers, live MCP Registry search (registry.modelcontextprotocol.io), plugin marketplaces with install and uninstall through `claude plugin`
- `public/extensions.js`: merged Extensions page with tabs, catalog install modal with env and header fields
- Docked side editor with wrap toggle (prose wraps by default), memory delete to trash plus MEMORY.md line removal
- Wheel zooms the Home canvas, page titles per page, favicon

## Phase 5: disk and portability
- `lib/platform.js`: shell per OS, kill process tree, open with app, sizes (du or walk), statfs disk, folder picker
- `lib/projclean.js`: per project caches (Node, Next, Vite, Python, Flutter, iOS, Android, Rust, .NET), git safety checks
- `lib/cleaner.js`: machine wide cleanup targets per OS, official clean commands when installed, otherwise delete contents inside home or temp only

## Phase 6: git and live status
- `lib/git.js`: non interactive git (GIT_TERMINAL_PROMPT=0), one queue per repo, porcelain v2 status, branches, log, stash, actions, AI commit message via claude -p haiku
- `lib/ports.js`: listening processes mapped to projects by working folder

## Phase 7: diff viewer and merge resolver
- `public/diffview.js`: full screen diff viewer. Commit list, file list, split or unified diff with syntax and inline change marks, wrap, lazy file render, j/k between files
- Compare any two points: base (parent, branch, tag, any commit) and target (uncommitted, branch, any commit). Shift click or the target button on a commit sets the base
- Merge from the Git tab with a Preview (diff from merge base), conflict banner with Abort and Continue
- Visual resolver: ours and theirs side by side per conflict, pick ours, theirs, both, base, or edit the result, then save and stage
- `lib/git.js`: `history`, `compare`, `compareFile`, `mergeBase`, `opState`, `conflict`, `resolveFile`, `mergeAction`

## Phase 8: full screen editor and local cache engine
- Full screen file editor: project file tree on the left, Wrap, Ask AI, Save and Minimize sit in the panel header before Close, no Back button (crumbs navigate)
- `lib/cacheengine.js`: local cache engine. Keeps idle Claude chats warm past the API's 1h TTL limit by sending a forked, non persisted `claude -p --resume` ping just before the cache expires (every 4 min on 5 min TTL, 55 min on 1h TTL). Settings: on/off, TTL, keep warm 1/4/12/24h, daily cap, stop at break even. Stats in `~/.agent-hub/cache-engine.json`
- `GET /api/cache-engine`: config, today's spend, per chat cost per ping, per hour, rest of window, break even hours, cold restore cost

## Phase 9: desktop apps
- `desktop/mac/main.swift`: native macOS window (system WebKit) over the same server and UI. Finds node through the login shell, stops the server with SIGTERM on quit. Bridges what WKWebView lacks: file picker, confirm, downloads to ~/Downloads, Notification API to macOS notifications
- `desktop/main.js`: Electron window for Windows and Linux over the same server and UI, the web version is unchanged. Reuses a hub already on the port, otherwise spawns `server.js` with `ELECTRON_RUN_AS_NODE` and the login shell PATH, stops it over IPC on quit
- `npm run dist:mac` (swiftc, no npm) and `dist:win|linux` with electron-builder (nsis, AppImage/deb), `.github/workflows/desktop.yml` builds all three
