# Tasks

- [x] Server with security checks and static files
- [x] Agent registry (14 agents)
- [x] File read, write, backups, restore
- [x] MCP list, add, remove, copy (JSON, TOML, OpenCode formats)
- [x] Plugins list and toggle
- [x] Skills list, create, copy, delete to trash
- [x] Sessions list and transcript
- [x] Token usage by day, model, project, agent
- [x] Token savers: rtk and caveman
- [x] UI: responsive layout, dark and light theme
- [x] launchd service on port 9999
- [x] End to end check
- [x] Cost per model, day, project, session; editable prices
- [x] Insights: heatmap, streaks, cache hit, tool use and errors, averages, top sessions, month projection
- [x] Budgets (daily, weekly, monthly in USD or tokens) and live session card
- [x] Tracker: projects with TASKS.md progress and branch, follow-ups toggle, conversation logs
- [x] History sort by cost or tokens, usage CSV export
- [x] Agent manage tab: detect installs, install, uninstall, reset config, clear config, leftovers, job log
- [x] Trash with restore and empty
- [x] Browser check of all pages, fake home test of manage actions

## Phase 2: web runs
- [x] WebSocket server and client with reconnect
- [x] Providers and models per agent, keys stored safely
- [x] Run manager: spawn, parse stream, queue, stop, resume, persist, interrupted on restart
- [x] Runs page with live stream, reply, stop, split view
- [x] New run modal with multi agent rows
- [x] Start runs from tasks, follow-ups, projects, sessions
- [x] Live refresh from file watchers
- [x] Browser check with a real cheap run

## Phase 3: Home canvas
- [x] Project detection and commands per type
- [x] Process manager with live logs, stop, input, orphan cleanup
- [x] Project file browser and editor
- [x] System stats for the laptop node
- [x] Canvas engine: pan, zoom, pinch, drag, fit
- [x] Home page nodes, edges, satellites, search
- [x] Project panel: Run, Files, Logs, AI, Tasks
- [x] Browser check and real dev server run

## Phase 4: polish
- [x] Mouse wheel zoom on Home
- [x] Merge MCP and Plugins into Extensions with catalogs and one click install
- [x] Docked side editor with text wrap
- [x] Delete memory with confirmation
- [x] Remove Runs page, runs open in a docked panel
- [x] Rename Tracker to Projects, fix tab icon and label alignment, page title and favicon

## Phase 5: disk and portability
- [x] Find tasks and plan in root, docs/, doc/, .github (TASKS, TODO, checklist, PLAN, ROADMAP, any case)
- [x] Package manager detection: lockfiles up to the repo root, packageManager field, pnpm workspace, deno; Python uv, poetry, pdm, pipenv, pixi, venv; Flutter fvm
- [x] Project size and build cache cleaner (git tracked never removed, ambiguous folders only when git ignored)
- [x] My PC free up space: temp, trash, app caches, npm, pnpm, yarn, bun, pip, uv, poetry, pub, Gradle, Android, Xcode, CocoaPods, Cargo, Go, Homebrew, VS Code, Docker, Agent Hub trash (macOS, Linux, Windows paths)
- [x] Native folder picker for Add project (macOS osascript, Linux zenity or kdialog, Windows FolderBrowserDialog)
- [x] Portable shell, kill tree, open with, disk, memory, battery (lib/platform.js)

## Phase 6: git and live status
- [x] Detect servers started outside Agent Hub (lsof, ss, netstat) and show them on cards
- [x] Status bubbles avoid cards, other bubbles and lines
- [x] Merge Usage into Overview
- [x] Git tab: branch switch (local and remote), new and delete branch, stage, unstage, discard, diff, commit, commit and push, fetch, pull ff only, rebase pull, push with upstream, stash, history, git init, AI commit message

## Phase 7: templates
- [x] New project from template: React (Vite), Next.js, React Native (Expo), Flutter, FastAPI (uv), Python (venv), Swift (Xcode), Android (native Java, Gradle wrapper from Flutter SDK)
- [x] Detect Swift packages, Xcode projects, native Android projects
- [x] Cards never overlap (new projects get the nearest free spot, saved clumps are untangled on load)
- [x] Context only lists files that exist or belong to installed agents

## Ideas
- Linux systemd and Windows service install scripts (service/ is launchd only)
- Port conflict warning before starting a dev server
- Syntax highlighting in the file editor
- Answer permission prompts from the web (claude --permission-prompts host)
- Show Codex worktree path and offer merge or cleanup when a worktree run ends
- Custom provider test button
- Prices for GPT and other non Claude models (set in Usage → Prices)
- Budget alerts as macOS notifications
- Installers for Factory Droid, Trae, Vibe, Oh My Pi, Hermes
- Gemini and OpenCode session history when they write any
- Edit MCP server in place (now remove and add)
- [x] Home canvas folder groups (Flutter, Web, Python) with collapse
- [x] Speed: session scan in worker thread, git status in background (4 at a time), batched token stream, throttled refresh
- [x] Git fetch and pull pick the GitHub account that owns the repo

