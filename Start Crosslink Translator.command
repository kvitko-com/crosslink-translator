#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin:$PATH"
if ! command -v docker >/dev/null; then
  echo 'Install Docker Desktop first, start it, then reopen this launcher.'
  exit 1
fi
if ! docker info >/dev/null 2>&1; then
  echo 'Waiting for Docker Desktop…'
  open -g -a Docker
  for i in {1..60}; do
    if docker info >/dev/null 2>&1; then break; fi
    sleep 2
  done
fi
source scripts/launch-network.sh
if crosslink_stack_running; then
  if docker compose exec -T api node scripts/smoke.mjs >/dev/null 2>&1; then
    open http://localhost:3000/
    exit 0
  fi
  echo 'An existing Crosslink Translator stack is running. Check docker compose ps before restarting it.'
  exit 1
fi
echo 'Preparing Crosslink Translator. The first build may take a few minutes.'
docker compose up --build --wait
docker compose exec -T api node scripts/smoke.mjs
echo 'Crosslink Translator is running at http://localhost:3000/'
open http://localhost:3000/
