#!/bin/bash
# Build the offline arm64 kit from the already built local images.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/release.sh
start_release Crosslink-Translator-Mac-Apple-Silicon
image="crosslink-translator:${version}"
image_id=$(docker image inspect "$image" --format '{{.Id}}')
test "$(docker run --rm --network none --platform linux/arm64 "$image_id" node -p 'require("./package.json").version')" = "$version"
mkdir -p "$dir/scripts"
cp scripts/lan.sh scripts/launch-network.sh scripts/refresh-network.sh scripts/install-network-watch.sh "$dir/scripts/"
docker image tag "$(docker compose config --images | grep '^livekit/')" crosslink-local/livekit:1.14.0
docker image tag "$(docker compose config --images | grep '^postgres:')" crosslink-local/postgres:17-alpine
docker image tag "$image_id" "crosslink-local/app:${version}"
docker image save --platform linux/arm64 --output "$dir/images.tar" "crosslink-local/app:${version}" crosslink-local/livekit:1.14.0 crosslink-local/postgres:17-alpine
sed -E -e "s|image: node:.*|image: crosslink-local/app:${version}|" \
  -e "s|image: crosslink-translator:local|image: crosslink-local/app:${version}|" \
  -e 's|image: postgres:.*|image: crosslink-local/postgres:17-alpine|' \
  -e 's|image: livekit/livekit-server:.*|image: crosslink-local/livekit:1.14.0|' \
  -e '/^    build: /d' -e '/.\/scripts\/init.mjs:\/init.mjs:ro/d' \
  -e 's|command: \["node","/init.mjs"\]|user: "0:0"\
    command: ["node","scripts/init.mjs"]|' compose.yaml > "$dir/compose.yaml"
cat > "$dir/Start Crosslink Translator.command" <<'START'
#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
case "$PWD/" in "$HOME/"*) ;; *) echo "Move this folder under your home directory, for example ~/Applications/Crosslink Translator. Docker Desktop cannot mount from this location."; exit 1 ;; esac
export PATH="/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin:$PATH"
mkdir -p .local/bibles
if [ "$(uname -m)" != "arm64" ]; then echo "Use the portable source package on Intel Macs."; exit 1; fi
if ! command -v docker >/dev/null; then echo "Install Docker Desktop first."; exit 1; fi
if ! docker info >/dev/null 2>&1; then
  open -g -a Docker
  for i in {1..60}; do
    if docker info >/dev/null 2>&1; then break; fi
    sleep 2
  done
fi
source scripts/launch-network.sh
if docker compose ps --status running --services | grep -qx api; then
  state=$(docker compose exec -T api node -e 'fetch("http://127.0.0.1:3000/api/v1/public/active").then(r=>r.json()).then(v=>process.stdout.write(v.state))')
  if [[ "$state" != idle && "$state" != ended ]]; then echo "Stop the broadcast before updating. Current state: $state"; exit 1; fi
fi
if crosslink_stack_running; then
  docker compose exec -T api node scripts/smoke.mjs
else
  shasum -a 256 -c SHA256SUMS
  docker image load --input images.tar
  docker compose up -d --no-build --pull never --wait
  docker compose exec -T api node scripts/smoke.mjs
fi
open http://localhost:3000/
START
chmod +x "$dir/Start Crosslink Translator.command"
cp scripts/tailscale-listener.cjs "$dir/scripts/"
cp "Enable Tailscale Funnel.command" "Enable Tailscale Listener.command" "Admin Password.command" "$dir/"
cp "Live Russian Trial.command" "$dir/One-time Key.command"
cp "scripts/Redeploy Crosslink Translator.command" "$dir/"
chmod +x "$dir/Redeploy Crosslink Translator.command"
cat > "$dir/READ ME.txt" <<'GUIDE'
CROSSLINK TRANSLATOR    /    Apple Silicon Mac    /    ${version}

UPDATING AN EXISTING PACKAGED INSTALLATION

Keep the original ZIP. Extract it in Downloads, away from the existing app.
End the broadcast and start Docker Desktop. Back up the existing installation
and database. For an app installed in ~/Applications/Crosslink Translator,
open Terminal in the newly extracted folder and run

    bash "Redeploy Crosslink Translator.command" "$HOME/Downloads/Crosslink-Translator-Mac-Apple-Silicon-${version}.zip"

Adjust the ZIP path if needed. For a different existing installation folder,
set CROSSLINK_INSTALL_DIR to its full path before running the command.
The updater preserves Docker volumes and .local and backs up the old app folder.
Verify the version in the page footer and check Admin before broadcasting.

NEW MAC SETUP

