# Crosslink Translator

Crosslink Translator runs in Docker on the operator Mac. In **Admin → Studio settings**, select a spoken language and one or more translated languages. Choices include English, French, German, Mandarin Chinese, Portuguese, Russian, Spanish and Ukrainian. English into Russian, Spanish and Ukrainian remains the default. One stream per language serves all listeners. Each translation channel waits for its first listener and stops translation after the last disconnect. Text-only listeners and caption displays count. The source and service clock keep advancing.

**Original audio** — Select the speaker’s language in Studio to send unmodified speech alone or alongside translations. This channel has no captions and needs no AI key when used alone. Public access to the original defaults off. Changing the spoken language resets that permission. [Language setup and original audio](docs/RUNBOOK.md#spoken-and-translated-languages).

**Billing** — OpenAI charges for usage. There is no app spending cap. Admin sets one time limit for the entire service, up to 120 minutes. Voice previews make separate requests. Verify usage in the provider dashboard.

## Start from source on a Mac

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) with Compose v2 and start it. Install [Node.js 24 LTS](https://nodejs.org/) for the Mac network helpers. Use a current Chrome browser for Studio. Development checks use pnpm 10.34.10.
2. Clone the repository to a writable folder. Keep ports 3000, 7880, 7881 and UDP 7882 available. Run the following from the project root on a fresh machine.

```sh
bash "Start Crosslink Translator.command"
bash "Admin Password.command"
```

3. Sign in at [Admin](http://localhost:3000/admin/) using the password you just set. The second command is only for initial setup or an intentional reset. Start with English alone to check audio without any provider key. To enable translation, enter the project key in the masked Admin control. Never put keys in source, environment files, GitHub Actions or browser storage.
4. Check [Studio](http://localhost:3000/) and the [listener](http://localhost:3000/listen/). Start with authorized test material. Read the [operator guide](docs/RUNBOOK.md) and [privacy notes](docs/SECURITY.md) before using live speech.

The launcher builds the application on first use. A second checkout on the same Mac can reuse the same Compose project name and ports. Keep development and operator installations isolated.

## Listen on iPhone or Android

Start Docker Desktop and open **Start Crosslink Translator.command** on the Mac. Open [Admin → Listener access](http://localhost:3000/admin/#listener) and choose **Set up iPhone or Android**. Transfer the public certificate directly to each phone and follow the [phone setup guide](docs/RUNBOOK.md#listen-on-iphone-or-android). Show the [QR code](http://localhost:3000/display/qr/). Open the link in Safari or Chrome on the same network and tap **Listen when live**. Headphones help prevent feedback.

Direct Wi-Fi listening is on whenever the Mac has a configured private address. Anyone who can reach port 8443 on that address can listen. Use a trusted network. In Admin → Listener access, click **Check and update address** after changing networks. The **Tailscale access** switch controls remote listeners only. The Mac requires internet for OpenAI. Joining a phone never starts a separate translation session.

### Optional remote access

Install and sign in to Tailscale. For public listening, run **Enable Tailscale Funnel.command** on the Mac, then enable **Tailscale access** in Admin. The helper configures a dedicated listener relay and uses `tailscale funnel --bg 18443`. The command alone requires that relay to be running. Verify the URL and connection from Admin and test on cellular. Keep Studio, Admin and the database private. Public sharing of original audio requires a separate switch. See [listener access](docs/RUNBOOK.md#listener-qr-codes).

## Prepare a service

1. In [Admin](http://localhost:3000/admin/) open **Translation settings**. Choose a language to review the starter vocabulary, default mode and voice. Have a fluent reviewer check names and church terminology.
2. In [Sermons](http://localhost:3000/prepare/) import one manuscript for all channels. Analyze sermon sends it to OpenAI when ready in standby. Review terms by language and choose Save and prepare for broadcast. Enhanced uses relevant excerpts during speech.
3. **Quick** uses one male voice, with direct speech generation from the source transcript. **Enhanced** adds a separate text translation step. English into Russian, Spanish and Ukrainian can also use vocabulary, sermon context and verified Scripture. Select Male or Female per language. Longer sentences can take more than five seconds.
4. The [Bible index](packages/sermon/NOTICE.md) covers Russian Synodal, Spanish Reina-Valera 1960 and Ukrainian Ohienko. The authorized Spanish text lives separately in `.local/bibles/rvr60.json.gz`. On another machine, transfer it privately with permission before starting. Without it Spanish uses ordinary translation and cannot preview exact passages.

## Recover a stream

- On the listener page, let playback reconnect automatically or choose **Reconnect now**. A missed status update or a caption outage can leave audio working. Mute and volume settings stay in place.
- In the original studio tab, the source reconnects automatically. Use **Reconnect source** for a stalled feed. The microphone or recording keeps advancing. A new connection can miss speech during the gap. It keeps the same service and deadline.
- After the service ends, review **Admin → Recent services → Performance by language**. For file playback, check **Start at** in the same tab and adjust it if you want to repeat missed words. Select **Start broadcast** and confirm a new broadcast. A stopped service never starts itself.

The [local index](packages/sermon/NOTICE.md) includes the Russian Synodal Bible. The English edition choices provide context. Matching uses the actual speech, any prepared references and a public-domain English comparison text. No NASB 1995 or ESV corpus ships with the project. See the [operator guide](docs/RUNBOOK.md#prepare-a-sermon).

## Broadcast on this Mac

1. Start Docker Desktop and open **Start Crosslink Translator.command**. On first use, double-click **Admin Password.command** in the same folder. Enter a new password twice, then sign in to [Admin](http://localhost:3000/admin/). See [password recovery](docs/RUNBOOK.md#admin-password). Choose **OpenAI API key** to enter a project key in the masked control if needed. The worker encrypts the saved key locally.
2. Open the [studio](http://localhost:3000/). Use the pencil to edit the service title. Changes are visible to listeners before and during the broadcast. Select an authorized mixer input or file. A blank **Start at** returns to **00:00** when you leave the field.
3. Enable the languages. For each translation, choose the mode, voice and saved sermon. For the spoken language, check who can hear the original audio. Verify input, phone access and the time limit. Keep the computer awake.
4. Choose **Start broadcast**, review the source and permissions, and choose **Go live**. The channel rows show listener connections per language. Open a listener to check sound. Closing test listeners saves usage.
5. Choose **Stop broadcast** to end immediately. Enhanced can finish pending phrases at file end within the service deadline. Stopping manually discards queued speech.

## Change the API key

In [Admin → OpenAI API key](http://localhost:3000/admin/#api-key) select **Replace key**, enter the new project key and click **Save replacement**. The current key stays in place if validation fails. Use **Remove key** and **Confirm removal** to delete the local copy. Revoke an old or compromised key separately in your OpenAI project. Changes are disabled during a broadcast.

Use only a trusted computer and browser. The page encrypts each new entry for the worker before sending it to the local API. Crosslink Translator never displays saved key text. Docker keeps the encrypted data and decryption key in separate named volumes. Anyone with Docker administrator access controls both. Both signed-in staff roles can start paid translation. Do not forward the local ports.

## Time limit

While idle, open **Admin → Studio settings**, set **Minutes** and save. The timer includes setup and periods without listeners. The service winds down within the last five seconds. Starting another service requires confirmation.

The original file stays on this computer. The browser streams the playing audio in real time to the local worker during a broadcast. The worker sends speech to OpenAI when a live translation channel has listeners. Original playback alone stays out of OpenAI. File selection and preview stay local. Crosslink Translator does not archive the recording or captions. Keep personal material out of the service title and the audio. You can also select an authorized mixer or microphone as the source.

## Channel health and reports

Studio reassesses each active language over the last 60 seconds. Delay covers the time from the first transcript fragment to server playback. It excludes delivery to phones. The assessment has no effect on speech generation or skipping rules.

| Rating | How to interpret it with default thresholds |
| --- | --- |
| Healthy | Output is available, with no recent gap and average phrase delay under 8 seconds. Original audio has no AI delay measurement. |
| Elevated delay | Played phrases average 8 through 12 seconds. Compare sentence buffering, translation and narration times. |
| Degraded | An audio gap occurred in the window, the provider is reconnecting, or average delay exceeds 12 seconds. |
| Failed | The channel stopped processing. Check Logs for the fault. |
| Idle or Waiting | No translation demand or insufficient recent output to assess. |

In **Admin → Recent services**, expand a service to compare each language’s last and worst rating, mode, voice, listener peak and timings. Select the circled **i** for calculation details. History covers 12 months with ten entries per page. **Logs** contains the last 14 days of compact diagnostic events. No ratings are reconstructed for earlier versions.

**AI model settings** independently controls Enhanced translation, sermon analysis, reasoning effort, vocabulary behavior and the speech model used by both Quick and Enhanced. Mini is the voice default. Model availability depends on the provider account. Changes apply after saving in standby.

In **Performance tuning**, select a speech preset for the chosen Realtime model. Mini offers Natural cadence, Complete thoughts and Steady pace. Full offers Measured delivery and Reflective reading. Choosing a preset fills the audio settings and preserves health thresholds. Save in standby and compare results in Recent services.

Quick can retry an unusable voice response once and continues after an isolated lost phrase. Two consecutive losses trigger bounded recovery on the affected language track. See [translation recovery](docs/RUNBOOK.md#if-translation-stops-or-breaks-up) for limits and diagnostics.

You can also adjust sentence buffering, voice speed, narration retry, playback and the 60-second health thresholds. Select the circled **i** beside a field for its effect and default. **Reset tuning** keeps your models and wording preferences. Save before starting a service. New service reports include the thresholds and any custom audio settings used. See the [tuning guide](docs/RUNBOOK.md#performance-tuning) for defaults and a comparison exercise.

## Project structure

| Location | Responsibility |
| --- | --- |
| `apps/web` | Next.js Studio, Admin, preparation, listener and display pages |
| `apps/api` | Fastify authentication, service lifecycle, reporting and listener access |
| `apps/translation-worker` | LiveKit audio, provider sessions and rolling health |
| `packages` | Shared contracts, audio processing, providers, local Bible indexes and database migrations |
| `scripts` | Mac launch helpers, setup, smoke checks and release tools |
| `tests`, `infra`, `.github/workflows` | Synthetic test fixtures, isolated Compose configuration and CI |

## Versioning and transfer

The home page and release scripts read the root `package.json` version. Use a new version for each release. Mac image kits are separate from the source repository. Build the versioned ARM64 Docker image before running `bash scripts/package-mac.sh` on Apple Silicon. Release archives go under the ignored `Documentation/` directory. A fresh install starts with its own credentials, settings and history. Keep Docker volumes, backups, recordings, manuscripts and private Bible files outside Git.

## Local pages and controls

| Page | Purpose |
| --- | --- |
| [Studio](http://localhost:3000/) | Choose the source, check the meter, start or end a broadcast |
| [Sermons](http://localhost:3000/prepare/) | Prepare an outline, names, source editions and Scripture readings |
| [Translation settings](http://localhost:3000/prepare/?tab=russian) | Set translation and voice defaults, review church vocabulary |
| [Listener](http://localhost:3000/listen/) | Choose a language, hear audio or follow text without a staff account |
| [Captions](http://localhost:3000/display/captions/) | Show large text without audio |
| [Join QR](http://localhost:3000/display/qr/) | Display the phone URL or the computer-only URL if no private address is available |
| [Admin](http://localhost:3000/admin/) | Manage access and AI models, review performance and diagnostic logs |

**Staff access.** Use the exact hostname `localhost`. Admin and the optional Broadcaster sign in with separate passwords on the operator Mac. Listeners need no staff password. Keep the computer under operator control, especially when a key is loaded. Keep TCP 3000, 7880, 7881 and UDP 7882 on loopback. Never forward the listener port to the internet. See [security boundaries](docs/SECURITY.md).

```sh
docker compose ps
docker compose exec -T api node scripts/smoke.mjs
docker compose down
```

The initializer exits once setup succeeds. The four running services should be healthy. The API serves the Next.js static export and Fastify endpoints. A separate worker uses the same image. PostgreSQL and LiveKit have dedicated images. `down` preserves named volumes. Avoid `-v` if you need settings and service history. See [the runbook](docs/RUNBOOK.md) for recovery.

## Developer checks

Use a disposable checkout on a machine without an operator stack. CI uses synthetic audio and a mock provider. No provider credentials or repository secrets are required.

```sh
npm install --global pnpm@10.34.10
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm lint && pnpm typecheck && pnpm test && pnpm build
docker compose -f compose.yaml -f infra/compose.ci.yaml up --build --wait
pnpm smoke:mock && pnpm test:integration && pnpm test:e2e
docker compose -f compose.yaml -f infra/compose.ci.yaml down
```

Playwright uses installed Chrome on macOS. Some tests require separate disposable fixtures and skip by default. See [CI](.github/workflows/check.yml). The default Compose configuration starts in live standby, so always include the mock override for automation.

## Data and attribution

The repository contains the application’s runtime assets and synthetic test fixtures. See the [Bible and vocabulary notice](packages/sermon/NOTICE.md), [SIL license](packages/sermon/SIL-LICENSE.txt), [flag license](apps/web/public/flags-license.txt) and [Opus notice](apps/web/public/opus-license.txt). No Spanish Bible text or custom English edition files are bundled. Only use separately authorized local editions. No license to redistribute the project or church branding is granted by this README.
