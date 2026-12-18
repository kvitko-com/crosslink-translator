# Volunteer and operator guide

Open [Admin](http://localhost:3000/admin/). Under **Service preparation**, choose **Translation settings** to review languages and voices or **Sermon preparation** to import notes and check Scripture readings. Both buttons stay visible above the settings on every screen size.

Under **Administration settings**, select a row to expand it. Select it again to close it, or select another row to switch sections. Closing the password or API key section clears any unsaved credentials.


## Admin password

1. On the operator Mac, run **Start Crosslink Translator.command**. Before first use or if you forget the Admin password, stop any broadcast and open **Admin Password.command** from the same folder. Docker access is required. Type a unique 15–128 character passphrase twice. Terminal hides the input.
2. Sign in to [Admin](http://localhost:3000/admin/). Admin can run the broadcast directly. To delegate, open **Admin password**, select **Broadcaster**, enter your current Admin password and set a separate password. Broadcaster can operate services and edit sermon material. Keep both passwords off listener devices.
3. To change a known Admin password, choose **Admin** in the same form. Admin changes and recovery sign out all staff. A Broadcaster password change signs out only broadcasters. Resetting Admin leaves the Broadcaster password intact. Change both if access was compromised.
4. Sign out from the account menu after the service. Sessions last eight hours at most. Sign in again before a long service. Restrict access to the Mac and Docker, and avoid saving passwords in a shared browser profile.


## Original English audio

1. Choose the microphone, mixer or local file in Studio. Under **Broadcast languages**, turn on **English**. It starts off. Leave any translations on for a mixed service, or turn all translations off for English only. English alone requires no OpenAI key and incurs no AI usage. The service time limit still applies.
2. Check the audience before confirming. Local phones use the private Wi-Fi link by default. English stays local by default. To share the original audio through the bundled Tailscale listener, enable **Tailscale access** and **Allow English on public listener links** before starting. Anyone with that link can then hear the input whenever English is selected. The setting persists across services. Turn it off between services when no longer needed.
3. Start the broadcast. On the listener page, choose **English · Original audio** and tap **Start listening**. English has volume and mute controls and no captions. Switching to a translation restores the previous translation display mode. A caption display needs at least one translation.
4. Keep the Studio tab open. The listener hears everything sent to the input, including incidental conversation. Stop before private conversations. Check delay with headphones at the venue before relying on this for assisted listening.

## Local broadcast

Follow the [operator checklist](../README.md#broadcast-on-this-mac). The studio must stay open on a trusted Mac. Use headphones when monitoring any translation. Watch the per-language counts. With no listeners, the input still advances and no translation starts. Check captions and audio for each enabled language before audience use. Stop the broadcast before sensitive material.

### External microphone or mixer

1. Connect the device and confirm that **Mac System Settings → Sound → Input** shows it. Send the speech mix to the interface inputs exposed to the browser. Crosslink Translator selects a device and requests mono audio. It cannot select a numbered mixer bus.
2. In the local [Broadcast studio](http://localhost:3000/broadcast/), click **Find microphones**. Allow access in the browser. If blocked, check **Privacy & Security → Microphone** for the browser and reload. Discovery briefly opens the default input locally and releases it after listing the devices.
3. Under **Source**, select the device by name. Check **Input level** with the authorized speaker. Aim for −12 to −6 dBFS. **End test** releases the input. A saved choice may need **Test input** after reload. Testing never plays the input through the speakers or starts a broadcast.
4. If the input disconnects during service, stop the broadcast. Reconnect, rediscover, select and check the meter before starting again. A saved device ID can change. Selecting by name avoids relying on the Mac default.

## Listener QR codes

Open [Admin → Listener access](http://localhost:3000/admin/#listener). Each card has its own **Copy link**, **Save QR**, **Edit link** and **Restore** controls. Downloads use separate filenames. Choose the card that matches how the phone will connect.

- **Local network** uses this Mac’s private HTTPS address and port 8443. Follow the certificate instructions below. Without a usable private address, the fallback link works only on the Mac.
- **Tailscale** uses this Mac’s Tailscale DNS name. The launcher reads the name at startup. A name alone does not confirm that sharing is active. Serve requires a connected tailnet device. With Funnel enabled, anyone with the link can listen. Check access before sharing a QR. Enable **Tailscale access** for remote listening.

Both QR codes appear first. The controls below them are grouped by connection. In the local column, click **Check and update address** between services after changing networks. **Automatic** selects the active private adapter when you click. To choose an adapter manually, select one from the last check and click the same button. The Mac also detects the network at startup. There is no periodic IP scan. The last check time shows when the displayed address was detected. An unchanged address leaves Studio running. An address change briefly reconnects Studio. Verify the new certificate before enabling direct access and replace printed QR codes if needed.

Under **Tailscale Funnel**, click **Refresh connection** to check the detected HTTPS listener. This tests the link from Crosslink Translator. Verify cellular access separately. The relay uses loopback so it can follow address changes without updating the Funnel command. Direct Wi-Fi access is always on when a private address is configured. Switch off **Tailscale access** to end remote sessions while local phones continue listening. Stop the broadcast to end all listening. The Tailscale route itself remains configured.

Use **Edit link** or **Add link** to enter an HTTPS origin with an optional port or the full address ending in `/listen/`. Choose **Save link**. Crosslink Translator remembers each override for this installation. Only the two Admin cards change. Editing a link leaves the network configuration, Funnel and the standalone QR display unchanged.

**Restore** removes the override for that card and returns to automatic detection. If the Mac’s Tailscale name changes, reopen **Start Crosslink Translator.command** and the chosen Tailscale helper between services before restoring. If no Tailscale address appears, check that Tailscale is signed in and reopen the launcher. Test the link on a phone before distributing it. Replace printed copies whenever the destination changes.

## Listen on iPhone or Android

Phone audio automatically uses Opus at 32 kbps on both local HTTPS and Tailscale Funnel links. Older browsers can fall back to uncompressed audio at 384 kbps. No operator setting is required. Text-only mode skips audio.



1. Connect the phones and Mac to the same trusted network. Ethernet on the Mac is fine. Guest Wi-Fi or client isolation can prevent phones from reaching it. Keep the Mac awake and avoid port forwarding. A reserved address for the Mac helps keep printed QR codes valid.
2. On the Mac, open **Start Crosslink Translator.command** and then [Admin](http://localhost:3000/admin/). Under **Listener access**, select **Set up iPhone or Android**. Download **Crosslink-Translator-Local.cer**. This public certificate establishes trust for the local HTTPS server. Give it to each test phone directly via AirDrop or another trusted transfer. Only install a certificate you received from the operator. Compare its SHA-256 fingerprint with Admin before trusting it. On the Mac you can check the file with `shasum -a 256 Crosslink-Translator-Local.cer`. Ignore differences in case and colons.
3. On **iPhone**, open the file, go to **Settings → Profile Downloaded → Install**, and follow the prompts. Then select **Settings → General → About → Certificate Trust Settings** and enable full trust for **Crosslink Translator Local** with the current address. See Apple’s [profile installation](https://support.apple.com/en-gb/102400) and [trust settings](https://support.apple.com/en-us/102390).
4. On **Android**, open Settings and search for **Install a certificate**. Choose **CA certificate**, confirm the system prompt and select the file. Names vary by device. See [Android’s CA installation instructions](https://android.googlesource.com/platform/cts/%2B/b944acc9776349c59156fa551d183581689f2a89/apps/CtsVerifier/res/values/strings.xml) and [Google’s certificate settings](https://support.google.com/pixelphone/answer/2844832?hl=en). Managed devices may block installation. Leave the device policy in place.
5. Open [Scan to listen](http://localhost:3000/display/qr/) on the Mac. Confirm the QR shows a private `https://` address ending in `:8443/listen/`. Scan and open in Safari or Chrome. A certificate warning means you should stop and verify the certificate and address. If there is a timeout, check the Wi-Fi, guest isolation, VPN and whether the firewall allows the private listener port.
6. For a translation, select **Audio + text** and tap **Listen when live** or **Start listening**. Use headphones, keep the page in the foreground and tap **Enable sound** if prompted. If the phone loses Wi-Fi, reconnect to the same network, wait for recovery and use **Reconnect now** if needed. A listener never needs a key, a staff login or microphone permission.
7. Stop the test broadcast. Remove the Crosslink Translator certificate from test devices when finished. If the Mac moves, its address changes or the certificate expires, reopen the launcher between services and verify the current certificate and QR. A new machine or certificate needs fresh device trust.

### Docker startup for phones

The Mac launcher detects the private interface and runs `scripts/lan.sh` automatically. For a manual source build on macOS or Linux with OpenSSL and an accessible private IPv4 interface, use the following commands in the project folder between services. On native Linux the container user (UID 1000) needs read access to its mounted TLS directory. Keep private keys owner-only.

```sh
bash scripts/lan.sh && docker compose -f compose.yaml -f .local/phones.yaml up --build --wait
```

The base Compose file alone runs in computer-only mode. Use the launcher again to restore the listener. Do not mix installations or start a second stack on the same ports.

## Duration and billing

While idle, set **Minutes** under **Admin → Studio settings** and save. The service shares one deadline of up to two hours. There is no application spending cap. An active language uses paid processing independently of other languages. When testing, close caption displays and listeners you no longer need. The app stops early in the last five seconds.

## If you refresh the broadcast studio

Leave the original tab open during the service. Refresh interrupts the English audio. Any speech during the gap can be missed. Return to the same signed-in tab immediately. The server ends an unattended broadcast after 15 seconds without audio frames or 20 seconds without a studio check-in. Those timers run from the last received audio or check-in.

- **Mixer or microphone** — The visible studio tries the previously selected device on reload if the browser still identifies it and allows access. If prompted, click **Reconnect source**. The default microphone requires a click. Verify the input meter, **Live** status and translated output.
- **Local recording** — After refreshing the same tab, check the restored file name and **Start at** position. Click **Resume file** and verify that the timer advances. If **Choose file** appears instead, click it, select the original recording, then click **Resume file**. The browser may discard its temporary file reference. Crosslink Translator checks the name, size and duration of a replacement. If the service has already ended, check the cue and confirm a new start. In standby, refreshing the tab can restore the selection and cue without starting playback. Use **Remove audio file** to clear the selection.
- **Other tabs** — Return to the original studio tab. A second tab cannot automatically replace a working source. You can still stop the service from an authorized tab.
- **Standby** — If the broadcast ended, review the source, language settings and limits before starting again. Recovery never starts a new broadcast or reverses a deliberate stop.

## If translation stops or breaks up

1. Check whether the original English meter is moving. A missed check-in retries on its own. Wait briefly for the connection status to clear. Leave the studio tab open. After a refresh, verify the restored file and cue before resuming.
2. If only one listener loses sound after switching between the iPhone speaker and AirPods, check the selected output and media volume. Tap **Enable sound** if prompted. **Reconnect now** rebuilds that phone’s audio player and rejoins at the live position.
   If the Mac’s file position freezes while the broadcast timer advances, keep the studio open. The studio tries to resume a paused file immediately. After two seconds without progress it can reopen the file at the last position or restart a stuck browser audio engine. Click **Resume file** if prompted. After ten seconds without playback the studio stops the broadcast, identifies which playback check failed and cues the file to the last position. Check **Start at** before confirming a new broadcast.
3. If English audio is missing, check the mixer and network. In the original studio tab use **Reconnect source** if automatic recovery stalls. Republishing may cause a short gap. The source keeps advancing at its original speed. The worker can rejoin within the original 15-second input and 20-second check-in windows. A lost worker lease, expired authorization, or provider refusal can end a service sooner.
4. Go to **Admin → Recent services → Performance by language**. Times are Eastern. Review the last 12 months in groups of 10. Use Logs for individual connection events. A check-in recovery shows time since the first observed failure. A source recovery shows time since the last input frames. Neither measures what any one listener heard. The history excludes transcripts, audio, keys, raw error messages and individual listener activity.
5. If the service ended, confirm the network is back. For a recording, the same open studio tab can cue the position reached at automatic shutdown. Adjust **Start at** to replay any missing words. For a disconnected microphone, reselect and check the meter. Confirm a new broadcast with **Start broadcast**. A listener may need to choose **Listen when live** again. Stop always cancels recovery.

## Comparing services and investigating errors

Studio evaluates the last 60 seconds continuously. Delays from 8 through 12 seconds are elevated. A gap, an active reconnect or an average above 12 seconds marks a channel degraded. A failure takes priority. Ratings can recover as samples expire. **Recent services** keeps the last and worst rating for each language. Select the circled i to explain a measurement. Older records show a dash where data is missing.

Under **Recent services**, compare services with similar inputs, languages and attendance. Peak listeners counts concurrent connections sampled by the worker, including text-only listeners. A language’s peak may occur at a different time from the service peak. Duration includes startup and excludes pauses. Blank measurements on older services indicate unavailable data.

Expand a service to see its saved model selection and language breakdown. Average delay covers played phrases from the first transcript fragment to the start of worker playback. It includes waiting for a sentence boundary, text translation, voice generation and the wait to play in sequence. Quick combines interpretation and speech in the voice step. Compare the highest queue depth, late phrases, retries and rejected speech alongside averages. A changed mode is marked as mixed and its statistics cover both modes. Delivery to phones and time before the first transcription fragment are outside this measurement.

Use the short service number to correlate the report with **Admin → Logs**. Each page holds ten events. The first page refreshes while open. Diagnostic rows expire after 14 days with cleanup at startup and hourly. System errors of the same kind within ten seconds are grouped by keeping the first. An unclean restart means the prior API process left no shutdown marker. It can also indicate power loss or a forced stop. Logs cannot capture failures while storage is offline. No raw error payloads, credentials, audio, captions or listener identifiers are collected.

## AI model settings

In standby, open [Admin → AI model settings](http://localhost:3000/admin/#models). Enhanced translation and sermon analysis have independent settings. Choose **Save settings** to apply the changes. **Restore defaults** loads Luna with reasoning off and preferred wording into the form. Save to keep those defaults. Reload any open preparation page after a model change.

**Voice AI** uses [gpt-realtime-2.1-mini](https://developers.openai.com/api/docs/models/gpt-realtime-2.1-mini) by default. The optional [gpt-realtime-2.1](https://developers.openai.com/api/docs/models/gpt-realtime-2.1) costs more. It applies to Quick interpretation, Enhanced narration and voice previews. English passthrough and transcription are unaffected. Save in standby and check your project’s model access before a service. A preview uses the saved model and can incur charges. Restore defaults also selects Mini.

For live audio, start with the defaults. Higher reasoning may increase delay and miss the 7.2 second translation deadline. The multipliers refer to text token rates, and exclude transcription and narration. Check project access before relying on a model. The settings use the published options for [Luna](https://developers.openai.com/api/docs/models/gpt-6-luna), [Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra), [Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol) and [Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra).

**Test translation** runs a short text sample with the displayed settings and saved church vocabulary. It excludes sermon notes, speech recognition and voice output. An AI test uses the saved project key and may incur charges. A local exact match skips the text model, so it cannot confirm model access.

**Prefer saved wording** gives the model guidance. **Require in AI instructions** strengthens the instruction but allows inflection and cannot guarantee wording. **Exact standalone phrases** adds a local override when a complete spoken segment matches an enabled, reviewed entry without context or an applicable sermon correction. Verified readings take priority. To enforce “Thank you” only as a complete utterance, enable and review its entry and clear the context only if the translation applies in every setting. A longer sentence still goes through AI interpretation.

## Use Enhanced

Open **Admin → Translation settings** and choose the language. Set Male or Female, then review the vocabulary. Preview requests use the saved key. Use [Sermon preparation](#prepare-a-sermon) once for all languages, or leave notes unselected. Check any passage preview against the authorized church edition. When moving machines also transfer the authorized Spanish file privately as described in the [index notes](../packages/sermon/NOTICE.md).

**Return to sermon** discards queued speech on that channel and suspends automatic recognition for 15 seconds. **Switch to Quick** changes that language to the fixed male voice and omits sermon context and the extra text translation step. The file and timer keep advancing. Switches can cause a gap.

### Prepare a sermon

1. Open **Admin → Sermon preparation**. Drop a document or paste the text. Remove private details first. Confirm the title and date. The app looks for a title in the manuscript before using the filename. The saved title appears in the sermon picker. You can override it. The language links at the top also open older sermons saved for just that language. **Make a shared copy** leaves the original intact.
2. Leave **Service details → English Bible** on **Auto** when unsure. Labels like `John 3:16 (ESV)` and `Bible version: NIV` can supply the edition. Admin can add a label, select it and make it the default for future sermons. Override individual readings under **Scripture readings**. A name alone supplies context. The list of installed texts shows which English editions are available for local matching.
3. Click **Analyze sermon** once. When a key is saved and the studio is ready in standby, this sends the extracted manuscript and phrases to OpenAI. Import alone never sends the manuscript to OpenAI. With AI unavailable the button runs a local check for references, names, glossary entries, headings and phrases. Local checks alone may leave wording for you to supply.
4. Open **Suggested review**. Successful AI reviews include a summary, an outline and wording for every suggestion in all three languages. Incomplete AI responses leave the draft unchanged. Matched vocabulary counts distinct glossary entries found across the three languages. A match does not imply that every language has approved wording. Review only the items that matter for this service.
5. Choose the language inside the review. Edit and **Accept** wording for this sermon, **Ignore** it or leave it alone. **Add to names** gives the transcription system a spelling hint. Admin can explicitly save accepted wording to the church glossary for future services. Use **Save to church glossary** when the same wording should apply again. Future analyses skip approved, context-independent matches for that language, including aliases. Context-sensitive terms can still come up for review. Accepting or ignoring a suggestion for one sermon alone never changes church preferences. Manual terms use one `English phrase → preferred wording` per line. Editing the manuscript clears analysis and decisions after confirmation. Recheck the passage list after edits.
6. **Save sermon** stores the draft. **Save and prepare for broadcast** also selects it for all channels. Check the title and date in the studio. Choose **Enhanced** for each channel that should use notes. A manual choice, including **No sermon notes**, overrides the default there. The prepared selection persists until replaced, cleared or deleted. Clear it after the service. Preparing notes never starts a broadcast.

All detected references are available in **Scripture readings**. The app ranks main readings first, then quotations, repeated references and remaining citations in document order. This is a heuristic. For more than 20 readings, use the compact reference index to jump to the relevant preview page. The Ukrainian Ohienko equivalent of English Isaiah 9 is Isaiah 8:23 through 9:20. The preview uses target numbering. Partial verse references show full verses for context. Enhanced can also follow unexpected readings. A citation alone never requests an entire verse. Missing mappings, paraphrases and uncertain matches use ordinary interpretation. The listeners' Bible editions remain fixed per language. See [private English indexes](../packages/sermon/NOTICE.md#optional-english-matching-texts) for adding authorized English texts.

## Recover from interruption

| Symptom | Action |
| --- | --- |
| Key unavailable | Open Admin and check the saved status. If Docker volumes were reset or moved, enter the key again. Confirm the project has billing and model access. |
| Worker offline | Run `docker compose ps` and `docker compose logs --tail 30 worker api`. Check Docker resources. Do not restart during a working service. |
| Source silent or missing | Preview the recording and check the chosen time, or check the physical mixer bus and browser permission. Use **Reconnect source** while the original input remains available. If it was unplugged, stop, reconnect the device and start explicitly. A missing source for 15 seconds or a stale browser check-in ends the service. |
| No sound | Confirm the selected channel, browser audio permissions, mute, volume and output device. Tap Enable sound if prompted. Bring the tab to the foreground. Try text only. Lock-screen audio on iPhone and Android is unverified. |
| Wrong speech | Check the recording, start time and selected channel. End an inaccurate or compromised live test and report the problem without saving sensitive content. |
| Network or provider outage | Stop, communicate unavailability and use an existing human interpretation workflow if available. There is no offline AI fallback. Check the provider account and networking before seeking authorization for a new paid test. |
| Stale test | Use admin Stop. If the API is unreachable, `docker compose stop worker` stops upstream work. Then `docker compose down` and `docker compose up --wait` restore the default source stack. |
| Browser cannot sign in | Use exactly `http://localhost:3000/`, allow same-site cookies, close duplicate tabs and check Docker health. |

## Move settings safely

For a clean installation, just copy one of the two ZIPs. For transfer of settings, saved sermon outlines, vocabulary and service history, end all broadcasts and use an approved encrypted disk. Keep database dumps private. These commands assume a POSIX shell and a protected directory set in `SECURE_DIR`. The target database must be fresh. If it already contains data, do not overwrite it.

```sh
# On the old Mac
umask 077
docker compose exec -T db pg_dump -U crosslink --no-owner -Fc crosslink > "$SECURE_DIR/crosslink.dump"
```

On the new machine, use the source package with Docker running. Before starting the API for the first time, initialize only the infrastructure.

```sh
docker compose up --wait db livekit
docker compose exec -T db psql -U crosslink -Atc "select count(*) from pg_tables where schemaname = 'public'"
# Continue only when the result is 0
docker compose exec -T db pg_restore --exit-on-error --single-transaction --no-owner -U crosslink -d crosslink < "$SECURE_DIR/crosslink.dump"
docker compose up --build --wait
docker compose exec -T api node scripts/smoke.mjs
```

Check Admin, standby health and local preview. The API key, device preferences and browser cookies do not transfer. Enter a project key again in Admin. Do not copy worker volumes to the new machine. Keep the original database intact until acceptance. `bash scripts/verify-restore.sh` validates a dump against an isolated, network-disabled temporary Postgres instance and compares row counts. Run while idle.

## Incident, rotation and rollback

Stop the service, revoke any exposed provider key in its dedicated project, review usage, invalidate device permissions and record the time, impact and sanitized error codes. Never share a raw dump or key. The owner has not supplied support contacts yet. Follow the church's approved escalation process before resuming.

To replace all local credentials without editing volumes, stop the stack, create an encrypted logical backup and initialize a fresh Compose project using a distinct `COMPOSE_PROJECT_NAME`. Restore through the empty-database procedure. The new volumes get independent credentials. Retire the original volumes under an approved deletion plan only after verification.

Build or upgrade outside service hours. Keep the prior source archive and database backup. Use the previous image only with a compatible schema. For incompatible changes, restore the previous snapshot in a fresh project, check counts and test local preview. There is no production release or tested production rollback at this stage.
