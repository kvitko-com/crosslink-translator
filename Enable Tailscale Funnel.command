#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:/Applications/Tailscale.app/Contents/MacOS:$PATH"
node_bin=$(command -v node) || { echo 'Install Node.js LTS on this Mac first.'; exit 1; }
command -v tailscale >/dev/null || { echo 'Install Tailscale and sign in on this Mac first.'; exit 1; }
host=$(tailscale status --json | "$node_bin" -e '
 const s=JSON.parse(require("fs").readFileSync(0));
 if(s.BackendState!=="Running" || !s.Self?.DNSName) {console.error("Sign in and connect Tailscale first.");process.exit(1)}
 console.log(s.Self.DNSName.replace(/\.$/,""))')
tailscale serve status --json | "$node_bin" -e '
 const s=JSON.parse(require("fs").readFileSync(0))||{};
 const site=process.argv[1]+":443", routes=s.Web?.[site]?.Handlers;
 if ((s.TCP?.["443"] && !routes) || (routes && (Object.keys(routes).length!==1 ||
 routes["/"]?.Proxy!=="http://127.0.0.1:18443" || !s.AllowFunnel?.[site]))) {
 console.error("Port 443 already has another route. Check tailscale serve status before using Funnel.");process.exit(1);
 }' "$host"
[[ -s .local/phones.yaml ]] || { echo 'Start Crosslink Translator on your private network first.'; exit 1; }
echo "Funnel makes https://$host/listen/ public while Tailscale access is enabled."
echo 'Anyone with the link can listen. This setting persists across restarts.'
read -r -p 'Enable public listening? [y/N] ' answer
case "$answer" in y|Y|yes|YES) ;; *) echo 'Cancelled.'; exit 0;; esac
label=local.crosslink.funnel-listener
domain="gui/$(id -u)"
plist="$HOME/Library/LaunchAgents/$label.plist"
mkdir -p "$HOME/Library/LaunchAgents"
if launchctl print "$domain/$label" >/dev/null 2>&1; then launchctl bootout "$domain/$label"; fi
if lsof -nP -iTCP:18443 -sTCP:LISTEN >/dev/null 2>&1; then
 echo 'Port 18443 is already in use. Check the existing listener before continuing.'
 exit 1
fi
"$node_bin" -e 'console.log(JSON.stringify({Label:process.argv[1],ProgramArguments:[process.execPath,process.argv[2]+"/scripts/tailscale-listener.cjs",process.argv[3],process.argv[2],"funnel"],RunAtLoad:true,KeepAlive:true}))' "$label" "$PWD" "$host" | plutil -convert xml1 -o "$plist" -
launchctl bootstrap "$domain" "$plist"
curl --retry 4 --retry-connrefused -fsS -H "Host: $host" http://127.0.0.1:18443/api/v1/public/active | "$node_bin" -e 'const v=JSON.parse(require("fs").readFileSync(0));if(!v.lanAudio)process.exit(1)' || { echo 'Start Crosslink Translator, turn on Tailscale access in Admin and rerun this command.'; exit 1; }
for route in admin/ prepare/ broadcast/; do
 [[ "$(curl -sS -o /dev/null -w '%{http_code}' -H "Host: $host" "http://127.0.0.1:18443/$route")" = 404 ]] || { echo 'Listener isolation check failed. Funnel was not started.'; exit 1; }
done
tailscale funnel --bg 18443
mkdir -p .local/listener-info
printf '%s\n' "$host" > .local/listener-info/tailscale-host
echo "Open https://$host/listen/ and check the Tailscale QR in Admin."
echo 'To stop public access, turn off Tailscale access in Admin and run tailscale funnel --bg 18443 off.'
