import { HealthWindow } from "./health.ts";
import { originalOnly } from "../../packages/contracts/index.ts";
import { Trial } from "./credentials.ts";
import { randomUUID } from "node:crypto";
import { Vault } from "./vault.ts";
import { keyControl } from "./key-control.ts";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import {
  AudioSource,
  AudioFrame,
  AudioStream,
  Room,
  RoomEvent,
  LocalAudioTrack,
  TrackPublishOptions,
  TrackSource,
  TrackKind,
  dispose,
  type RemoteTrackPublication,
  type RemoteParticipant,
  type RemoteTrack,
} from "@livekit/rtc-node";
import type { z } from "zod";
import {
  job,
  type Job,
  type Failure,
  type Channel,
  type Lang,
  type delta,
} from "../../packages/contracts/index.ts";
import { config, workerToken } from "../../packages/config/index.ts";
import { Mock, type Events, type TranslationProvider } from "../../packages/providers/index.ts";
import { OutputQueue, Framer } from "../../packages/audio/index.ts";
const conf = config(process.env),
  worker = randomUUID(),
  secret = workerToken();
const vault =
  conf.provider === "openai"
    ? new Vault("/vault/openai.json", readFileSync("/worker/vault.pem"))
    : undefined;
const trial = new Trial(vault);
const keyServer = vault ? keyControl(trial, secret) : undefined;
if (keyServer) await keyServer.listen({ host: "0.0.0.0", port: 4002 });
const credentialSocket = conf.provider === "openai" ? trial.listen() : null;

