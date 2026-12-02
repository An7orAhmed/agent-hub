#!/bin/zsh
LABEL="local.agent-hub"
launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
echo "Agent Hub service removed"
