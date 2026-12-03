# Agent Hub

One local control panel for every AI coding agent on your Mac. It runs at `http://localhost:9999`.

![Home canvas with the AI side panel](docs/home.png)

## What it does

- **Home canvas**: your laptop in the middle, projects around it. Pan, zoom, drag cards, and save named layouts.
- **Project panel**: run dev commands, browse and edit files, Git, logs, AI runs, tasks and disk cleanup.
- **AI runs**: start Claude Code or Codex in any project, many at once. Reply, stop, attach files and images.
- **Templates**: React, Next.js, Expo, Flutter, FastAPI, Python, Swift, Android, and Research & Study.
- **Research & Study**: inbox, sources, notes by topic, flashcards, glossary. One click AI actions keep it organized.
- **Agents and extensions**: install or remove agents, MCP servers, plugins and skills across tools.
- **Insights**: cost, tokens, streaks, budgets and a token burn check.
- **Safe by default**: binds to `127.0.0.1` only, backs up every write, sends removals to a restorable trash.

## Requirements

- macOS (Linux and Windows partly supported)
- Node 26 or newer, no npm packages needed
- Any of Claude Code, Codex, Gemini CLI and others you want to manage

## Run

```sh
node server.js
```

Then open `http://localhost:9999`.

## Run as a service

```sh
./service/install.sh     # install and start, runs at login
./service/uninstall.sh   # remove
launchctl kickstart -k gui/$(id -u)/local.agent-hub   # restart after code changes
```

Data lives in `~/.agent-hub`: logs, backups, trash, layouts and settings.

## Project docs

See `PLAN.md` for the architecture and `TASKS.md` for progress.
