#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
node_bin=$(command -v node) || { echo 'Install Node.js LTS on this Mac, then reopen this command.'; exit 1; }
tailscale_bin=$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)
[[ -x "$tailscale_bin" ]] || { echo 'Install Tailscale and sign in on this Mac.'; exit 1; }
host=$("$tailscale_bin" status --json | "$node_bin" -e 'const s=JSON.parse(require("fs").readFileSync(0)); if(s.BackendState!=="Running")process.exit(1); console.log(s.Self.DNSName.replace(/\.$/,""))')
# Respect existing services. Refuse a public Funnel or an unrelated HTTPS handler.
"$tailscale_bin" serve status --json | "$node_bin" -e '
 const config=JSON.parse(require("fs").readFileSync(0))||{};
 const site=process.argv[1]+":443", routes=config.Web?.[site]?.Handlers;
 if(Object.values(config.AllowFunnel||{}).some(Boolean) || (config.TCP?.["443"] && !routes) ||
    (routes && Object.entries(routes).some(([p,v])=>p!=="/" || !["http://127.0.0.1:18443","http://127.0.0.1:18444"].includes(v.Proxy)))) {
 console.error("Port 443 has another Serve or Funnel configuration. Review tailscale serve status before enabling Crosslink Translator.");process.exit(1);
 }' "$host"
label=local.crosslink.tailscale-listener
domain="gui/$(id -u)"
plist="$HOME/Library/LaunchAgents/$label.plist"
mkdir -p "$HOME/Library/LaunchAgents"
"$node_bin" -e 'console.log(JSON.stringify({Label:process.argv[1],ProgramArguments:[process.execPath,process.argv[2]+"/scripts/tailscale-listener.cjs",process.argv[3],process.argv[2]],RunAtLoad:true,KeepAlive:true}))' "$label" "$PWD" "$host" | plutil -convert xml1 -o "$plist" -
if launchctl print "$domain/$label" >/dev/null 2>&1; then launchctl bootout "$domain/$label"; fi
launchctl bootstrap "$domain" "$plist"
curl --retry 4 --retry-connrefused -fsS -H "Host: $host" http://127.0.0.1:18444/api/v1/public/active | "$node_bin" -e 'const v=JSON.parse(require("fs").readFileSync(0));if(!v.lanAudio)process.exit(1)' || { echo 'Enable Tailscale access in Crosslink Translator Admin and rerun this command.'; exit 1; }
"$tailscale_bin" serve --bg --yes http://127.0.0.1:18444
mkdir -p .local/listener-info
printf '%s\n' "$host" > .local/listener-info/tailscale-host
echo "On the iPhone, connect Tailscale and open https://$host/listen/"
