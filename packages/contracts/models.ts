import { factory, tuning } from "./tuning";
import { z } from "zod";

export const rates = {
  "gpt-6-luna": 1,
  "gpt-6.1-terra": 10,
  "gpt-6.2-sol": 20,
  "gpt-6.3-astra": 80,
} as const;
export const model = z.enum(ratesKeys());
function ratesKeys() {
  return Object.keys(rates) as (keyof typeof rates)[];
}
export const effort = z.enum(["none", "low", "medium", "high", "xhigh", "max"]);
export function supportsNone(id: keyof typeof rates) {
  return id === "gpt-6-luna" || id === "gpt-6.1-terra";
}
export const choice = z
  .strictObject({ model, effort })
  .refine((v) => v.effort !== "none" || supportsNone(v.model));
export type Choice = z.infer<typeof choice>;
export const baseline: Choice = { model: "gpt-6-luna", effort: "none" };
export const voiceModel = z.enum(["gpt-realtime-2.1-mini", "gpt-realtime-2.1"]);
export type VoiceModel = z.infer<typeof voiceModel>;
export const defaultVoiceModel: VoiceModel = "gpt-realtime-2.1-mini";
export const voiceRates = {
  "gpt-realtime-2.1-mini": { input: 0.6, audio: 20, reserve: 9200 },
  "gpt-realtime-2.1": { input: 4, audio: 64, reserve: 35000 },
};
export const modelSettings = z.strictObject({
  tuning: tuning.default(factory),
  voiceModel: voiceModel.default(defaultVoiceModel),
  revision: z.int().nonnegative(),
  live: choice,
  preparation: choice,
  vocabulary: z.enum(["preferred", "required", "exact"]),
});
export type ModelSettings = z.infer<typeof modelSettings>;
export const defaults: ModelSettings = {
  tuning: factory,
  voiceModel: defaultVoiceModel,
  revision: 0,
  live: baseline,
  preparation: baseline,
  vocabulary: "preferred",
};
export function headroom(c: Choice) {
  return { none: 0, low: 1024, medium: 2048, high: 4096, xhigh: 8192, max: 16384 }[c.effort];
}
// Conservative input pricing includes cache writes. Amounts are in microdollars.
export function textCost(c: Choice, input: number, output: number) {
  return Math.ceil((input * 0.125 + output * 0.5) * rates[c.model]);
}
