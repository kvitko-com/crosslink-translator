import { language } from "./languages";
import { z } from "zod";

export const target = z.enum(["ru", "es", "uk"]);
export type Target = z.infer<typeof target>;
export const editions = {
  ru: "Синодальный перевод",
  es: "Reina-Valera 1960 (RVR60)",
  uk: "Переклад Івана Огієнка",
} as const;
export const targetNames = { ru: "Russian", es: "Spanish", uk: "Ukrainian" } as const;
export const mode = z.enum(["quick", "enhanced"]);
export const voices = ["cedar", "marin", "echo"] as const;
export const voice = z.enum(voices);
import { edition, notesReview, editionName } from "./analysis";
export { edition };
export type Voice = z.infer<typeof voice>;
export type Mode = z.infer<typeof mode>;
export type Edition = z.infer<typeof edition>;
export const prices = { quick: 34000, enhanced: 180000, preview: 10000 };
export const previewText =
  "Откроем Евангелие от Иоанна, третью главу. Что значит родиться свыше? Послушаем слова Иисуса.";
export const term = z
  .object({
    source: z.string().trim().min(1).max(100),
    russian: z.string().trim().min(1).max(140),
    aliases: z.string().trim().max(200),
    context: z.string().trim().max(220),
    pronunciation: z.string().trim().max(100),
    enabled: z.boolean(),
    reviewed: z.boolean(),
  })
  .strict();
export type Term = z.infer<typeof term>;
export const profile = z
  .object({
    revision: z.int().nonnegative(),
    bible: z.enum([editions.ru, editions.es, editions.uk]),
    voice,
    mode,
    terms: z.array(term).max(700),
  })
  .strict()
  .refine(
    (v) => new Set(v.terms.map((t) => t.source.toLowerCase())).size === v.terms.length,
    "Duplicate term",
  );
export type Profile = z.infer<typeof profile>;
export const passage = z
  .object({ ref: z.string().trim().min(1).max(90), edition, priority: z.string().max(50).optional() })
  .strict();
export const notesLimit = 120000;
export const plan = z
  .object({
    target: target.optional(),
    shared: z.boolean().optional(),
    translations: z.partialRecord(target, z.string().trim().max(1200)).optional(),
    review: notesReview.optional(),
    brief: z.string().max(900).optional(),
    title: z.string().trim().min(1).max(70),
    date: z.iso.date(),
    edition,
    outline: z.string().trim().max(notesLimit),
    names: z.string().trim().max(650),
    terms: z.string().trim().max(26000),
    passages: z.array(passage),
  })
  .strict();
export const sermon = plan.extend({ id: z.uuid(), revision: z.int().positive() });
export type Plan = z.infer<typeof plan>;
export type Sermon = z.infer<typeof sermon>;
import { choice, modelSettings } from "./models";
export const prep = z.object({
  reviewModel: choice.optional(),
  profile,
  sermons: z.array(sermon),
  versions: z.array(editionName).optional(),
  installed: z.array(editionName).optional(),
  preferred: edition.optional(),
  preparedId: z.uuid().optional(),
  defaultMode: mode,
  defaultVoice: voice,
});
export type Prep = z.infer<typeof prep>;
export const selection = z
  .object({
    mode,
    voice,
    revision: z.int().nonnegative(),
    sermonId: z.uuid().optional(),
    sermonRevision: z.int().positive().optional(),
  })
  .strict();
export type Selection = z.infer<typeof selection>;
export const recipe = z.object({
  models: modelSettings.optional(),
  profile: z.union([profile, z.strictObject({ terms: z.array(term).max(0) })]),
  plan: plan.optional(),
});
export const testInput = z.strictObject({
  speech: z.string().trim().min(1).max(360),
  target,
  models: modelSettings,
  confirmed: z.literal(true),
});
export const testJob = testInput.extend({ profile });
export const testResult = z.strictObject({
  text: z.string().min(1).max(600),
  micros: z.int().nonnegative(),
  ms: z.int().nonnegative(),
});
export type Recipe = z.infer<typeof recipe>;
export const passageView = z.object({
  reference: z.string(),
  text: z.string(),
  valid: z.boolean().optional(),
  mapped: z.boolean(),
});
export const correction = z
  .object({
    target: language.optional(),
    mode,
    generation: z.int().positive(),
    confirmed: z.literal(true),
    interrupt: z.boolean().optional(),
  })
  .strict();
