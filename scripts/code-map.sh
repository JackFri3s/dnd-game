#!/bin/bash
# Makes or refreshes the code map (graphify-out/), so finding a function doesn't take reading whole files.
#   scripts/code-map.sh            make it, or bring it up to date
#   scripts/code-map.sh --install  install the tool first when it isn't there
# Code only: no AI service, nothing leaves this computer. A hook in .claude/settings.json runs it too.
set -u
cd "$(dirname "$0")/.." || exit 0
export PATH="$HOME/.local/bin:$PATH"
if ! command -v graphify >/dev/null; then
  if [ "${1:-}" = --install ] && command -v uv >/dev/null; then uv tool install --quiet graphifyy==0.9.139 || exit 0
  else echo "No code map: run scripts/code-map.sh --install (needs uv)."; exit 0; fi
fi
mkdir -p graphify-out
# (one at a time; whoever comes second waits, so its changes are in the map too)
exec 9> graphify-out/.lock
if command -v flock >/dev/null; then flock -w 60 9 || exit 0; fi
if graphify update . > graphify-out/last-run.log 2>&1; then echo "Code map up to date."; else echo "The code map failed: see graphify-out/last-run.log"; fi
exit 0
