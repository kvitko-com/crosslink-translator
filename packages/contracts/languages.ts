import { z } from "zod";
export const languages = {
  de: ["Deutsch", "German", "de"],
  zh: ["中文", "Mandarin Chinese", "cn"],
  en: ["English", "English", "us"],
  es: ["Español", "Spanish", "es"],
  fr: ["Français", "French", "fr"],
  pt: ["Português", "Portuguese", "br"],
  uk: ["Українська", "Ukrainian", "ua"],
  ru: ["Русский", "Russian", "ru"],
} as const;
export const language = z.enum(["ru", "es", "fr", "pt", "uk", "en", "de", "zh"]);
export type Lang = z.infer<typeof language>;

export const spokenName = (code: Lang) => languages[code][1];
export const preparedPair = (source: Lang, code: Lang) =>
  source === "en" && (code === "ru" || code === "es" || code === "uk");
