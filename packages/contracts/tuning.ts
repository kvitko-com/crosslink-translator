import { z } from "zod";

// Durations use integer milliseconds. Speeds use whole percentages.
export const factory = {
  sentencePauseMs: 0,
  speed: 122,
  retryMs: 4400,
  silenceMs: 700,
  punctuationMs: 180,
  softMs: 6500,
  maxMs: 11000,
  maxChars: 180,
  primeMs: 600,
  catchUpMs: 2000,
  reserveMs: 1000,
  maxPace: 112,
  skipMs: 12000,
  elevatedMs: 8000,
  degradedMs: 12000,
  gapCount: 1,
};
export type Tuning = typeof factory;
export type Parameter = keyof Tuning;
export const limits: Record<Parameter, [number, number, number]> = {
  sentencePauseMs: [0, 400, 20],
  speed: [90, 150, 1],
  retryMs: [0, 8000, 200],
  silenceMs: [300, 1500, 100],
  punctuationMs: [80, 500, 20],
  softMs: [1500, 10000, 500],
  maxMs: [3000, 15000, 500],
  maxChars: [80, 180, 10],
  primeMs: [0, 1200, 100],
  catchUpMs: [500, 5000, 250],
  reserveMs: [0, 3000, 250],
  maxPace: [100, 130, 1],
  skipMs: [5000, 30000, 1000],
  elevatedMs: [1000, 20000, 500],
  degradedMs: [2000, 30000, 500],
  gapCount: [1, 10, 1],
};
export function allowedValues(key: Parameter) {
  const [from, to, step] = limits[key];
  return Array.from({ length: (to - from) / step + 1 }, (_, i) => from + i * step);
}
function field(key: Parameter) {
  const [min, max, step] = limits[key];
  return z.int().min(min).max(max).multipleOf(step);
}
export const healthLimits = z
  .strictObject({
    elevatedMs: field("elevatedMs"),
    degradedMs: field("degradedMs"),
    gapCount: field("gapCount"),
  })
  .refine((t) => t.elevatedMs < t.degradedMs, {
    message: "Elevated delay must be lower than degraded delay.",
  });
export type HealthLimits = z.infer<typeof healthLimits>;
export function healthSettings({ elevatedMs, degradedMs, gapCount }: HealthLimits) {
  return { elevatedMs, degradedMs, gapCount };
}
export const tuning = z
  .strictObject({
    ...healthLimits.shape,
    sentencePauseMs: field("sentencePauseMs").default(0),
    speed: field("speed"),
    retryMs: field("retryMs"),
    silenceMs: field("silenceMs"),
    punctuationMs: field("punctuationMs"),
    softMs: field("softMs"),
    maxMs: field("maxMs"),
    maxChars: field("maxChars"),
    primeMs: field("primeMs"),
    catchUpMs: field("catchUpMs"),
    reserveMs: field("reserveMs"),
    maxPace: field("maxPace"),
    skipMs: field("skipMs"),
  })
  .refine((t) => t.softMs < t.maxMs, {
    message: "Clause search must start before the long sentence limit.",
  })
  .refine((t) => t.elevatedMs < t.degradedMs, {
    message: "Elevated delay must be lower than degraded delay.",
  });
