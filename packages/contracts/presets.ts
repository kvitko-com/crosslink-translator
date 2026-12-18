import type { VoiceModel } from "./models";
import { factory, healthSettings, type Tuning, type HealthLimits } from "./tuning.ts";

type AudioSettings = Omit<Tuning, keyof HealthLimits>;
type Preset = { name: string; description: string; audio: AudioSettings };
const common = {
  maxChars: 180,
  silenceMs: 700,
  punctuationMs: 240,
  primeMs: 800,
  reserveMs: 1500,
  catchUpMs: 3000,
};
export const presets: Record<VoiceModel, Preset[]> = {
  "gpt-realtime-2.1-mini": [
    {
      name: "Natural cadence",
      description: "Give thoughts room to finish with a brief pause between sentences.",
      audio: {
        ...common,
        speed: 118,
        softMs: 8500,
        maxMs: 13500,
        skipMs: 24000,
        maxPace: 112,
        retryMs: 6000,
        sentencePauseMs: 180,
      },
    },
    {
      name: "Complete thoughts",
      description: "Wait longer for sentence endings. Allow more time for retries and queued speech.",
      audio: {
        ...common,
        speed: 125,
        softMs: 10000,
        maxMs: 15000,
        skipMs: 26000,
        maxPace: 112,
        retryMs: 7200,
        sentencePauseMs: 200,
        catchUpMs: 3500,
      },
    },
    {
      name: "Steady pace",
      description: "For faster passages. Release clauses sooner and use a little more catch-up.",
      audio: {
        ...common,
        speed: 130,
        softMs: 7500,
        maxMs: 12500,
        skipMs: 20000,
        maxPace: 112,
        retryMs: 5600,
        sentencePauseMs: 200,
        catchUpMs: 2250,
        reserveMs: 1000,
        silenceMs: 600,
      },
    },
  ],
  "gpt-realtime-2.1": [
    {
      name: "Measured delivery",
      description: "Keep longer sentences together with extra time for narration and playback.",
      audio: {
        ...common,
        speed: 119,
        softMs: 9500,
        maxMs: 14500,
        skipMs: 26000,
        maxPace: 112,
        retryMs: 7400,
        sentencePauseMs: 180,
        primeMs: 1000,
      },
    },
    {
      name: "Reflective reading",
      description: "For Scripture and slower passages. Allow longer pauses and the most delay.",
      audio: {
        ...common,
        speed: 115,
        softMs: 10000,
        maxMs: 15000,
        skipMs: 30000,
        maxPace: 111,
        retryMs: 8000,
        sentencePauseMs: 240,
        primeMs: 1000,
        catchUpMs: 4000,
        reserveMs: 1750,
      },
    },
  ],
};
export function applyPreset(values: Tuning, preset: Preset): Tuning {
  return { ...preset.audio, ...healthSettings(values) };
}
export function audioMatches(values: Tuning, audio: AudioSettings) {
  return (Object.keys(audio) as (keyof AudioSettings)[]).every((k) => values[k] === audio[k]);
}
export function presetLabel(model: VoiceModel, values: Tuning) {
  const match = presets[model].find((p) => audioMatches(values, p.audio));
  if (match) return match.name;
  return audioMatches(values, { ...factory, ...healthSettings(values) }) ? "Default" : "Custom";
}
