import { healthLimits } from "./tuning";
import { mode, voice, recipe, selection, target } from "./worship";
import { keyState } from "./key";
import { z } from "zod";
import { language, type Lang } from "./languages";
export { languages, language, spokenName, preparedPair, type Lang } from "./languages";
// The original track bypasses translation and metering in every language.
export function translations(items: readonly Lang[], spoken: Lang = "en") {
  return items.filter((code) => code !== spoken);
}
export function originalOnly(items: readonly Lang[], spoken: Lang = "en") {
  return items.length === 1 && items[0] === spoken;
}
const list = z
  .array(language)
  .min(1)
  .max(language.options.length)
  .refine((a) => new Set(a).size === a.length);
export const trialLimits = z
  .object({
    shortTrial: z.boolean(),
    minutes: z.int().min(1).max(120),
    budget: z.number().min(0.05).max(15).multipleOf(0.01),
  })
  .strict();
export const prefs = z
  .object({
    name: z.string().trim().min(1).max(55),
    serviceTitle: z.string().trim().min(1).max(70).optional(),
    spoken: language.optional(),
    outputs: z
      .array(language)
      .max(language.options.length - 1)
      .optional(),
    enabled: list.refine((items) => !items.includes("en")),
    englishExternal: z.boolean().optional(),
    maxChannels: z.int().min(1).max(3),
    ...trialLimits.shape,
    shortTrial: z.boolean().default(false),
  })
  .strict()
  .refine(
    (s) =>
      !s.outputs ||
      (!s.outputs.includes(s.spoken ?? "en") && new Set(s.outputs).size === s.outputs.length),
    { message: "Choose different spoken and translated languages." },
  );
export type Settings = z.infer<typeof prefs>;
export function outputOptions(settings: Settings, live: boolean): Lang[] {
  return translations(settings.outputs ?? (live ? target.options : settings.enabled), settings.spoken);
}
export const defaults: Settings = {
  name: "Crosslink Translator",
  enabled: ["ru", "es", "fr", "pt"],
  maxChannels: 3,
  shortTrial: false,
  minutes: 120,
  budget: 15,
};
// Only saved Admin settings decide the limits. A client echoes them to confirm the estimate it saw.
export function liveLimits(settings: Settings) {
  return { shortTrial: false, minutes: settings.minutes, budget: settings.budget };
}
export function limitsMatch(settings: Settings, confirmed?: z.infer<typeof trialLimits>) {
  return !!confirmed && !confirmed.shortTrial && confirmed.minutes === settings.minutes;
}
export const start = z
  .object({
    title: z.string().trim().min(1).max(70),
    languages: list,
    spoken: language.optional(),
    confirmed: z.literal(true),
    englishExternal: z.boolean().optional(),
    limits: trialLimits.optional(),
    selection: selection.optional(),
    selections: z.partialRecord(language, selection).optional(),
    input: z.enum(["test", "device", "file"]),
  })
  .strict();
