#!/bin/bash
set +x
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin:$PATH"
unset OPENAI_API_KEY
if ! docker compose exec -T api node scripts/smoke.mjs >/dev/null 2>&1; then
 echo 'Start Crosslink Translator first, wait for the studio, then reopen this launcher.'
 exit 1
fi
if [ ! -t 0 ]; then echo "Open this launcher in Terminal."; exit 1; fi
echo "Crosslink Translator • One-time API key"
echo 'One broadcast. Review the time limit in Admin. OpenAI charges apply during translation.'
echo 'Paste your API key below and press Return. Nothing will be displayed as you type.'
echo 'To remove an unused key instead, type CLEAR and press Return.'
trap 'unset token' EXIT
IFS= read -r -s -p "API key (hidden)  " token
echo
case "$token" in
  "") echo 'Cancelled.'; exit 0 ;;
  CLEAR) docker compose exec -T worker node scripts/arm.mjs --clear </dev/null; exit 0 ;;
  *) printf '%s' "$token" | docker compose exec -T worker node scripts/arm.mjs ;;
esac
unset token
echo 'Return to the studio at http://localhost:3000/ and select your recording.'
echo 'You can close this window.'
