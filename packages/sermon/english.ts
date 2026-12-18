import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { editionName } from "../contracts/analysis.ts";

const book = z
  .object({ name: editionName, verses: z.record(z.string(), z.string().trim().min(1).max(1500)) })
  .strict();
export function indexEnglish(raw: unknown, valid: (id: string) => boolean) {
  const parsed = book.parse(raw);
  if (
    parsed.name.toUpperCase() === "WEB" ||
    !Object.keys(parsed.verses).length ||
    Object.keys(parsed.verses).some((id) => !valid(id))
  )
    throw Error("Invalid English verse index");
  return parsed;
}
export function loadEnglish(valid: (id: string) => boolean) {
  const dir = "/bibles/english";
  const indexes = new Map<string, Record<string, string>>();
  if (existsSync(dir))
    for (const filename of readdirSync(dir).sort()) {
      if (!filename.endsWith(".json")) continue;
      try {
        const { name, verses } = indexEnglish(
          JSON.parse(readFileSync(join(dir, filename), "utf8")),
          valid,
        );
        if (indexes.has(name)) throw Error();
        indexes.set(name, verses);
      } catch {
        console.warn("An English edition was skipped. Check local edition format and duplicate names.");
      }
    }
  return indexes;
}
