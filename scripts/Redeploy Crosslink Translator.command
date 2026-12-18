#!/bin/bash
set -euo pipefail
export PATH="/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin:$PATH"
source_folder=$(cd "$(dirname "$0")" && pwd)
if [[ $# -ne 1 || ! -f "$1" ]]; then
  echo 'Usage: Redeploy Crosslink Translator.command /path/to/Crosslink-Translator-Mac-Apple-Silicon-VERSION.zip'
  echo 'Drop the new versioned ZIP onto this command file in Finder, or pass its path.'
  exit 2
fi
archive=$(cd "$(dirname "$1")" && pwd)/$(basename "$1")
[[ "$(uname -m)" == arm64 ]] || { echo 'This package requires an Apple Silicon Mac.'; exit 2; }
command -v docker >/dev/null && docker info >/dev/null || { echo 'Start Docker Desktop first.'; exit 2; }
active="${CROSSLINK_INSTALL_DIR:-$HOME/Applications/Crosslink Translator}"
[[ "$active/" == "$HOME/"* ]] || { echo "Install under your home directory so Docker Desktop can mount .local files."; exit 2; }
[[ -d "$active" && -f "$active/compose.yaml" ]] || { echo "Install folder not found: $active"; echo 'Set CROSSLINK_INSTALL_DIR to the existing installation folder.'; exit 2; }
if [[ -d "$source_folder/Crosslink Translator" ]]; then source_folder="$source_folder/Crosslink Translator"; fi
cd "$active"
source "$active/scripts/launch-network.sh"
if docker compose ps --status running --services | grep -qx api; then
  state=$(docker compose exec -T api node -e 'fetch("http://127.0.0.1:3000/api/v1/public/active").then(r=>r.json()).then(v=>process.stdout.write(v.state))')
  [[ "$state" == idle || "$state" == ended ]] || { echo "Broadcast is $state. Stop it in the studio, then retry."; exit 2; }
fi
stage=$(mktemp -d "${TMPDIR:-/tmp}/crosslink-update.XXXXXX")
trap 'rm -rf "$stage"' EXIT
unzip -q "$archive" -d "$stage"
newdir="$stage/Crosslink Translator"
[[ -n "$newdir" && -f "$newdir/SHA256SUMS" ]] || { echo 'Unrecognized package or missing checksums.'; exit 2; }
(cd "$newdir" && shasum -a 256 -c SHA256SUMS)
newtag=$(sed -n 's/^[[:space:]]*image: crosslink-local\/app:\([^[:space:]]*\).*/\1/p' "$newdir/compose.yaml" | head -1)
[[ -n "$newtag" ]] || { echo 'Could not read release image tag.'; exit 2; }
release="crosslink-local/app:$newtag"
docker image load --input "$newdir/images.tar"
docker image inspect "$release" >/dev/null || { echo 'Release image is missing after load.'; exit 2; }
backup="${active}.backup.$(date +%Y%m%d-%H%M%S)"
mkdir -p "$(dirname "$active")"
cp -a "$active" "$backup"
# Stop services without deleting named volumes, preserving the installation-local .local folder.
docker compose down
rsync -a --delete --exclude='.local/' "$newdir/" "$active/"
# Start the installed release using its preserved church-local data and network certificate.
cd "$active"
source scripts/launch-network.sh
shasum -a 256 -c SHA256SUMS
docker compose up -d --no-build --pull never --wait
docker compose exec -T api node scripts/smoke.mjs
printf '\nUpdated to %s. Previous app folder saved at %s\n' "$newtag" "$backup"
open http://localhost:3000/admin/
