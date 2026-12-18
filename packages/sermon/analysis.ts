import { type Finding, type Review, analysisResult, standard } from "../contracts/analysis.ts";
import { findReadings, manuscriptEdition, rankReadings } from "../contracts/notes.ts";
import { target, type Target, type Profile, type Plan } from "../contracts/worship.ts";
import { exactReading, installed, passageKeys, lookup } from "./bible.ts";

const cues = [
  [
    "Theology",
    "the fall|the flesh|the word|calling|conviction|communion|election|redemption|justification|sanctification|the law|the world|grace",
    "Check the theological sense against the surrounding paragraph.",
  ],
  [
    "Idiom",
    "miss(?:ed)? the point|unpack this passage|ahead of ourselves|both ways|in a nutshell|heart on (?:his|her|your) sleeve|throw the baby out with the bathwater|on the same page|hit home",
    "A literal rendering may lose the meaning.",
  ],
  [
    "Language",
    "Greek|Hebrew|Aramaic|logos|agape|chesed|hesed|koinonia|shalom",
    "Check transliteration, meaning and pronunciation.",
  ],
  [
    "Culture",
    "Super Bowl|Thanksgiving|fourth of July|baseball|little league",
    "The cultural reference may need a natural equivalent.",
  ],
  [
    "Wordplay",
    "faith alone|knowing about God|saved by grace|play on words|pun intended",
    "Preserve the contrast or repeated wording.",
  ],
] as const;
const blank = { ru: "", es: "", uk: "" };
export function analyze(
  text: string,
  version: string,
  profiles: Record<Target, Profile>,
  choices: string[] = standard,
) {
  const lower = text.toLowerCase();
  const findings: Finding[] = [],
    known = new Set<string>(),
    warnings: string[] = [];
  const approved: { source: string; code: Target; value: string }[] = [];
  const recognized = new Map<string, Finding["wording"]>();
  const seen = new Set<string>();
  function add(source: string, kind: Finding["kind"], reason: string) {
    const key = source.toLowerCase();
    if (seen.has(key) || findings.length >= 32 || source.length > 100) return;
    seen.add(key);
    findings.push({ source, kind, reason, wording: recognized.get(key) ?? { ...blank } });
  }
  for (const code of target.options) {
    for (const term of profiles[code].terms) {
      if (!term.enabled) continue;
      for (const name of [term.source, ...term.aliases.split(/[,;]/)]) {
        const key = name.trim().toLowerCase();
        if (
          !key ||
          !lower.includes(key) ||
          !new RegExp(`(?<![a-z])${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z])`, "i").test(text)
        )
          continue;
        known.add(term.source);
        if (term.reviewed && !term.context) approved.push({ source: key, code, value: term.russian });
        const w = recognized.get(key) ?? { ...blank };
        w[code] = term.russian;
        recognized.set(key, w);
      }
    }
  }
  for (const [kind, pattern, reason] of cues) {
    for (const m of text.matchAll(new RegExp(`\\b(?:${pattern})\\b`, "gi"))) {
      const w = recognized.get(m[0].toLowerCase());
      if (
        w &&
        target.options.every((code) =>
          profiles[code].terms.some(
            (t) =>
              t.enabled && t.reviewed && t.source.toLowerCase() === m[0].toLowerCase() && !t.context,
          ),
        )
      )
        continue;
      add(m[0], kind, reason);
    }
  }
  const names = new Set<string>();
  for (const m of text.matchAll(
    /\b(?:Pastor|Dr\.?|Rev\.?|Brother|Sister|missionary|named|called|from|in|to|at|by|with|about)\s+([A-Z][a-zA-Z’'-]{2,}(?: [A-Z][a-zA-Z’'-]{2,}){0,2})|\b([A-Z][a-z’'-]+ [A-Z][a-z’'-]+)\b/g,
  )) {
    const name = m[1] ?? m[2];
    if (
      name.length >= 50 ||
      /^(?:God|Lord|Jesus|Christ|Holy|The|This|We|Our|For|In|And|How|Why|When|What|Let|But|My|His|Today|You|He|She|Bible|Sunday)\b/.test(
        name,
      ) ||
      target.options.every((code) =>
        approved.some((t) => t.source === name.toLowerCase() && t.code === code),
      )
    )
      continue;
    names.add(name);
    add(name, "Name", "Check spelling and pronunciation before adding this transcription hint.");
    if (names.size === 12) break;
  }
  const versions = [...new Set([...choices, ...installed])];
  const preferred = manuscriptEdition(text, version, versions);
  const references = findReadings(text, preferred, versions).filter((p) => {
    if (passageKeys(p.ref).length) return true;
    warnings.push(`Check reference: ${p.ref}`);
    return false;
  });
  const quoted = new Set<string>();
  for (const match of text.matchAll(/["“]([^"”\n]{32,550})["”]/g)) {
    const hit = exactReading(match[1]);
    if (!hit) continue;
    quoted.add(hit.ref.toLowerCase());
    const existing = references.find((p) => p.ref.toLowerCase() === hit.ref.toLowerCase());
    if (existing) {
      if (existing.edition === "Auto") existing.edition = hit.edition;
      else if (hit.edition !== "Auto" && existing.edition !== hit.edition)
        warnings.push(`Check ${hit.ref}. Wording also matches ${hit.edition}.`);
    } else references.push({ ref: hit.ref, edition: preferred !== "Auto" ? preferred : hit.edition });
  }
  const languages = { ru: "Russian", uk: "Ukrainian", es: "Spanish" };
  for (const code of target.options) {
    const missing = references.filter((p) => !lookup(p.ref, code).mapped);
    if (missing.length)
      warnings.push(
        languages[code] +
          " will interpret " +
          missing.length +
          " reading" +
          (missing.length === 1 ? "" : "s") +
          " from speech because the exact verses couldn’t be matched. See Scripture readings.",
      );
  }
  if (references.some((p) => /^Isaiah 9(?::|$)/i.test(p.ref)))
    warnings.push(
      "Ukrainian verse numbers differ in Isaiah 9. For example, English 9:6 is Ukrainian 9:5.",
    );
  const lines = text
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const heading = lines.filter((l) =>
    /^(?:#{1,4}\s|[IVX]+[.)]|\d+[.)]|[A-Z][.)]|Introduction|Conclusion|Main point|Theme)/i.test(l),
  );
  const review: Review = {
    summary: lines.slice(0, 2).join(" ").slice(0, 360),
    outline: heading.slice(0, 10).map((l) => l.slice(0, 180)),
    findings,
    known: [...known],
    warnings: [...new Set(warnings)].slice(0, 30),
    ai: false,
  };
  return analysisResult.parse({
    review,
    references: rankReadings(text, references, quoted),
    names: [...names],
    approved,
  });
}

export function forLanguage(plan: Plan, code: Target): Plan {
  const { review, translations, shared, brief, ...base } = plan;
  const entries =
    review?.findings
      .filter(
        (f) =>
          f.decision?.[code] === "accepted" &&
          f.wording[code] &&
          !/[\r\n→]|->/.test(f.source + f.wording[code]),
      )
      .map((f) => `${f.source} → ${f.wording[code]}`) ?? [];
  const manual = shared ? (translations?.[code] ?? "") : plan.terms;
  // Manual entries take precedence. Never truncate a correction halfway through.
  const terms = [...entries, manual].filter(Boolean).join("\n");
  return { ...base, target: code, terms, brief: review?.summary.slice(0, 480) ?? brief };
}
