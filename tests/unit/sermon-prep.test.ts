import { findReadings, manuscriptTitle } from "../../packages/contracts/notes.ts";
import { expect, test, vi } from "vitest";
import { analyze, forLanguage } from "../../packages/sermon/analysis.ts";
import { lookup, seedFor } from "../../packages/sermon/bible.ts";
import { indexEnglish } from "../../packages/sermon/english.ts";
import { mergeReview, reviewQueue, estimateReview } from "../../packages/contracts/analysis.ts";
import { plan } from "../../packages/contracts/worship.ts";
import { reviewSermon } from "../../packages/providers/sermon-review.ts";

const profiles = { ru: seedFor("ru"), es: seedFor("es"), uk: seedFor("uk") };
const text =
  "Bible version: Sample Edition\nPastor Merritt says in a nutshell, consider grace. John 3:16 and Psalm 23:1 (ESV).";
test("local preparation uses registered labels and keeps uncertain editions open", () => {
  const result = analyze(text, "Auto", profiles, ["Sample Edition"]);
  expect(result.references.map((p) => p.edition)).toEqual(["Sample Edition", "ESV"]);
  expect(result.names).toContain("Merritt");
  expect(result.review.known.map((t) => t.toLowerCase())).toContain("grace");
  expect(result.review.findings.some((f) => f.kind === "Idiom")).toBe(true);
  expect(analyze("John 3:16", "Auto", profiles).references[0].edition).toBe("Auto");
  expect(analyze("John 999:99", "Auto", profiles).references).toHaveLength(0);
  expect(analyze(text, "KJV", profiles).references.map((p) => p.edition)).toEqual(["KJV", "ESV"]);
});
test("only approved terms reach the selected channel and old records still work", () => {
  const review = analyze(text, "Auto", profiles).review;
  review.findings = [
    {
      source: "in a nutshell",
      kind: "Idiom",
      reason: "Check",
      wording: { es: "en resumen", ru: "вкратце", uk: "стисло" },
      decision: { es: "accepted", ru: "ignored" },
    },
  ];
  const old = plan.parse({
    title: "Test",
    date: "2026-12-16",
    edition: "ESV",
    outline: text,
    names: "",
    terms: "old",
    passages: [],
  });
  expect(forLanguage(old, "ru").terms).toBe("old");
  const shared = plan.parse({ ...old, shared: true, review, translations: { uk: "manual" } });
  expect(forLanguage(shared, "es").terms).toBe("in a nutshell → en resumen");
  expect(forLanguage(shared, "uk").terms).toBe("manual");
  expect(forLanguage(shared, "ru").terms).toBe("");
  expect(forLanguage(shared, "ru")).not.toHaveProperty("review");
});
test("only known index keys and distinct edition names are allowed", () => {
  const valid = (k: string) => k === "JOH 3:16";
  const fixture = { name: "Example", verses: { "JOH 3:16": "Synthetic placeholder" } };
  expect(indexEnglish(fixture, valid)).toEqual(fixture);
  expect(() => indexEnglish({ ...fixture, name: "WEB" }, valid)).toThrow();
  expect(() => indexEnglish(fixture, () => false)).toThrow();
});
test("paid review requires consent and current estimate, and drops invented phrases", async () => {
  const cred = { key: "synthetic", safety: "test" };
  const input = { text, edition: "Auto", confirmed: true as const, estimate: estimateReview(text) };
  const finding = {
    kind: "Idiom",
    source: "in a nutshell",
    reason: "short idiom",
    wording: { ru: "вкратце", uk: "стисло", es: "en resumen" },
  };
  const content = JSON.stringify({
    title: "Test",
    translations: {},
    summary: "Test",
    outline: [],
    findings: [finding, { ...finding, source: "fabricated" }],
  });
  const mock = vi.fn(async () => Response.json({ choices: [{ message: { content } }] }));
  await expect(reviewSermon(cred, { ...input, confirmed: false as never }, mock)).rejects.toThrow();
  await expect(reviewSermon(cred, { ...input, estimate: 1 }, mock)).rejects.toThrow();
  expect(mock).not.toHaveBeenCalled();
  expect((await reviewSermon(cred, input, mock)).findings).toEqual([finding]);
  await expect(
    reviewSermon(cred, input, async () => new Response(null, { status: 503 })),
  ).rejects.toThrow("unavailable");
});
test("document title, main reading, repeated citations and the rest survive saving", () => {
  const content =
    "Series: Test\n“Light on the Hill”\n" +
    Array.from({ length: 42 }, (_, i) => `Psalm ${i + 1}:1.`).join(" ") +
    "\nMain passage: John 3:16\nPsalm 37:1";
  expect(manuscriptTitle(content)).toBe("Light on the Hill");
  const { references } = analyze(content, "Auto", profiles);
  expect(references).toHaveLength(43);
  expect(references[0]).toMatchObject({ ref: "John 3:16", priority: "Main reading" });
  expect(references[1].ref).toBe("Psalm 37:1");
  expect(
    plan.parse({
      date: "2026-12-16",
      title: "Example",
      outline: content,
      names: "",
      edition: "Auto",
      terms: "",
      passages: references,
    }).passages,
  ).toHaveLength(43);
});
test("partial and non-contiguous references, Ukrainian cross-chapter numbering", () => {
  const entries = findReadings("John 10:3b–4, 7 (ESV). Isaiah 7:14, 700 years", "Auto");
  expect(entries.map((p) => p.ref)).toEqual(["John 10:3b-4", "John 10:7", "Isaiah 7:14"]);
  expect(entries[0].edition).toBe("ESV");
  expect(lookup(entries[0].ref).mapped).toBe(true);
  expect(lookup("Isaiah 9:6", "uk")).toMatchObject({ mapped: true, reference: "Ісаїї 9:5" });
  expect(lookup("Isaiah 9", "uk")).toMatchObject({ mapped: true, reference: "Ісаїї 8:23–Ісаїї 9:20" });
  expect(lookup("Isaiah 9:6", "ru").reference).toContain("9:6");
});
test("AI must fill every requested phrase, including the last, while preserving language decisions", async () => {
  const sources = Array.from({ length: 32 }, (_, i) => `example ${i}`);
  const text = sources.join(", ");
  const input = {
    text,
    edition: "Auto",
    sources,
    confirmed: true as const,
    estimate: estimateReview(text),
  };
  const queue = reviewQueue(
    sources.map((source) => ({
      source,
      kind: "Idiom",
      reason: "test",
      wording: { ru: "", uk: "", es: "" },
    })),
  );
  expect(reviewQueue(queue.slice(0, 12), queue)).toHaveLength(32);
  queue[0].decision = { es: "accepted" };
  queue[0].wording.es = "manual";
  const translations = Object.fromEntries(
    sources.map((_, i) => [`p${i}`, { ru: `пример ${i}`, es: `ejemplo ${i}`, uk: `приклад ${i}` }]),
  );
  const fake = async () =>
    Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              title: "Examples",
              summary: "Test",
              outline: [],
              findings: [],
              translations,
            }),
          },
        },
      ],
    });
  const cred = { key: "synthetic", safety: "example" };
  const result = await reviewSermon(cred, input, fake);
  const merged = mergeReview(queue, [{ source: "example 1", code: "ru", value: "словарь" }], result);
  expect(merged[0].wording.es).toBe("manual");
  expect(merged[1].covered).toEqual(["ru"]);
  expect(merged[31].wording.uk).toBe("приклад 31");
  expect(merged.every((f) => Object.values(f.wording).every(Boolean))).toBe(true);
  translations.p31.es = " ";
  await expect(reviewSermon(cred, input, fake)).rejects.toThrow();
  delete translations.p31;
  await expect(reviewSermon(cred, input, fake)).rejects.toThrow();
});
