#!/bin/bash
# A user LaunchAgent, separate from the public relay. Never start a stopped stack.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="/opt/homebrew/bin:/usr/local/bin:/Applications/Docker.app/Contents/Resources/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export COMPOSE_FILE=compose.yaml
info=.local/listener-info
# Only a fresh, validated Admin request can trigger discovery or a restart.
shopt -s nullglob
request=""
for file in .local/network-requests/*; do
  [[ -f "$file" && ! -L "$file" ]] || continue
  name=${file##*/}
  [[ "$name" =~ ^([0-9]{13})_([a-f0-9-]{36})_(auto|en[0-9]{1,3})$ ]] || continue
  timestamp=${BASH_REMATCH[1]}
  id=${BASH_REMATCH[2]}
  device=${BASH_REMATCH[3]}
  unlink "$file" || continue
  age=$(( $(date +%s) - timestamp / 1000 ))
  (( age >= -5 && age <= 30 )) || continue
  request=$id
  choice=$device
done
[[ -n "$request" ]] || exit 0
container=$(docker compose ps --status running -q api)
[[ -n "$container" ]] || exit 0
[[ $(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' "$container") == "$PWD" ]] || exit 0
idle() {
  curl -fsS --max-time 3 http://localhost:3000/api/v1/public/active | plutil -extract state raw - | grep -Eq '^(idle|ended)$'
}
idle || exit 0
preferred=$choice
if [[ "$choice" != auto ]]; then
  ipconfig getifaddr "$choice" >/dev/null || exit 1
fi
printf '%s\n' "$choice" > "$info/interface"
primary=$(bash scripts/lan.sh --detect || true)
current=$(docker exec "$container" printenv CROSSLINK_LAN || true)
updated=0
report() {
  code=000
  if [[ -n "$primary" && "$primary" == "$current" ]]; then
    ip=${primary%/*}
    if [[ -s ".local/phones-$ip/root.cer" ]]; then
      openssl x509 -inform DER -in ".local/phones-$ip/root.cer" -out "$info/listener.pem"
      code=$(curl --noproxy '*' -s --max-time 3 --cacert "$info/listener.pem" -o /dev/null -w '%{http_code}' "https://$ip:8443/listen/" || true)
    fi
  fi
  {
    echo "$(date +%s) $preferred ${primary:-none} $code $request $updated"
    for device in $(ifconfig -l); do
      [[ "$device" =~ ^en[0-9]{1,3}$ ]] || continue
      address=$(ipconfig getifaddr "$device" 2>/dev/null || true)
      if [[ "$address" =~ ^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.) ]]; then echo "$device $address"; fi
    done
  } > "$info/addresses.tmp"
  mv "$info/addresses.tmp" "$info/addresses"
}
if [[ -z "$primary" || "$current" == "$primary" ]]; then
  report
  exit 0
fi
# Only the requested update may recreate the API. Recheck standby first.
sleep 1
[[ "$(bash scripts/lan.sh --detect)" == "$primary" ]] || exit 0
idle || exit 0
bash scripts/lan.sh >/dev/null
idle || exit 0
[[ "$(docker compose ps --status running -q api)" == "$container" ]] || exit 0
# Reuse the installed image. Never build, pull, or switch provider here.
[[ "$(docker inspect -f '{{.Image}}' "$container")" == "$(docker image inspect "$(docker inspect -f '{{.Config.Image}}' "$container")" -f '{{.Id}}')" ]] || exit 0
COMPOSE_FILE=compose.yaml:.local/phones.yaml docker compose up -d --no-deps --no-build --pull never --wait api
current=$primary
updated=1
report
