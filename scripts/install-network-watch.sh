#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
label=local.crosslink.network-watch
domain="gui/$(id -u)"
plist="$HOME/Library/LaunchAgents/$label.plist"
mkdir -p "$HOME/Library/LaunchAgents"
tmp=$(mktemp)
trap 'rm "$tmp"' EXIT
plutil -create xml1 "$tmp"
plutil -insert Label -string "$label" "$tmp"
plutil -insert ProgramArguments -array "$tmp"
if command -v node >/dev/null; then
  # Keep the same macOS application identity as the installed Node relay.
  plutil -insert ProgramArguments.0 -string "$(command -v node)" "$tmp"
  plutil -insert ProgramArguments.1 -string "-e" "$tmp"
  plutil -insert ProgramArguments.2 -string 'require("node:child_process").execFileSync("/bin/bash",[process.argv[1]],{stdio:"ignore"})' "$tmp"
  plutil -insert ProgramArguments.3 -string "$PWD/scripts/refresh-network.sh" "$tmp"
else
  plutil -insert ProgramArguments.0 -string /bin/bash "$tmp"
  plutil -insert ProgramArguments.1 -string "$PWD/scripts/refresh-network.sh" "$tmp"
fi
mkdir -p .local/network-requests
plutil -insert ThrottleInterval -integer 2 "$tmp"
plutil -insert WatchPaths -array "$tmp"
plutil -insert WatchPaths.0 -string "$PWD/.local/network-requests" "$tmp"
if cmp -s "$tmp" "$plist" && launchctl print "$domain/$label" >/dev/null 2>&1; then exit 0; fi
if launchctl print "$domain/$label" >/dev/null 2>&1; then launchctl bootout "$domain/$label"; fi
cp "$tmp" "$plist"
launchctl bootstrap "$domain" "$plist"