1. Install Docker Desktop for Apple silicon and complete its first launch.
   https://www.docker.com/products/docker-desktop/
   Keep the extracted Crosslink Translator folder together in your home folder.
   Move it to its permanent location before running any commands.
   The app, PostgreSQL and LiveKit images are included.

2. If you have an authorized Spanish RVR60 file, transfer it privately before
   startup to .local/bibles/rvr60.json.gz inside this folder. Optional English
   matching texts go in .local/bibles/english/. See NOTICE.md. Finder shows
   hidden folders with Command + Shift + period. No private Bible files,
   credentials, settings, saved sermons or service history are bundled.

3. Double-click Start Crosslink Translator.command. Leave Docker Desktop running.
   If Finder does not run a command, open Terminal in this folder and type
   bash "Start Crosslink Translator.command"

4. Run Admin Password.command and set a password of 15 to 128 characters.
   English-only audio needs no API key. For translation or AI sermon review,
   sign in at http://localhost:3000/admin/ and enter the OpenAI project key
   in the masked Admin field. Save it on this Mac for sermon analysis.
   Use One-time Key.command only for an optional single broadcast.

5. In Sermon preparation, import your manuscript and check the title.
   Analyze sermon sends the manuscript to OpenAI when ready in standby.
   Save and prepare for broadcast sets the default for all Enhanced channels.
   Review language settings, choose the input and confirm the service time
   before broadcasting. OpenAI calls incur usage charges.

6. For local phones, follow Admin > Listener access to install and verify
   this Mac’s certificate. Local Wi-Fi listening is on by default. Test the QR.
   In Listener access, click Check and update address after changing networks.
   Automatic uses the active network. Choose an adapter to override it. Check the new address and certificate after
   a network change. Use a trusted private network.
   Do not forward the studio, relay or database ports to the internet.

ORIGINAL ENGLISH AUDIO

In Studio, select English alone or alongside translations. Listeners choose
English · Original audio for sound without captions. English defaults to local
listening. To share the original audio through the bundled public relay, enable
Admin > Listener access > Allow English on public listener links before starting.
This permission persists. Anyone with the link can then hear the original input
whenever English is selected.

OPTIONAL PUBLIC LISTENING    /    TAILSCALE FUNNEL

Install Node.js LTS (https://nodejs.org/) and Tailscale (https://tailscale.com/download/mac).
Sign in to Tailscale. Start Crosslink Translator on a trusted private network, turn on
Tailscale access in Admin, then double-click Enable Tailscale Funnel.command.
Confirm public listening and follow any Tailscale authorization prompt.
The launcher creates a listener-only relay on 127.0.0.1:18443 at login and runs

    tailscale funnel --bg 18443

Use the launcher first. The command alone needs the relay to be running.
Use the new Mac’s printed HTTPS address ending in /listen/. In Admin,
check the Tailscale QR and test it from a phone on cellular data.
Anyone with the public link can listen. Funnel persists across restarts.
To stop public listening, turn off Tailscale access in Admin, then run

    tailscale funnel --bg 18443 off
    tailscale funnel status

If the tailscale command is unavailable in Terminal, use
/Applications/Tailscale.app/Contents/MacOS/Tailscale in its place.
See https://tailscale.com/docs/reference/tailscale-cli/funnel

For private tailnet access instead, use Enable Tailscale Listener.command.
Choose one sharing mode. The private helper uses port 18444. Avoid replacing
any other service on HTTPS port 443. Reopen the chosen helper after moving
the folder or changing the Tailscale device name.

END OF SERVICE

Stop the broadcast in the studio. Keep this Mac awake during a service.
To stop the app, run docker compose down from Terminal in this folder.
Keep the Docker volumes and .local folder. Start Crosslink Translator.command reopens it.
GUIDE
sed -i.bak "s/\${version}/${version}/g" "$dir/READ ME.txt"
rm "$dir/READ ME.txt.bak"
cp packages/sermon/NOTICE.md packages/sermon/SIL-LICENSE.txt "$dir/"
cd "$dir"
docker compose config --quiet
shasum -a 256 "Start Crosslink Translator.command" "Enable Tailscale Funnel.command" images.tar compose.yaml scripts/lan.sh scripts/launch-network.sh scripts/refresh-network.sh scripts/install-network-watch.sh "One-time Key.command" "Admin Password.command" "Enable Tailscale Listener.command" scripts/tailscale-listener.cjs NOTICE.md SIL-LICENSE.txt "READ ME.txt" > SHA256SUMS
shasum -a 256 "Redeploy Crosslink Translator.command" >> SHA256SUMS
cd "$work"
zip -q -r -1 "$filename" "Crosslink Translator"
publish_release "$image_id"
