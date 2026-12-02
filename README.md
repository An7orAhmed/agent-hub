# Agent Hub

Local control panel for all AI coding agents. `http://localhost:9999`

## Service
```sh
./service/install.sh     # install and start, runs at login
./service/uninstall.sh   # remove
launchctl kickstart -k gui/$(id -u)/local.agent-hub   # restart after code changes
```

Logs: `~/.agent-hub/logs` · Backups: `~/.agent-hub/backups`

See `PLAN.md` and `TASKS.md`.
