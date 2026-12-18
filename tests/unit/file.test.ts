import { it, expect, vi } from "vitest";
import { parseStart, clock } from "../../apps/web/app/file-time.ts";
import { Trial } from "../../apps/translation-worker/credentials.ts";
import { start } from "../../packages/contracts/index.ts";
it("accepts file input without filenames, paths or media data", () => {
  const body = { input: "file", languages: ["ru"], title: "Test", confirmed: true };
  expect(start.parse(body)).toEqual(body);
  expect(start.safeParse({ ...body, filename: "local.wav" }).success).toBe(false);
});
it("parses valid offsets and rejects ambiguous or invalid times", () => {
  expect(parseStart("25:00")).toBe(1500);
  expect(parseStart("01:25:01")).toBe(5101);
  expect(clock(1500.1)).toBe("25:00");
  expect(clock(5101)).toBe("01:25:01");
  for (const bad of ["25", "12:60", "AB:CD", "1:67:00", "-5:03"]) expect(parseStart(bad)).toBeNull();
});
const sample = JSON.stringify({ type: "arm", key: ["sk", "x".repeat(20)].join("-"), safety: "test" });
it("consumes a single credential and rejects reuse or replacement during a trial", () => {
  const trial = new Trial();
  expect(trial.handle("invalid")).not.toBe("OK");
  expect(trial.ticket).toBeUndefined();
  expect(trial.handle(sample)).toBe("OK");
  const ticket = trial.ticket;
  expect(ticket).toBeTruthy();
  expect(trial.take("one").safety).toBe("test");
  expect(() => trial.take("two")).toThrow();
  expect(trial.handle(sample)).not.toBe("OK");
  trial.clear();
  expect(trial.ticket).toBeUndefined();
  expect(() => trial.take("three")).toThrow();
});
it("expires unused credentials after 15 minutes", () => {
  vi.useFakeTimers();
  try {
    const trial = new Trial();
    trial.handle(sample);
    vi.advanceTimersByTime(900000);
    expect(trial.ticket).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
