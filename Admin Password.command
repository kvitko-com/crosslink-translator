#!/bin/bash
set +x
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin:$PATH"
echo 'Set or reset the Crosslink Translator Admin password. This signs out all staff.'
echo 'Use 15 to 128 characters. Nothing will appear as you type.'
IFS= read -r -s -p 'New password: ' first
echo
IFS= read -r -s -p 'Confirm password: ' second
echo
if [[ "$first" != "$second" ]]; then echo 'Passwords did not match.'; exit 1; fi
printf '%s' "$first" | docker compose -f compose.yaml exec -T api node apps/api/reset.mjs
unset first second
echo
open http://localhost:3000/admin/