export const status = z.enum(["starting", "live", "paused", "ended"]);
export const failure = z.enum([
  "access",
  "limit",
  "connection",
  "configuration",
  "protocol",
  "overflow",
  "backlog",
  "media",
  "narration",
  "transcription",
  "translation",
  "budget",
]);
export type Failure = z.infer<typeof failure>;
import { modelSettings } from "./models";
const counter = z.int().nonnegative();
export const phraseStats = z.object({
  translation: counter.default(0),
  voiceTime: counter.default(0),
  played: counter,
  wait: counter,
  buffer: counter,
  worst: counter,
});
export const levels = ["Idle", "Waiting", "Healthy", "Elevated delay", "Degraded", "Failed"] as const;
export const assessment = z.object({
  status: z.enum(levels),
  gaps: counter,
  played: counter,
  average: z.number().nonnegative().optional(),
});
export type Assessment = z.infer<typeof assessment>;
export const voiceIssue = z.enum([
  "timeout",
  "incomplete",
  "filtered",
  "cancelled",
  "failed",
  "missing audio",
  "missing transcript",
  "verification mismatch",
]);
export type VoiceIssue = z.infer<typeof voiceIssue>;
export const health = z.object({
  lastVoiceIssue: voiceIssue.optional(),
  assessment: assessment.optional(),
  timing: phraseStats.optional(),
  epoch: counter.optional(),
  retryReason: failure.optional(),
  failure: failure.optional(),
  code: language,
  state: z.enum(["starting", "ready", "failed", "degraded"]),
  sid: z.string().max(90).optional(),
  queueMs: z.int().min(0).max(5000),
  speechMs: z.int().nonnegative().optional(),
  pendingPhrases: z.int().nonnegative().optional(),
  late: z.int().nonnegative().optional(),
  rejected: z.int().nonnegative().optional(),
  reconnecting: z.boolean().optional(),
  reconnects: z.int().nonnegative().optional(),
  phraseWaitMs: z.int().nonnegative().optional(),
  pace: z.int().min(100).max(130).optional(),
  gaps: z.int().nonnegative(),
  samples: z.int().nonnegative(),
  firstAudioMs: z.int().nonnegative().optional(),
});
export type Channel = z.infer<typeof health>;
export const connectionEvent = z.object({
  at: z.number(),
  kind: z.enum([
    "check_late",
    "check_network",
    "check_timeout",
    "check_http",
    "media_resumed",
    "source_lost",
    "source_back",
    "source_replaced",
    "provider_retry",
    "provider_back",
    "audio_gap",
    "quick",
    "enhanced",
    "reading_reset",
    "channel_failed",
    "speech_delay",
    "speech_restored",
    "phrase_rejected",
    "phrase_late",
  ]),
  code: language.optional(),
  failure: failure.optional(),
  duration: z.int().min(0).optional(),
});
export type ConnectionEvent = z.infer<typeof connectionEvent>;
export const heartbeat = z
  .object({
    sid: z.string().min(1).max(90),
    missed: z.enum(["network", "timeout", "http"]).optional(),
    media: z.boolean().optional(),
    duration: z.int().nonnegative().max(60000).optional(),
  })
  .strict();
