import { expect, it } from "vitest";
import { HealthWindow } from "../../apps/translation-worker/health.ts";
import { speechRate } from "../../packages/audio/tempo.ts";
import { defaults, modelSettings } from "../../packages/contracts/models.ts";
import { allowedValues, factory, tuning, type Parameter } from "../../packages/contracts/tuning.ts";
import { Sentences } from "../../packages/providers/sentences.ts";

it("loads older model settings and offers every default", () => {
  expect(modelSettings.parse({ ...defaults, tuning: undefined }).tuning).toEqual(factory);
  for (const key of Object.keys(factory) as Parameter[])
    expect(allowedValues(key)).toContain(factory[key]);
  for (const change of [
    { speed: 151 },
    { softMs: 6501 },
    { maxMs: 6500 },
    { gapCount: 0 },
    { degradedMs: 8000 },
  ])
    expect(tuning.safeParse({ ...factory, ...change }).success).toBe(false);
});
it("can release a clause sooner while keeping the same transcript", () => {
  const s = new Sentences();
  s.add("He came down to live among us, to preach the good news, and to", "a", 0);
  expect(s.take(4700, 0)).toBeFalsy();
  expect(s.take(4700, 0, { ...factory, softMs: 4500 })).toBeTruthy();
});
it("can disable catch-up or increase its ceiling gradually", () => {
  expect(speechRate(10000, 5000, 100, { ...factory, maxPace: 100 })).toBe(100);
  expect(speechRate(10000, 10000, 112, { ...factory, maxPace: 120 })).toBe(116);
});
it("rates the same data with custom thresholds and still flags reconnects", () => {
  const h = new HealthWindow();
  const c = { code: "ru", state: "ready", firstAudioMs: 1, queueMs: 0, gaps: 1, samples: 1 } as const;
  const limits = { elevatedMs: 10000, degradedMs: 16000, gapCount: 2 };
  h.played(9500, 0);
  expect(h.assess(c, true, 0, limits).status).toBe("Healthy");
  expect(h.assess(c, true, 1, { ...limits, elevatedMs: 9500 }).status).toBe("Elevated delay");
  expect(h.assess({ ...c, reconnecting: true }, true, 2, limits).status).toBe("Degraded");
  expect(h.assess({ ...c, gaps: 2 }, true, 3, limits).status).toBe("Degraded");
});

import { sentenceTail } from "../../packages/audio/tempo.ts";
import { playbackFull } from "../../packages/providers/enhanced.ts";
import { presets, applyPreset, presetLabel } from "../../packages/contracts/presets.ts";
import { voiceModel } from "../../packages/contracts/models.ts";

it("keeps earlier custom settings unchanged when adding sentence pauses", () => {
  const { sentencePauseMs: _, ...old } = { ...factory, speed: 110 };
  expect(tuning.parse(old)).toEqual({ ...factory, speed: 110, sentencePauseMs: 0 });
  expect(tuning.safeParse({ ...old, sentencePauseMs: 410 }).success).toBe(false);
});
it("uses the requested Mini narration speeds, pauses and late phrase limits", () => {
  const mini = presets["gpt-realtime-2.1-mini"];
  expect(mini.find((p) => p.name === "Steady pace")?.audio).toMatchObject({
    speed: 130,
    sentencePauseMs: 200,
    skipMs: 20000,
  });
  expect(mini.find((p) => p.name === "Complete thoughts")?.audio).toMatchObject({
    speed: 125,
    sentencePauseMs: 200,
    skipMs: 26000,
  });
});
it("offers valid model-specific audio presets without changing health", () => {
  for (const model of voiceModel.options) {
    for (const preset of presets[model]) {
      const current = { ...factory, elevatedMs: 5500, degradedMs: 16500, gapCount: 3 };
      const applied = tuning.parse(applyPreset(current, preset));
      expect(applied).toMatchObject({ elevatedMs: 5500, degradedMs: 16500, gapCount: 3 });
      expect(presetLabel(model, applied)).toBe(preset.name);
      expect(presetLabel(model, { ...applied, speed: 101 })).toBe("Custom");
      expect(presetLabel(model, current)).toBe("Default");
      for (const other of voiceModel.options)
        if (other !== model) expect(presetLabel(other, applied)).toBe("Custom");
    }
  }
});
it("tops up trailing silence once and backs off near the late limit or under queue pressure", () => {
  const setting = { ...factory, sentencePauseMs: 200 };
  const voice = Buffer.alloc(4800, 5);
  const audio = Buffer.concat([voice, Buffer.alloc(4800)]);
  const out = sentenceTail(audio, setting, 1000, 0);
  expect(out.length).toBe(voice.length + 200 * 48);
  expect(out.subarray(0, audio.length)).toEqual(audio);
  expect(sentenceTail(out, setting, 1000, 0)).toBe(out);
  expect(sentenceTail(audio, setting, 9000, 0)).toBe(audio);
  expect(sentenceTail(audio, setting, 1000, 5000)).toBe(audio);
  expect(sentenceTail(audio, factory, 1000, 0)).toBe(audio);
});
it("allows short phrases within a longer late budget and bounds the extension", () => {
  expect(playbackFull(12, 5000, 1000, 12000)).toBe(true);
  expect(playbackFull(12, 5000, 1000, 24000)).toBe(false);
  expect(playbackFull(12, 33000, 2000, 24000)).toBe(true);
  expect(playbackFull(24, 5000, 1000, 30000)).toBe(true);
});
