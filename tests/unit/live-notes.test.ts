import { it, expect } from "vitest";
import { speechRate, tempo, trimEdges } from "../../packages/audio/tempo.ts";
import { NotesIndex } from "../../packages/sermon/context.ts";
import { documentTitle, findReadings } from "../../packages/contracts/notes.ts";
import { lookup } from "../../packages/sermon/bible.ts";
import { plan } from "../../packages/contracts/worship.ts";
it("speeds up only backlogged Russian output and settles at normal pace", () => {
  expect(speechRate(700, 0)).toBe(100);
  let rate = 100;
  for (let i = 0; i < 6; i++) rate = speechRate(7000, 5000, rate);
  expect(rate).toBe(112);
  expect(speechRate(9000, 0, rate)).toBe(100);
  expect(speechRate(9000, 950, rate)).toBe(100);
  expect(speechRate(9000, 5000, 100)).toBe(104);
  for (let i = 0; i < 6; i++) rate = speechRate(1200, 150, rate);
  expect(rate).toBe(100);
});
it("shortens speech without changing pitch or modifying the input samples", () => {
  const samples = Buffer.alloc(2 * 24000 * 2);
  for (let i = 0; i < 48000; i++)
    samples.writeInt16LE(Math.round(12000 * Math.sin((2 * Math.PI * 197 * i) / 24000)), 2 * i);
  const original = Buffer.from(samples);
  expect(tempo(samples, 100)).toBe(samples);
  for (const rate of [105, 115, 125, 130]) {
    const result = tempo(samples, rate);
    expect(result.length).toBe(Math.round(48000 / (rate / 100)) * 2);
    let rising = 0;
    for (let i = 2; i < result.length; i += 2)
      if (result.readInt16LE(i - 2) < 0 && result.readInt16LE(i) >= 0) rising++;
    expect(Math.abs((48000 * rising) / result.length - 197)).toBeLessThan(2);
  }
  expect(samples).toEqual(original);
  const padded = Buffer.concat([Buffer.alloc(12000), samples, Buffer.alloc(12000)]);
  const trimmed = trimEdges(padded);
  expect(trimmed.length).toBeLessThan(padded.length);
  expect(trimmed.length).toBeGreaterThan(samples.length);
});
it("derives title and date from a manuscript and picks mixed references without duplicates", () => {
  expect(documentTitle("20261213 Jesus Came to Rescue.docx")).toEqual({
    date: "2026-12-13",
    title: "Jesus Came to Rescue",
  });
  expect(documentTitle("2026-02-31 Test.docx").date).toBeUndefined();
  const refs = findReadings(
    "Psalm 23:1–3 (NASB 1995)\nJohn 3:16 ESV, John 3:16. First Samuel 2:1 and James 1:2",
    "NASB 1995",
  );
  expect(refs.map((r) => r.edition)).toEqual(["NASB 1995", "ESV", "NASB 1995", "NASB 1995"]);
  expect(refs.map((r) => lookup(r.ref).reference)).toEqual([
    "Псалом 22:1–3",
    "Иоанна 3:16",
    "1-я Царств 2:1",
    "Иакова 1:2",
  ]);
});
it("retrieves rare terms deep in a long manuscript and keeps excerpts bounded", () => {
  const outline =
    "Rescue\n" +
    "Brothers and sisters we gather here each Sunday. ".repeat(1200) +
    "\nBoaz and Ruth at Bethlehem. Kinsman redeemer.";
  const sermon = plan.parse({
    title: "Rescue",
    date: "2026-12-13",
    edition: "ESV",
    outline,
    names: "",
    terms: "",
    passages: [],
  });
  const context = new NotesIndex(sermon.outline);
  const hit = context.excerpt("Do we remember who Boaz was?");
  expect(hit).toContain("Kinsman redeemer");
  expect(hit.length).toBeLessThanOrEqual(640);
  expect(context.excerpt("A different subject")).not.toContain("Boaz");
});