## Fixes
- [x] Side panel run status updates live on done, failed, stopped
- [x] Left sidebar collapse toggle, saved across reloads
- [x] Project side panel stays open until closed with X
- [x] Background refresh keeps panel scroll and typed text (only header chips update while editing)
- [x] Collapsed sidebar shows run count as a corner badge on the icon
- [x] Run chat: reply box stays typeable while the agent works, only Send is disabled
- [x] Run chat renders markdown in agent replies (public/md.js)
- [x] Finished run and process bubbles clear from the canvas 3s after you open them (read state kept in localStorage)
- [x] Text inputs keep their value across page switch, tab switch and reload (public/drafts.js), cleared after a successful send or save
- [x] File editor and viewer: line numbers, light syntax highlighter with auto detect (public/editor.js), select lines or click line numbers then Ask AI
- [x] Done and failed runs and tasks play a tung sound, show a system notification when the tab is in background, toast when in front (public/notify.js)
- [x] Files tab search bar (fuzzy, skips heavy folders, ⌘P to focus)
- [x] Projects page uses the same project list as Home (/api/projects/known)
- [x] Token burn card on Insights: startup context per agent, context files, skills, duplicate skills, plugins, MCP servers, hooks, heavy tool outputs, with one click disable or open (lib/burn.js)
- [x] Skills list skips hidden folders like .trash
- [x] Toasts bottom center with deeper shadow
- [x] Attach files or images to chat (button, paste, drag and drop) in run reply, project AI tab and New run; Claude gets --add-dir, Codex gets --image (lib/attachments.js, public/attach.js)
- [x] Settings page: sound on or off, volume, test, system popup with permission, notify on done failed stopped, from runs or tasks, toast stack, auto dismiss and delay, max shown (public/prefs.js, public/settingspage.js)
- [x] Toasts stack into a deck, expand on hover, close button, pause dismiss while hovered
- [x] Saved Home layouts: save current by name, apply, overwrite, delete, reset asks first (lib/layouts.js, `~/.agent-hub/layouts.json`)
- [x] Research & Study template: inbox, sources, notes by topic, flashcards, questions, glossary, INDEX.md, AGENTS.md rules for agents, study.json marker
- [x] Study tab for research projects: progress ring, counts, one click AI actions (organize, find sources, summarize, flashcards, gaps, quiz), map, notes by topic, reader (lib/study.js)
- [x] Fill screen button for the file editor drawer, Files tab editor and Study reader, Esc to exit
- [x] Disk tab danger zone: delete project folder with typed name, trash by default or forever, refuses home level, Agent Hub data, running commands or runs

## Phase 7: diff viewer and merge resolver
- [x] Full screen diff viewer with split and unified modes
- [x] Commit compare with base and target pickers
- [x] Merge a branch with preview, abort, continue
- [x] Visual conflict resolver with save and stage
- [x] Browser check on a demo repo with real conflicts
- [x] Follow-ups from project docs: open items in plan files, FOLLOWUPS.md or NEXT.md, and Follow-ups or Next steps sections in root, docs/ and doc/ markdown, shown in Tasks tab and project page with a file chip, tick writes back
- [x] Prompt cache indicator in run chat: warm countdown chip, expired chip with restore token burn and cost, warning above reply, resume warning in New run (lib/promptcache.js), cache minutes in Settings
- [x] Add project dialog opens instantly, tool lookup in one shell with background refresh and startup warmup

## Phase 8: editor and cache engine
- [x] Full screen editor: left file tree, actions in header, no Back
- [x] Local cache engine with settings card and live cost table
- [ ] Browser check of full screen editor and settings card
- [ ] Confirm a real ping reports a cache hit (read > write) on a warm chat
- [x] Canvas keeps its place when leaving home with the side dock open
- [x] Chat panel opens when an AI chat starts from the project panel
- [x] Think level picker for Claude and Codex runs
- [x] Appearance settings: Dark, Light and JARVIS themes, JARVIS HUD color swatches plus custom, default cyan, top bar button cycles themes (public/appearance.js)
- [x] Token burn fixes: run cost uses the change in Claude's running total (logs as fallback), old run costs repaired from session logs, cache engine prices pings from usage and follows each chat's real cache TTL (1h), Compact button for chats over 200K, compact shown in chat
- [x] Overview and Insights price 1 hour cache writes at 2x input (cacheWrite1h token field, sessions cache v6)
- [x] AI options remembered per project: agent, provider, model, permission and think level, saved on change in the project AI tab and on Start in New run, used by study actions too (public/aiprefs.js, localStorage `hub.aiprefs`)

## Phase 9: desktop apps
- [x] Desktop apps with the same interface, web version unchanged: native lightweight macOS app (about 2 MB), Electron for Windows and Linux
- [x] Home canvas no longer fails on a fresh profile when nested projects are listed before their parent
- [ ] Test the Windows and Linux builds on real machines
