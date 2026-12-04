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
- Node 26 or newer, no npm packages needed (the Windows and Linux apps bundle their own Node)
- Any of Claude Code, Codex, Gemini CLI and others you want to manage

## Run

```sh
node server.js
```

Then open `http://localhost:9999`.

## Desktop app (macOS, Windows, Linux)

The same interface in its own window. The app runs the same `server.js`, so the browser at `http://localhost:9999` keeps working while it is open. If Agent Hub is already running (for example as the service below), the app uses that server instead of starting a second one. Quitting the app stops the server it started, with its AI runs and dev servers.

**macOS** is a small native app (about 2 MB) that uses the system WebKit and the Node you already have installed (24 or newer). It needs only the Xcode command line tools to build, no npm install:

```sh
npm run dist:mac     # dist/Agent Hub.app, plus a .zip and .dmg (Apple Silicon and Intel, macOS 13+)
```

**Windows and Linux** use Electron, which bundles its own Node (installers are about 120 MB):

```sh
npm install          # once
npm run app          # run from source
npm run dist:win     # dist/*.exe installer (x64 and arm64)
npm run dist:linux   # dist/*.AppImage and *.deb (x64 and arm64)
```

Build each platform on its own OS for reliable results. `.github/workflows/desktop.yml` does this on GitHub: run it by hand, or push a `v*` tag to attach the installers to a release.

The builds are not code signed. On macOS, right click the app and choose Open the first time. On Windows, choose More info, then Run anyway. The server log is at `~/.agent-hub/logs/app.log`.

## Run as a service

```sh
./service/install.sh     # install and start, runs at login
./service/uninstall.sh   # remove
launchctl kickstart -k gui/$(id -u)/local.agent-hub   # restart after code changes
```

Data lives in `~/.agent-hub`: logs, backups, trash, layouts and settings.

## Project docs

See `PLAN.md` for the architecture and `TASKS.md` for progress.
