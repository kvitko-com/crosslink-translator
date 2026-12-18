import { factory } from "../../packages/contracts/tuning.ts";
import {
  type Service,
  levels,
  type ConnectionEvent,
  type Channel,
  estimated,
  translations,
} from "../../packages/contracts/index.ts";
export const active = (s: Service) => s.state === "starting" || s.state === "live";
export function elapsed(s: Service, now: number) {
  return s.used + (s.activeSince ? Math.max(0, now - s.activeSince) : 0);
}
export function remaining(s: Service, now: number) {
  const rate = s.meterRate ?? s.rate * translations(s.languages, s.spoken).length;
  if (!s.budget || !rate) return s.deadline - now;
  return Math.min(
    s.deadline - now,
    Math.floor(((s.budget - (s.priorCost ?? 0)) * 60000) / rate) - elapsed(s, now) + (s.changedAt ?? 0),
  );
}
export function cost(s: Service, now: number) {
  return estimated(s, elapsed(s, now));
}
export function guard(s: Service, now: number) {
  if (s.state === "ended") return;
  if (s.deadline - now <= 5000) return "Time limit reached";
  if (remaining(s, now) <= 5000) return "Estimated spending limit reached";
  if (!active(s)) return;
  if (now - s.heartbeat > 20000) return "Broadcaster disconnected";
  if (now - s.lastAudio > 15000) return "Audio input disconnected";
  if (s.worker && now > s.lease) return "Worker disconnected";
}
export function close(s: Service, pause: boolean, reason: string, now: number) {
  s.used = elapsed(s, now);
  s.activeSince = 0;
  s.state = pause ? "paused" : "ended";
  s.lease = 0;
  s.worker = "";
  s.channels = [];
  s.sourceSid = "";
  s.reason = reason;
}

// Store only transitions. Never persist browser messages, room tokens, transcripts or audio.
export function note(
  s: Service,
  kind: ConnectionEvent["kind"],
  at: number,
  duration?: number,
  code?: Channel["code"],
  failure?: Channel["failure"],
) {
  s.events = [...(s.events ?? []), { kind, at, duration, code, failure }].slice(-40);
}
export function observe(
  s: Service,
  now: number,
  source: boolean,
  age: number | undefined,
  channels: Channel[],
) {
  if (source) {
    if (s.sourceLost) note(s, "source_back", now, now - s.lastAudio);
    s.sourceLost = false;
    s.lastAudio = Math.max(s.lastAudio, now - (age ?? 0));
  } else if (!s.sourceLost && s.channels.some((c) => c.sid) && now - s.lastAudio >= 2500) {
    s.sourceLost = true;
    note(s, "source_lost", now);
  }
  for (const channel of channels) {
    const last = s.channels.find((c) => c.code === channel.code);
    if (channel.failure && last?.failure !== channel.failure)
      note(s, "channel_failed", now, undefined, channel.code, channel.failure);
    if (!last) continue;
    const retry = (channel.reconnects ?? 0) > (last.reconnects ?? 0);
    if (retry) note(s, "provider_retry", now, undefined, channel.code, channel.retryReason);
    if ((retry || last.reconnecting) && !channel.reconnecting && channel.state !== "failed")
      note(s, "provider_back", now, undefined, channel.code);
    if (!retry && channel.gaps > last.gaps) note(s, "audio_gap", now, undefined, channel.code);
  }
  s.channels = channels;
}

export function setDemandRate(s: Service, now: number, rate: number) {
  if (s.meterRate === rate) return;
  s.priorCost = cost(s, now);
  s.changedAt = elapsed(s, now);
  s.meterRate = rate;
}

// Compare cumulative worker counters only within the same track/provider lifetime.
export function measure(s: Service, channels: Channel[], counts: Record<string, number>, now: number) {
  const perf = s.performance;
  if (!perf) return;
  perf.peak = Math.max(
    perf.peak,
    Object.values(counts).reduce((a, b) => a + b, 0),
  );
  for (const code of s.languages) {
    perf.channels[code] ??= {
      peak: 0,
      translation: 0,
      voiceTime: 0,
      played: 0,
      wait: 0,
      worst: 0,
      buffer: 0,
      pending: 0,
      speech: 0,
      gaps: 0,
      retries: 0,
      late: 0,
      rejected: 0,
    };
    const row = perf.channels[code];
    row.peak = Math.max(row.peak, counts[code] ?? 0);
    const pick = s.selections?.[code as keyof NonNullable<Service["selections"]>];
    if (pick) {
      if (row.mode && row.mode !== pick.mode) row.switched = true;
      row.mode = pick.mode;
      row.voice = pick.mode === "quick" ? "cedar" : pick.voice;
    }
    const c = channels.find((x) => x.code === code);
    if (!c) continue;
    if (c.assessment) {
      row.lastHealth = c.assessment;
      if (!row.worstHealth || levels.indexOf(c.assessment.status) > levels.indexOf(row.worstHealth))
        row.worstHealth = c.assessment.status;
    }
    const last = s.channels.find((x) => x.code === code && x.sid === c.sid);
    const prev = last?.epoch === c.epoch ? last : undefined;
    const diff = (n = 0, old = 0) => Math.max(0, n - old);
    row.gaps += diff(c.gaps, last?.gaps);
    row.retries += diff(c.reconnects, last?.reconnects);
    row.pending = Math.max(row.pending, c.pendingPhrases ?? 0);
    row.speech = Math.max(row.speech, c.speechMs ?? 0);
    row.first ??= c.firstAudioMs;
    if (c.lastVoiceIssue) row.lastVoiceIssue = c.lastVoiceIssue;
    if (c.failure) row.failure = c.failure;
    for (const k of ["late", "rejected"] as const) {
      const added = diff(c[k], prev?.[k]);
      row[k] += added;
      if (added) note(s, k === "late" ? "phrase_late" : "phrase_rejected", now, undefined, code);
    }
    if (c.timing) {
      for (const k of ["wait", "buffer", "played", "translation", "voiceTime"] as const)
        row[k] += diff(c.timing[k], prev?.timing?.[k]);
      row.worst = Math.max(row.worst, c.timing.worst);
      const lag = c.phraseWaitMs ?? 0;
      const threshold = perf.healthLimits?.elevatedMs ?? factory.elevatedMs;
      const delayed = lag >= threshold;
      const wasDelayed = (prev?.phraseWaitMs ?? 0) >= threshold;
      if (c.timing.played > (prev?.timing?.played ?? 0) && delayed !== wasDelayed)
        note(s, delayed ? "speech_delay" : "speech_restored", now, lag, code);
    }
  }
}
