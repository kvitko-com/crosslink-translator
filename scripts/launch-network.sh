#!/bin/bash
# Sourced by both Mac launchers after Docker Desktop is ready.
export COMPOSE_FILE=compose.yaml
# Only the DNS name crosses into the API. Never mount the Tailscale socket or state.
mkdir -p .local/listener-info .local/network-requests
ts_bin=$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)
ts_name=""
if [[ -x "$ts_bin" ]]; then
  if [[ $(uname -s) == Darwin ]]; then
    ts_name=$("$ts_bin" status --json 2>/dev/null | plutil -extract Self.DNSName raw - 2>/dev/null) || ts_name=""
  elif command -v node >/dev/null; then
    ts_name=$("$ts_bin" status --json 2>/dev/null | node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(0)).Self.DNSName)' 2>/dev/null) || ts_name=""
  fi
fi
printf '%s\n' "${ts_name%.}" > .local/listener-info/tailscale-host
if [[ $(uname -s) == Darwin ]]; then
  bash scripts/install-network-watch.sh || echo 'Manual address check unavailable. Reopen Start Crosslink Translator after a network change.'
fi
lan_id=""
if lan_host=$(bash scripts/lan.sh); then
  export COMPOSE_FILE=compose.yaml:.local/phones.yaml
  lan_id=$(awk -F'"' '/CROSSLINK_NETWORK_ID:/ {print $2}' .local/phones.yaml)
else
  echo 'No private network is ready. Starting with access on this computer only.'
fi

crosslink_stack_running() {
  if ! docker compose ps --status running --services | grep -qx api; then
    return 1
  fi
  local running_id
  running_id=$(docker compose exec -T api node -p 'process.env.CROSSLINK_NETWORK_ID || ""' 2>/dev/null) || return 0
  if [[ "$running_id" == "$lan_id" ]]; then
    return 0
  fi
  # Only apply a changed IP, netmask or certificate between services.
  if docker compose exec -T api node -e '
    fetch("http://127.0.0.1:3000/api/v1/public/active")
      .then(r=>r.json()).then(d=>{if(!["idle","ended"].includes(d.state))process.exit(1)})
      .catch(()=>process.exit(1))'; then
    echo 'Refreshing the local listener address.'
    return 1
  fi
  echo 'Keeping the current service running. Reopen Start Crosslink Translator after the service ends.'
  return 0
}