const versions = z.record(z.string(), z.int().positive()).optional();
export const channelStats = phraseStats.extend({
  lastVoiceIssue: voiceIssue.optional(),
  lastHealth: assessment.optional(),
  worstHealth: z.enum(levels).optional(),
  peak: counter,
  speech: counter,
  pending: counter,
  gaps: counter,
  retries: counter,
  late: counter,
  rejected: counter,
  first: counter.optional(),
  failure: failure.optional(),
  mode: mode.optional(),
  voice: voice.optional(),
  switched: z.boolean().optional(),
});
export const performanceStats = z.object({
  healthLimits: healthLimits.optional(),
  peak: counter,
  models: modelSettings.optional(),
  channels: z.partialRecord(language, channelStats),
});
export type ChannelStats = z.infer<typeof channelStats>;
export const service = z.object({
  spoken: language.optional(),
  performance: performanceStats.optional(),
  versions,
  events: z.array(connectionEvent).max(40).optional(),
  sourceLost: z.boolean().optional(),
  selection: selection.optional(),
  selections: z.partialRecord(language, selection).optional(),
  meterRate: z.int().nonnegative().optional(),
  priorCost: z.int().nonnegative().optional(),
  changedAt: z.int().nonnegative().optional(),
  interrupted: z.boolean().optional(),
  changedTarget: language.optional(),
  trialId: z.uuid().optional(),
  englishExternal: z.boolean().optional(),
  id: z.uuid(),
  owner: z.uuid(),
  key: z.uuid(),
  room: z.uuid(),
  generation: z.int().positive(),
  title: z.string(),
  languages: list,
  state: status,
  input: z.enum(["test", "device", "file"]),
  created: z.number(),
  deadline: z.number(),
  heartbeat: z.number(),
  lastAudio: z.number(),
  activeSince: z.number(),
  used: z.number(),
  rate: z.int().nonnegative(),
  budget: z.int().nonnegative(),
  sourceSid: z.string(),
  worker: z.string(),
  lease: z.number(),
  channels: z.array(health),
  reason: z.string(),
  provider: z.enum(["mock", "openai"]),
});
export type Service = z.infer<typeof service>;
export const delta = z.object({
  code: language,
  text: z.string().min(1).max(4096),
  eventId: z.string().max(150).optional(),
  elapsed: z.int().nonnegative().optional(),
  reference: z.string().max(120).optional(),
  uncertain: z.boolean().optional(),
  final: z.boolean().optional(),
});
export const report = z.object({
  usedMicros: z.int().nonnegative().optional(),
  ticket: z.uuid().optional(),
  keyState: keyState.optional(),
  worker: z.uuid(),
  generation: z.int().positive().optional(),
  room: z.uuid().optional(),
  channels: z.array(health).max(language.options.length),
  source: z.boolean(),
  sourceSid: z.string().optional(),
  sourceAge: z.int().nonnegative().optional(),
  deltas: z.array(delta).max(100),
});
export const job = z.object({
  spoken: language.optional(),
  healthLimits: healthLimits.optional(),
  versions,
  demand: z.array(language),
  selections: z.partialRecord(language, selection).optional(),
  recipes: z.partialRecord(language, recipe).optional(),
  mode: mode.optional(),
  voice: voice.optional(),
  recipe: recipe.optional(),
  interrupt: z.boolean().optional(),
  changedTarget: language.optional(),
  room: z.uuid(),
  generation: z.int(),
  languages: list,
  provider: z.enum(["mock", "openai"]),
  sid: z.string(),
  token: z.string(),
  remaining: z.number(),
  budget: z.int().nonnegative().max(15000000),
});
export type Job = z.infer<typeof job>;
export const caption = z.object({
  version: z.literal(1),
  generation: z.int(),
  sequence: z.int(),
  segmentId: z.int(),
  language,
  text: z.string().max(320),
  status: z.enum(["partial", "final"]),
  serverTimeMs: z.number(),
  providerElapsedMs: z.number().optional(),
  reference: z.string().max(120).optional(),
});
export type Caption = z.infer<typeof caption>;
export const view = z.object({
  spoken: language.optional(),
  versions,
  joinUrl: z.string().optional(),
  lanAudio: z.boolean().optional(),
  englishExternal: z.boolean().optional(),
  name: z.string(),
  provider: z.enum(["mock", "openai"]),
  worker: z.boolean(),
  title: z.string(),
  state: z.enum(["idle", "starting", "live", "paused", "ended"]),
  languages: z.array(language),
  generation: z.number(),
  ready: z.array(language),
  epoch: z.string(),
  staff: z
    .object({
      settings: prefs,
      id: z.string(),
      admin: z.boolean(),
      trialReady: z.boolean(),
      sourceLost: z.boolean().optional(),
      selection: selection.optional(),
      selections: z.partialRecord(language, selection).optional(),
      uncertain: z.boolean().optional(),
      readingCode: language.optional(),
      reading: z.string().optional(),
      keyState: keyState.default("empty"),
      healthLimits: healthLimits.optional(),
      channels: z.array(health),
      created: z.number(),
      listeners: z.number(),
      counts: z.record(z.string(), z.int().nonnegative()).optional(),
      elapsed: z.number(),
      remainingMs: z.number().nonnegative(),
      estimated: z.number(),
      reason: z.string(),
      rate: z.number(),
      input: z.string(),
      owner: z.boolean(),
      budget: z.number(),
    })
    .optional(),
});
export type View = z.infer<typeof view>;
export const grant = z.object({
  lanAudio: z.boolean().optional(),
  token: z.string(),
  url: z.string(),
  sid: z.string(),
  epoch: z.string(),
});
export function usage(timeMs: number, channels: number, rate: number) {
  return Math.ceil((Math.max(0, timeMs) * channels * rate) / 60000);
}
export function reduceCaption(data: Caption[], next: Caption) {
  const last = data.at(-1);
  if (
    last &&
    (next.generation !== last.generation ||
      next.language !== last.language ||
      next.sequence <= last.sequence)
  )
    return data;
  return [
    ...data.filter((s) => s.segmentId !== next.segmentId && next.serverTimeMs - s.serverTimeMs < 120000),
    next,
  ].slice(-30);
}

export function estimated(s: Service, at: number) {
  return (
    (s.priorCost ?? 0) +
    usage(
      Math.max(0, at - (s.changedAt ?? 0)),
      1,
      s.meterRate ?? translations(s.languages, s.spoken).length * s.rate,
    )
  );
}