import { Enhanced, Spend, canReconnect } from "../../packages/providers/enhanced.ts";
import { failure, type Credential } from "../../packages/providers/narrator.ts";
class Output {
  source: AudioSource;
  private readonly original: boolean;
  private forwarding = 0;
  track: LocalAudioTrack;
  q = new OutputQueue();
  provider?: TranslationProvider;
  private healthWindow = new HealthWindow();
  report(): Channel {
    const channel =
      this.provider instanceof Enhanced && !this.closed
        ? { ...this.state, epoch: this.epochId, ...this.provider.status() }
        : { ...this.state };
    const assessment = this.healthWindow.assess(
      channel,
      this.demanded,
      performance.now(),
      this.session.assignment.healthLimits,
      this.session.assignment.spoken,
    );
    return {
      ...channel,
      assessment,
      state: channel.state === "ready" && assessment.status === "Degraded" ? "degraded" : channel.state,
    };
  }
  private demanded = false;
  private streaming = false;
  private epoch = 0;
  private cancel = new AbortController();
  private cred?: Credential;
  private wallet: Spend;
  private retries = 0;
  private quick = false;
  private recover(reason: Failure) {
    if (this.closed || !this.session.valid) return;
    console.warn(
      JSON.stringify({
        event: "translation_failure",
        code: this.state.code,
        reason,
        generation: this.session.assignment.generation,
      }),
    );
    if (conf.provider === "openai" && canReconnect(reason, this.quick, this.retries)) {
      this.state.retryReason = reason;
      void this.reconnect();
      return;
    }
    this.state.failure = reason;
    this.fail();
  }
  private async reconnect() {
    const attempt = ++this.retries;
    const token = ++this.epoch;
    this.streaming = false;
    this.cancel.abort();
    this.provider?.close();
    this.provider = undefined;
    this.q.clear();
    if (!this.source.closed) this.source.clearQueue();
    this.state = {
      ...this.state,
      reconnecting: true,
      reconnects: attempt,
      gaps: this.state.gaps + 1,
      queueMs: 0,
      state: this.state.state === "starting" ? "starting" : "degraded",
    };
    this.cancel = new AbortController();
    const signal = this.cancel.signal;
    await sleep(800 * 2 ** (attempt - 1) + Math.random() * 250);
    if (token !== this.epoch || signal.aborted || !this.session.valid || this.closed) return;
    try {
      this.provider = this.create();
      await this.provider.connect(signal);
      if (!signal.aborted && !this.closed) {
        this.streaming = true;
        this.state.reconnecting = false;
        this.state.state = "ready";
      }
    } catch (e) {
      if (signal.aborted || this.closed) return;
      this.recover(failure(e, "connection"));
    }
  }
  state: Channel;
  begun = performance.now();
  closed = false;
  constructor(
    code: Lang,
    private session: Session,
  ) {
    this.wallet = session.wallet;
    this.original = code === (session.assignment.spoken ?? "en");
    this.source = new AudioSource(24000, 1, this.original ? 40 : 120);
    this.track = LocalAudioTrack.createAudioTrack(
      this.original ? `original.${code}` : `translation.${code}`,
      this.source,
    );
    this.state = { code, state: "starting", samples: 0, gaps: 0, queueMs: 0 };
    if (!this.original) this.cred = session.credential;
  }
  get epochId() {
    return this.epoch;
  }
  private create(): TranslationProvider {
    const session = this.session,
      job = session.assignment,
      code = this.state.code,
      epoch = ++this.epoch;
    const valid = () => !this.closed && this.epoch === epoch && session.valid;
    const events: Events = {
      voiceIssue: (issue) => {
        if (valid()) this.state.lastVoiceIssue = issue;
      },
      played: (wait) => {
        if (valid()) this.healthWindow.played(wait);
      },
      gap: () => {
        if (valid()) {
          this.state.gaps++;
        }
      },
      audio: (pcm) => {
        if (!valid()) return;
        this.state.firstAudioMs ??= Math.round(performance.now() - this.begun);
        const before = this.q.gaps;
        this.q.add(pcm);
        this.state.gaps += this.q.gaps - before;
      },
      text: (event) => {
        if (valid() && session.deltas.length < 100) session.deltas.push(event);
      },
      fail: (reason) => {
        if (valid()) this.recover(reason);
      },
    };
    if (this.original) throw Error("Original audio cannot open a translation provider");
    if (conf.provider === "mock") return new Mock(code, events);
    if (!this.cred) throw Error("No credential");
    const destination = code;
    const selected = job.selections?.[destination];
    const recipe = job.recipes?.[destination];
    if (!selected || !recipe) throw Error("Missing settings");
    const quick = selected.mode === "quick";
    this.quick = quick;
    return new Enhanced(
      events,
      { ...this.cred },
      recipe,
      quick ? "cedar" : selected.voice,
      this.wallet,
      job.changedTarget === destination && job.interrupt,
      undefined,
      fetch,
      destination,
      quick,
      job.spoken,
    );
  }
  update(requested: boolean, reset = false) {
    if (this.original || this.closed || !this.state.sid || (this.demanded === requested && !reset))
      return;
    this.demanded = requested;
    this.epoch++;
    this.streaming = false;
    this.cancel.abort();
    this.provider?.close();
    this.provider = undefined;
    this.q = new OutputQueue();
    if (!this.source.closed) this.source.clearQueue();
    this.retries = 0;
    this.state = {
      code: this.state.code,
      sid: this.state.sid,
      state: "ready",
      samples: reset ? 0 : this.state.samples,
      gaps: this.state.gaps,
      queueMs: 0,
    };
    if (!requested) return;
    this.cancel = new AbortController();
    void this.startProvider(this.cancel.signal);
  }
  private async startProvider(signal: AbortSignal) {
    try {
      this.begun = performance.now();
      this.provider = this.create();
      await this.provider.connect(signal);
      if (!signal.aborted && this.session.valid && !this.closed) this.streaming = true;
    } catch (e) {
      if (!signal.aborted) this.recover(failure(e, "connection"));
    }
  }
  async begin() {
    try {
      const opts = new TrackPublishOptions({ source: TrackSource.SOURCE_MICROPHONE, dtx: false });
      const pub = await this.session.room.localParticipant?.publishTrack(this.track, opts);
      if (!pub?.sid || this.closed) throw Error("Publication failed");
      this.state.sid = pub.sid;
      if (this.original) return;
      // Publish a silent track for admission. Only joined listeners open a provider.
      this.state.state = "ready";
      let next = performance.now();
      while (!this.closed) {
        const pcm = this.q.take();
        this.state.queueMs = this.q.ms;
        if (pcm) await this.source.captureFrame(new AudioFrame(pcm, 24000, 1, 480));
        next = Math.max(next + 20, performance.now() + 5);
        await sleep(Math.max(1, next - performance.now()));
      }
    } catch (e) {
      this.state.failure ??= failure(e, "media");
      this.fail();
    }
  }
  // Keep the studio track private. Forward only authorized program frames,
  // without delaying other languages when the local media queue stalls.
  forward(frame: AudioFrame) {
    if (this.closed || !this.state.sid || !this.original) return;
    if (this.forwarding >= 2) {
      this.state.gaps++;
      return;
    }
    this.forwarding++;
    void this.source
      .captureFrame(frame)
      .then(() => {
        if (this.closed) return;
        this.state.firstAudioMs ??= Math.round(performance.now() - this.begun);
        this.state.state = "ready";
        this.state.samples += frame.data.length;
      })
      .catch(() => {
        if (!this.closed) this.recover("media");
      })
      .finally(() => {
        this.forwarding--;
      });
  }
  send(pcm: Int16Array) {
    if (this.closed || !this.streaming || !this.provider || this.state.reconnecting) return;
    try {
      this.provider.send(pcm);
      this.state.samples += pcm.length;
    } catch (e) {
      this.recover(failure(e, "media"));
    }
  }
  fail() {
    this.state.reconnecting = false;
    this.state.state = "failed";
    this.stop();
  }
  stop() {
    if (this.closed) return;
    this.closed = true;
    this.cred = undefined;
    this.streaming = false;
    this.cancel.abort();
    this.provider?.close();
    this.q.clear();
    if (!this.source.closed) this.source.clearQueue();
    void this.track.close(true).catch(() => {});
  }
}
class Session {
  room = new Room();
  cancel = new AbortController();
  last = 0;
  expires = 0;
  private input?: { track: RemoteTrack; abort: AbortController };
  outputs: Output[] = [];
  deltas: z.infer<typeof delta>[] = [];
  wallet: Spend;
  credential?: Credential;
  constructor(public assignment: Job) {
    this.wallet = new Spend(assignment.budget || Infinity);
    if (assignment.provider === "openai" && !originalOnly(assignment.languages, assignment.spoken))
      this.credential = trial.take(assignment.room);
  }
  get valid() {
    return !this.cancel.signal.aborted && performance.now() < this.expires;
  }
  get source() {
    return this.last !== 0 && performance.now() - this.last < 2500;
  }
  matches(pub: RemoteTrackPublication, p: RemoteParticipant) {
    return (
      p.identity === "source" &&
      pub.kind === TrackKind.KIND_AUDIO &&
      pub.source === TrackSource.SOURCE_MICROPHONE &&
      pub.sid === this.assignment.sid &&
      pub.name === "source.original"
    );
  }
  private detach() {
    this.input?.abort.abort();
    this.input = undefined;
  }
  replaceSource(sid: string) {
    if (!this.valid || this.assignment.sid === sid) return;
    this.detach();
    this.last = 0;
    this.assignment.sid = sid;
    for (const p of this.room.remoteParticipants.values()) {
      if (p.identity !== "source") continue;
      for (const pub of p.trackPublications.values()) {
        if (this.matches(pub, p)) pub.setSubscribed(true);
        else if (pub.subscribed) pub.setSubscribed(false);
      }
    }
  }
  async connect() {
    const subscribe = (pub: RemoteTrackPublication, p: RemoteParticipant) => {
      if (this.valid && this.matches(pub, p)) pub.setSubscribed(true);
    };
    this.room.on(RoomEvent.TrackPublished, subscribe);
    this.room.on(RoomEvent.TrackSubscribed, (t, pub, p) => {
      if (!this.valid || !this.matches(pub, p) || this.input?.track === t) return;
      this.detach();
      const abort = new AbortController();
      this.input = { track: t, abort };
      void this.listen(t, abort.signal)
        .catch(() => {
          if (!abort.signal.aborted) this.stop();
        })
        .finally(() => {
          if (this.input?.track === t) this.detach();
        });
    });
    this.room.on(RoomEvent.TrackUnsubscribed, (t) => {
      if (this.input?.track === t) this.detach();
    });
    this.room.on(RoomEvent.Disconnected, () => this.stop());
    try {
      await this.room.connect(conf.rtcURL, this.assignment.token, {
        autoSubscribe: false,
        dynacast: false,
      });
      if (!this.valid) {
        await this.room.disconnect();
        return;
      }
      for (const p of this.room.remoteParticipants.values())
        for (const pub of p.trackPublications.values()) subscribe(pub, p);
    } catch {
      console.warn('{"event":"rtc_connect_failed"}');
      this.stop();
    }
  }
  async listen(t: RemoteTrack, signal: AbortSignal) {
    const stream = new AudioStream(t, { sampleRate: 24000, numChannels: 1, frameSizeMs: 20 });
    const reader = stream.getReader(),
      framer = new Framer();
    signal.addEventListener("abort", () => void reader.cancel().catch(() => {}), {
      once: true,
    });
    while (this.valid && !signal.aborted) {
      const { done, value } = await reader.read();
      if (done || signal.aborted || !this.valid) break;
      if (value.sampleRate !== 24000 || value.channels !== 1) throw Error("Unexpected format");
      this.last = performance.now();
      if (!this.outputs.length) {
        for (const code of this.assignment.languages) {
          const output = new Output(code, this);
          this.outputs.push(output);
          void output.begin();
        }
      }
      for (const output of this.outputs)
        if (output.state.code === (this.assignment.spoken ?? "en")) output.forward(value);
      if (originalOnly(this.assignment.languages, this.assignment.spoken)) continue;
      framer.push(
        Buffer.from(value.data.buffer, value.data.byteOffset, value.data.byteLength),
        (pcm) => {
          for (const output of this.outputs) output.send(pcm);
        },
      );
    }
    // An individual source track can end before its replacement arrives.
    // The server still enforces the original input, lease and trial deadlines.
  }
  stop() {
    if (this.cancel.signal.aborted) return;
    this.cancel.abort();
    this.detach();
    for (const output of this.outputs) output.stop();
    this.credential = undefined;
    this.deltas = [];
    void this.room.disconnect().catch(() => {});
    console.log(
      JSON.stringify({
        event: "session_closed",
        generation: this.assignment.generation,
        channels: this.outputs.length,
      }),
    );
  }
}
let current: Session | undefined,
  exiting = false;
