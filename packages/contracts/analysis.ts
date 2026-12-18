import { z } from "zod";
export const editionName = z
  .string()
  .trim()
  .min(2)
  .max(48)
  .regex(/^[A-Za-z0-9][A-Za-z0-9 .()'-]*$/)
  .refine((v) => !/^sk-|^auto$/i.test(v));
export const edition = z.union([z.literal("Auto"), editionName]);
export const standard = ["NASB 1995", "ESV", "NIV", "NKJV", "KJV", "NLT", "CSB", "NASB 2020", "WEB"];
export const wording = z
  .object({
    ru: z.string().trim().max(140),
    es: z.string().trim().max(140),
    uk: z.string().trim().max(140),
  })
  .strict();
export const insight = z
  .object({
    source: z.string().trim().min(1).max(100),
    kind: z.enum(["Name", "Theology", "Idiom", "Wordplay", "Culture", "Language"]),
    reason: z.string().trim().min(1).max(280),
    wording,
  })
  .strict();
export const finding = insight.extend({
  covered: z.array(z.enum(["ru", "es", "uk"])).optional(),
  decision: z
    .partialRecord(z.enum(["ru", "es", "uk"]), z.enum(["accepted", "ignored"]).optional())
    .optional(),
});
export const notesReview = z
  .object({
    summary: z.string().max(900),
    outline: z.array(z.string().max(180)).max(10),
    findings: z.array(finding).max(100),
    known: z.array(z.string().max(100)).max(2100),
    warnings: z.array(z.string().max(200)).max(30),
    ai: z.boolean(),
  })
  .strict();
export type Review = z.infer<typeof notesReview>;
export type Finding = z.infer<typeof finding>;
export const analysisInput = z.object({ text: z.string().trim().min(1).max(120000), edition }).strict();
import { baseline, choice, headroom, textCost, type Choice } from "./models";
export const aiInput = analysisInput
  .extend({
    confirmed: z.literal(true),
    reviewModel: choice.optional(),
    estimate: z.int().positive(),
    sources: z.array(insight.shape.source).max(100).optional(),
  })
  .refine((v) => {
    const text = v.text.toLowerCase();
    return v.sources?.every((s) => text.includes(s.toLowerCase())) ?? true;
  });
const translation = z
  .string()
  .trim()
  .min(1)
  .max(140)
  .regex(/^(?!.*(?:→|->))[^\r\n]+$/);
export const completeWording = z.object({ ru: translation, es: translation, uk: translation }).strict();
export const aiDetails = z
  .object({
    title: z.string().trim().min(1).max(70),
    summary: z.string().trim().min(1).max(900),
    outline: z.array(z.string().max(180)).max(10),
    findings: z.array(insight.extend({ wording: completeWording })).max(16),
  })
  .strict();
export const aiResult = aiDetails.extend({ translations: z.array(completeWording).max(100) });
export const completionLimit = 12500;
export function estimateReview(text: string, selected: Choice = baseline) {
  return textCost(
    selected,
    new TextEncoder().encode(text).length + 35000,
    completionLimit + headroom(selected),
  );
}
export const analysisResult = z.object({
  review: notesReview,
  references: z.array(
    z.object({ ref: z.string().max(90), edition, priority: z.string().max(50).optional() }),
  ),
  names: z.array(z.string().max(50)).max(12),
  approved: z.array(
    z.object({ source: z.string(), code: z.enum(["ru", "es", "uk"]), value: z.string() }),
  ),
});

const key = (s: string) => s.toLowerCase();
const languages = ["ru", "es", "uk"] as const;
export function reviewQueue(local: Finding[], previous: Finding[] = []) {
  const rows = new Map<string, Finding>();
  for (const f of previous)
    if (Object.values(f.decision ?? {}).some(Boolean)) rows.set(key(f.source), f);
  // Include undecided suggestions from a saved AI review when filling an older draft.
  for (const f of [...local, ...previous])
    if (rows.size < 100 && !rows.has(key(f.source))) rows.set(key(f.source), f);
  return [...rows.values()];
}
export function mergeReview(
  queue: Finding[],
  approved: z.infer<typeof analysisResult>["approved"],
  deep?: z.infer<typeof aiResult>,
): Finding[] {
  if (deep && deep.translations.length !== queue.length)
    throw Error("Incomplete translation review. Your notes are unchanged.");
  const rows = new Map<string, Finding>();
  queue.forEach((f, i) => {
    const wording = { ...(deep?.translations[i] ?? f.wording) };
    for (const code of languages)
      if (f.decision?.[code] === "accepted" && f.wording[code]) wording[code] = f.wording[code];
    rows.set(key(f.source), { ...f, wording });
  });
  for (const f of deep?.findings ?? [])
    if (!rows.has(key(f.source)) && rows.size < 100) rows.set(key(f.source), f);
  return [...rows.values()]
    .map((f) => {
      const wording = { ...f.wording };
      const covered = languages.filter((code) => {
        const pref = approved.find((t) => t.source === key(f.source) && t.code === code);
        if (!pref || f.decision?.[code]) return false;
        wording[code] = pref.value;
        return true;
      });
      return { ...f, wording, covered };
    })
    .filter((f) => f.covered.length < 3);
}
