import { expect, it } from "vitest";
import {
  prefs,
  estimated,
  report,
  translations,
  outputOptions,
  originalOnly,
  defaults,
  liveLimits,
  limitsMatch,
  service,
  job,
} from "../../packages/contracts/index.ts";
import { Spend } from "../../packages/providers/enhanced.ts";
import { guard, remaining } from "../../apps/api/lifecycle.ts";
import { randomUUID } from "node:crypto";

it("uses one Admin duration even for legacy installations", () => {
  const settings = prefs.parse({ ...defaults, shortTrial: true });
  expect(liveLimits(settings).minutes).toBe(120);
  expect(liveLimits(settings).shortTrial).toBe(false);
  expect(limitsMatch(settings)).toBe(false);
  expect(limitsMatch(settings, liveLimits({ ...settings, minutes: 60 }))).toBe(false);
  expect(limitsMatch(settings, liveLimits(settings))).toBe(true);
  expect(prefs.safeParse({ ...settings, minutes: 121 }).success).toBe(false);
  expect(job.shape.budget.safeParse(0).success).toBe(true);
});
it("keeps the same worker allowance across the old dollar cutoff and enforces the new amount", () => {
  const extended = new Spend(12000000);
  extended.reserve(1000000);
  extended.reserve(10000000);
  expect(extended.remaining).toBe(965000);
  expect(() => extended.reserve(970000)).toThrow("budget");
  expect(() => new Spend().reserve(1000000)).toThrow("budget");
});
it("allows a 56-minute sermon in an extended trial and still stops at its own deadline or budget", () => {
  const start = 1000,
    now = start + 56 * 60000;
  const settings = liveLimits({ ...defaults, shortTrial: false, budget: 12, minutes: 65 });
  const s = service.parse({
    id: randomUUID(),
    owner: randomUUID(),
    room: randomUUID(),
    key: randomUUID(),
    title: "Full test",
    languages: ["ru"],
    state: "live",
    generation: 1,
    input: "file",
    created: start,
    activeSince: start,
    deadline: start + settings.minutes * 60000,
    heartbeat: now,
    lastAudio: now,
    used: 0,
    rate: 180000,
    budget: settings.budget * 1e6,
    worker: "worker",
    lease: now + 6000,
    sourceSid: "source",
    channels: [],
    reason: "",
    provider: "openai",
  });
  expect(estimated({ ...s, languages: ["en"] }, now)).toBe(0);
  expect(estimated({ ...s, languages: ["en", "ru"] }, now)).toBe(estimated(s, now));
  expect(guard(s, now)).toBeUndefined();
  expect(remaining(s, now)).toBe(9 * 60000);
  expect(guard(s, now + 6100)).toMatch(/Worker/);
  expect(guard(s, s.deadline - 5000)).toMatch(/Time limit/);
  expect(guard({ ...s, budget: 10000000 }, now)).toMatch(/spending/);
  expect(remaining({ ...s, budget: 0, languages: ["ru", "es", "uk"] }, now)).toBe(9 * 60000);
});

it("allows English beside all three translations without a fourth translation slot", () => {
  const channels = ["en", "ru", "es", "uk"].map((code) => ({
    code,
    state: "ready",
    queueMs: 0,
    gaps: 0,
    samples: 0,
  }));
  const parsed = report.shape.channels.parse(channels);
  expect(translations(parsed.map((c) => c.code))).toEqual(["ru", "es", "uk"]);
  expect(prefs.safeParse({ ...defaults, enabled: ["en"] }).success).toBe(false);
});

it("separates the original track from translations including English", () => {
  expect(outputOptions(defaults, true)).toEqual(["ru", "es", "uk"]);
  const custom = prefs.parse({ ...defaults, spoken: "ru", outputs: ["en", "es", "fr", "de"] });
  expect(outputOptions(custom, true)).toEqual(["en", "es", "fr", "de"]);
  expect(originalOnly(["ru"], "ru")).toBe(true);
  expect(originalOnly(["en"], "ru")).toBe(false);
  expect(translations(["en", "ru", "de"], "ru")).toEqual(["en", "de"]);
  for (const outputs of [["ru"], ["de", "de"], ["xx"]])
    expect(prefs.safeParse({ ...custom, outputs }).success).toBe(false);
});