const watchdog = setInterval(() => {
  if (current && (!current.valid || (current.last !== 0 && performance.now() - current.last > 15000))) {
    current.stop();
    if (!originalOnly(current.assignment.languages, current.assignment.spoken)) trial.clear();
  }
}, 150);
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, () => {
    exiting = true;
    current?.stop();
  });
async function sync() {
  const at = performance.now();
  const ticket = trial.ticket;
  const response = await fetch("http://api:4001/sync", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(2000),
    body: JSON.stringify({
      worker,
      ticket,
      keyState: trial.state,
      usedMicros: current?.wallet.used,
      room: current?.assignment.room,
      generation: current?.assignment.generation,
      source: current?.source ?? false,
      sourceSid: current?.assignment.sid,
      sourceAge: current?.last ? Math.floor(performance.now() - current.last) : undefined,
      channels: current?.outputs.map((o) => o.report()) ?? [],
      deltas: current?.deltas.splice(0) ?? [],
    }),
  });
  if (!response.ok) throw Error("Sync failed");
  const payload = JSON.parse((await response.text()) || "null");
  if (ticket !== trial.ticket) return;
  if (payload?.clear === true) {
    trial.clear();
    current?.stop();
    current = undefined;
    writeFileSync("/tmp/lease", "");
    return;
  }
  const next = job.nullable().parse(payload);
  if (exiting) return;
  writeFileSync("/tmp/lease", "");
  if (
    !next ||
    next.provider !== conf.provider ||
    next.remaining < 5000 ||
    (next.provider === "openai" && !originalOnly(next.languages, next.spoken) && !trial.ticket)
  ) {
    if (current && !originalOnly(current.assignment.languages, current.assignment.spoken)) trial.clear();
    current?.stop();
    current = undefined;
    return;
  }
  const expires = at + Math.min(4000, next.remaining - 4000);
  if (next.room !== current?.assignment.room) {
    current?.stop();
    if (!next.token) return;
    current = new Session(next);
    current.expires = expires;
    void current.connect();
  } else if (!current.cancel.signal.aborted) {
    current.expires = expires;
    current.replaceSource(next.sid);
    const previous = current.assignment;
    const reset = next.generation > previous.generation;
    if (reset) {
      current.deltas = current.deltas.filter(
        (d) => previous.versions?.[d.code] === next.versions?.[d.code],
      );
      current.assignment = next;
    }
    for (const output of current.outputs) {
      const code = output.state.code;
      const changed = reset && (!next.versions || previous.versions?.[code] !== next.versions[code]);
      output.update(next.demand.includes(code), changed);
    }
  }
}
while (!exiting) {
  try {
    await sync();
  } catch {
    if (current && !current.valid) current.stop();
  }
  await sleep(current ? 300 : 700);
}
clearInterval(watchdog);
credentialSocket?.close();
await keyServer?.close();
trial.clear();
await sleep(400);
await dispose();
