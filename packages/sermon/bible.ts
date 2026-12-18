import { loadEnglish } from "./english.ts";
import { existsSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  editions,
  type Target,
  type Profile,
  profile,
  type Plan,
  type Term,
} from "../contracts/worship.ts";

const asset = (name: string) => readFileSync(new URL(name, import.meta.url));
const lines = (path: string) =>
  asset(path)
    .toString()
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split("|"));
import books from "../contracts/books.json" with { type: "json" };
import labels from "./book-names.json" with { type: "json" };
const names = new Map(books.map(([code, , ru]) => [code, ru]));
function bookName(code: string, target: Target) {
  return (target === "ru" ? names.get(code) : (labels[target] as Record<string, string>)[code]) ?? code;
}
const label = (key: string, target: Target) => key.replace(/^\w+/, (code) => bookName(code, target));
const [russian, english]: [Record<string, string>, Record<string, [string, string[]]>] = JSON.parse(
  gunzipSync(asset("verses.json.gz")).toString(),
);
const esPath = existsSync("/bibles/rvr60.json.gz")
  ? "/bibles/rvr60.json.gz"
  : new URL("../../.local/bibles/rvr60.json.gz", import.meta.url);
const editionsText: Record<Target, Record<string, string>> = {
  ru: russian,
  es: existsSync(esPath) ? JSON.parse(gunzipSync(readFileSync(esPath)).toString()) : {},
  uk: JSON.parse(gunzipSync(asset("ohienko.json.gz")).toString()),
};
// Skip chapters with different numbering, unless the only missing entry
// is a Psalm heading before the requested text.
function chapterEnds(data: object) {
  const last = new Map<string, number>();
  for (const key of Object.keys(data)) {
    const [chapter, verse] = key.split(":");
    last.set(chapter, Math.max(last.get(chapter) ?? 0, Number(verse)));
  }
  return last;
}
const ends = {
  ru: chapterEnds(russian),
  uk: chapterEnds(editionsText.uk),
  es: chapterEnds(editionsText.es),
  en: chapterEnds(english),
};
function mappedKeys(key: string, target: Target) {
  // Ohienko starts the English Isaiah 9 reading at the end of chapter 8.
  if (target === "uk" && key.startsWith("ISA 9:")) {
    const verse = Number(key.split(":")[1]);
    const id = verse === 1 ? "ISA 8:23" : `ISA 9:${verse - 1}`;
    return editionsText.uk[id] ? [id] : [];
  }
  const ids = target === "es" ? [key] : english[key][1];
  return ids.filter((id) => {
    const chapter = id.split(":")[0];
    return (
      editionsText[target][id] &&
      (target === "ru" || ends[target].get(chapter) === ends[target === "uk" ? "ru" : "en"].get(chapter))
    );
  });
}
export function seedFor(code: Target): Profile {
  if (code === "ru") return seed;
  const entries = lines(`terms-${code}.txt`).concat(
    books.map(([id, en]) => [en, bookName(id, code), "Bible book"]),
  );
  return profile.parse({
    ...seed,
    bible: editions[code],
    terms: entries.map(([source, russian, context = "", aliases = ""]) => ({
      source,
      russian,
      context,
      aliases,
      enabled: true,
      reviewed: false,
      pronunciation: "",
    })),
  });
}
const aliases = new Map<string, string>();
function normalize(text: string) {
  return text
    .trim()
    .toLowerCase()
    .replace(/\b(first|1st)\b/g, "1")
    .replace(/\b(second|2nd)\b/g, "2")
    .replace(/\b(third|3rd)\b/g, "3")
    .replace(/[\s.-]/g, "");
}
for (const [code, name, ru] of books)
  for (const key of [code, name, ru]) aliases.set(normalize(key), code);
for (const [name, code] of Object.entries({
  psalms: "PSA",
  ps: "PSA",
  jn: "JOH",
  jhn: "JOH",
  mt: "MAT",
  mk: "MAR",
  lk: "LUK",
  rev: "REV",
  songofsongs: "SOL",
  php: "PHI",
  jas: "JAM",
  heb: "HEB",
  prov: "PRO",
  eph: "EPH",
  matt: "MAT",
  gen: "GEN",
  josh: "JOS",
}))
  aliases.set(name, code);
const entries = lines("terms.txt").concat(
  books.map(([, en, ru]) => [
    en,
    ru,
    "Bible book. Use the appropriate form for a person of the same name.",
  ]),
);
export const seed: Profile = profile.parse({
  revision: 0,
  voice: "cedar",
  mode: "quick",
  bible: "Синодальный перевод",
  terms: entries.map(([source, russian, context = "", aliases = ""]) => ({
    source,
    russian,
    context,
    aliases,
    enabled: true,
    reviewed: false,
    pronunciation: "",
  })),
});
export function passageKeys(input: string) {
  const match = /^(.+?)\s*(\d{1,3})(?::(\d{1,3})[abc]?(?:\s*[-–—]\s*(\d{1,3})[abc]?)?)?$/i.exec(
    input.trim(),
  );
  if (!match) return [];
  const book = aliases.get(normalize(match[1]));
  if (/^\d+$/.test(match[1]) || !/[a-z]/i.test(match[1])) return [];
  if (!book) return [];
  const prefix = `${book} ${Number(match[2])}:`;
  const from = Number(match[3] ?? 1),
    to = Number(match[4] ?? match[3] ?? 176);
  if (from < 1 || to < from || to > 176) return [];
  const keys: string[] = [];
  for (let i = from; i <= to; i++) {
    const id = prefix + i;
    if (!english[id]) {
      if (match[3]) return [];
      continue;
    }
    keys.push(id);
  }
  return keys;
}
export function lookup(input: string, target: Target = "ru") {
  const keys = passageKeys(input),
    refs = [...new Set(keys.flatMap((k) => mappedKeys(k, target)))];
  const mapped = !!keys.length && keys.every((k) => mappedKeys(k, target).length === 1);
  const start = refs[0],
    end = refs.at(-1);
  const reference = start
    ? label(start, target) +
      (end && end !== start
        ? `–${end.split(":")[0] === start.split(":")[0] ? end.split(":")[1] : label(end, target)}`
        : "")
    : "";
  return { mapped, reference, text: refs.map((id) => editionsText[target][id]).join(" ") };
}

export function termsFor(text: string, terms: Term[]) {
  const normalize = (v: string) =>
    ` ${v
      .toLowerCase()
      .replace(/’/g, "'")
      .replace(/[^\p{L}\p{N}']+/gu, " ")} `;
  const source = normalize(text);
  return terms
    .filter(
      (t) =>
        t.enabled &&
        [t.source, ...t.aliases.split(/[,;]/)].some(
          (a) => a.trim() && source.includes(normalize(a.trim())),
        ),
    )
    .sort((a, b) => Number(b.reviewed) - Number(a.reviewed) || b.source.length - a.source.length)
    .slice(0, 9)
    .map((t) => [t.source, t.russian, t.context, t.pronunciation].filter(Boolean).join(" → "))
    .join("\n")
    .slice(0, 750);
}
// Sermon-specific "English → Russian" entries take precedence over the church
// glossary. Leave free-form notes to the contextual translator.
export function serviceCorrections(
  notes: string,
  speech: string,
  glossary: Term[] = [],
  code: Target = "ru",
) {
  const valid = code === "es" ? /[a-záéíóúñ]/i : /[а-яёіїєґ]/iu;
  const matches = new Map<string, string>();
  for (const line of notes.split(/\r?\n/)) {
    const pair = /^\s*([^→\n]{1,100}?)\s*(?:→|->)\s*([^→\n]{1,140})$/u.exec(line);
    if (!pair) continue;
    const source = pair[1].trim(),
      target = pair[2].trim();
    if (!/[a-z]/i.test(source) || !valid.test(target)) continue;
    if (wholePhrase(source).test(speech)) matches.set(source.toLowerCase(), target);
  }
  // Context-sensitive terms need grammatical and theological disambiguation.
  for (const term of glossary) {
    if (!term.enabled || !term.reviewed || term.context || !valid.test(term.russian)) continue;
    for (const name of [term.source, ...term.aliases.split(/[,;]/)]) {
      const source = name.trim().toLowerCase();
      if (source && !matches.has(source) && wholePhrase(source).test(speech))
        matches.set(source, term.russian);
    }
  }
  return [...matches].sort(([a], [b]) => b.length - a.length).slice(0, 12);
}
function wholePhrase(phrase: string) {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/['’]/g, "['’]");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu");
}
export function correctUntranslated(text: string, corrections: string[][]) {
  for (const [source, target] of corrections) {
    text = text.replace(wholePhrase(source), () => target);
  }
  return text;
}

const stop = new Set(
  "a an is was were are the it be to that and so do he i me you of from for his him her with in this my we us all our they by as have on your shall will who them their has at but".split(
    " ",
  ),
);
function words(text: string) {
  return (
    text
      .toLowerCase()
      .replace(/\b(?:did|does|do|is|was|would|should|could|can|will|has|have)n['’]t\b/g, "not")
      .replace(/\byahweh\b/g, "lord")
      .replace(/\b(gave|given)\b/g, "give")
      .replace(/\b(forsaken|forsook)\b/g, "forsake")
      .replace(/\b(strengthens|strengtheneth)\b/g, "strengthen")
      .replace(/\b(everlasting)\b/g, "eternal")
      .replace(/\b(?:i shall not want|i will not want)\b/g, "i shall lack nothing")
      .match(/[a-z]+/g)
      ?.map((s) => (s.length > 4 ? s.replace(/(ing|ed|s)$/, "") : s)) ?? []
  );
}
const terms = (v: string) => new Set(words(v).filter((w) => !stop.has(w) && w.length > 1));
const extra = loadEnglish((id) => Object.hasOwn(english, id));
export const installed = ["WEB", ...extra.keys()];
const passages = new Map<string, Set<string>>();
const variants = new Map<string, { name: string; source: string; list: Set<string> }[]>();
export function exactReading(phrase: string) {
  prepareLookup();
  const clean = (v: string) =>
    v
      .toLowerCase()
      .match(/[a-z0-9']+/g)
      ?.join(" ") ?? "";
  const q = clean(phrase);
  if (q.split(" ").length < 8) return;
  const keys = [...terms(q)].map((w) => postings.get(w) ?? []).sort((a, b) => a.length - b.length)[0];
  if (!keys?.length || keys.length > 2000) return;
  const found = new Map<string, string[]>();
  for (const id of keys) {
    const matches = [{ name: "WEB", source: english[id][0] }, ...(variants.get(id) ?? [])].filter((v) =>
      ` ${clean(v.source)} `.includes(` ${q} `),
    );
    if (matches.length)
      found.set(
        id,
        matches.map((v) => v.name),
      );
    if (found.size > 1) return;
  }
  for (const [id, names] of found)
    return {
      ref: id.replace(/^\w+/, (code) => books.find((b) => b[0] === code)?.[1] ?? code),
      edition: names.length === 1 && names[0] !== "WEB" ? names[0] : "Auto",
    };
}
const postings = new Map<string, string[]>();
export function prepareLookup() {
  if (passages.size) return;
  for (const [key, [text]] of Object.entries(english)) {
    const list = terms(text);
    passages.set(key, list);
    const options = [...extra].flatMap(([name, verses]) =>
      verses[key] ? [{ name, source: verses[key], list: terms(verses[key]) }] : [],
    );
    if (options.length) variants.set(key, options);
    const union = new Set(list);
    for (const option of options) for (const word of option.list) union.add(word);
    for (const word of union) {
      let hits = postings.get(word);
      if (!hits) {
        hits = [];
        postings.set(word, hits);
      }
      hits.push(key);
    }
  }
}
const bookPattern = books
  .map(([, name]) => name)
  .sort((a, b) => b.length - a.length)
  .join("|");
const units =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
const tens = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const spokenNumber = `(?:\\d{1,3}|(?:${tens.join("|")})(?:[ -](?:${units.slice(1, 10).join("|")}))?|${units.join("|")})\\b`;
function numberValue(value: string) {
  if (/^\d+$/.test(value)) return Number(value);
  const [first, second] = value.toLowerCase().split(/[ -]/);
  if (units.includes(first)) return units.indexOf(first);
  return (tens.indexOf(first) + 2) * 10 + (second ? units.indexOf(second) : 0);
}
const announced = new RegExp(
  `\\b(${bookPattern}|Psalms)\\s*,?\\s+(?:chapter\\s+)?(${spokenNumber})` +
    `(?:\\s*(?::\\s*|,?\\s+(?:starting (?:at|with) )?verses?\\s+)(${spokenNumber})` +
    `(?:\\s*(?:[-–—]|through\\s+|to\\s+)(${spokenNumber}))?)?`,
  "i",
);
function announcement(phrase: string) {
  const numbered = phrase
    .replace(/\bfirst\b/gi, "1")
    .replace(/\bsecond\b/gi, "2")
    .replace(/\bthird\b/gi, "3");
  const match = announced.exec(numbered);
  if (!match) return;
  const [, book, chapter, verse, end] = match;
  let ref = `${book} ${numberValue(chapter)}`;
  if (verse) ref += `:${numberValue(verse)}`;
  if (end) ref += `-${numberValue(end)}`;
  return { ref, content: numbered.replace(announced, "") };
}
export type Candidate = {
  id: string;
  ref: string;
  text: string;
  edition: string;
  score: number;
  source: string;
};
export class Matcher {
  private prepared = new Map<string, string>();
  private announced = new Set<string>();
  private until = 0;
  uncertain = false;
  citation = 0;
  announcedReference = "";
  // A citation primes the next reading. Once heard, allow progression or a new passage.
  matched(id: string, now = Date.now(), citation = this.citation) {
    if (citation !== this.citation) return;
    const [chapter, verse] = id.split(":");
    this.announced.clear();
    this.following = new Set([id, `${chapter}:${Number(verse) + 1}`]);
    this.until = now + 20000;
  }
  private following = new Set<string>();
  constructor(
    private plan?: Plan,
    private target: Target = "ru",
  ) {
    prepareLookup();
    for (const p of plan?.passages ?? [])
      for (const key of passageKeys(p.ref)) this.prepared.set(key, p.edition);
  }
  reset() {
    this.announced.clear();
    this.announcedReference = "";
    this.following.clear();
    this.until = 0;
  }
  candidates(phrase: string, now = Date.now()): Candidate[] {
    this.uncertain = false;
    const ref = announcement(phrase);
    this.announcedReference = "";
    if (ref) {
      this.citation++;
      const ids = passageKeys(ref.ref);
      if (ref.ref.includes(":") && ids.length) {
        const mapped = lookup(ref.ref, this.target);
        if (mapped.mapped) this.announcedReference = mapped.reference;
      }
      this.following.clear();
      this.announced = new Set(ids.length ? ids : ["unsupported"]);
      this.uncertain = !ids.length;
      this.until = now + 60000;
    }
    const pinned = this.until > now && this.announced.size > 0;
    const content = ref?.content ?? phrase;
    const query = terms(content);
    if (
      query.size < 2 ||
      words(content).length < 4 ||
      /in other words|paraphras|what (?:that|this) means|in my own words|(?:NASB|ESV) (?:uses|translates)/i.test(
        content,
      )
    )
      return [];
    const overlaps = new Map<string, number>();
    for (const word of query)
      for (const key of postings.get(word) ?? []) overlaps.set(key, (overlaps.get(key) ?? 0) + 1);
    const matches: Candidate[] = [];
    for (const [id, hits] of overlaps) {
      const expected = pinned
        ? this.announced.has(id)
        : this.prepared.has(id) || (this.until > now && this.following.has(id));
      if (pinned && !expected) continue;
      if (hits < (expected ? 2 : 3) || hits / query.size < (expected ? 0.48 : 0.64)) continue;
      const preference = this.prepared.get(id) ?? this.plan?.edition ?? "Auto";
      let source = english[id][0],
        edition = preference,
        count = hits,
        size = passages.get(id)?.size ?? 100;
      const alternatives = variants.get(id);
      if (alternatives) {
        const choices = [
          { name: "WEB", source, list: passages.get(id) ?? new Set<string>() },
          ...alternatives,
        ];
        const eligible =
          preference === "Auto" ? choices : [choices.find((v) => v.name === preference) ?? choices[0]];
        const ranked = eligible
          .map((v) => ({
            ...v,
            count: [...query].filter((w) => v.list.has(w)).length,
            exact:
              v.source
                .toLowerCase()
                .replace(/[^a-z]+/g, " ")
                .trim() ===
              content
                .toLowerCase()
                .replace(/[^a-z]+/g, " ")
                .trim(),
          }))
          .sort((a, b) => Number(b.exact) - Number(a.exact) || b.count - a.count);
        const best = ranked[0];
        count = best.count;
        if (count < (expected ? 2 : 3) || count / query.size < (expected ? 0.48 : 0.64)) continue;
        size = best.list.size;
        source = best.source;
        if (preference === "Auto" && best.exact && !ranked[1]?.exact) edition = best.name;
      }
      const keys = mappedKeys(id, this.target);
      if (keys.length !== 1) continue;
      const ref = keys[0];
      const coverage = count / size;
      const score = count / query.size + Math.min(0.35, coverage * 0.35) + (expected ? 0.23 : 0);
      matches.push({
        id,
        source,
        ref: label(ref, this.target),
        text: editionsText[this.target][ref],
        score,
        edition,
      });
    }
    matches.sort((a, b) => b.score - a.score);
    if (!matches[0] || (matches[1] && matches[0].score - matches[1].score < 0.115)) {
      this.uncertain = pinned || !!matches.length;
      return [];
    }
    return matches.slice(0, 1);
  }
}
export function extractQuote(c: Candidate, englishPhrase: string, span: string) {
  const selected = span.trim();
  if (!selected || !c.text.includes(selected) || selected.length > 310) return;
  const tokens = words(englishPhrase);
  const src = words(c.source);
  // Reject a changed negative, even if the model suggests an exact Russian substring.
  // Compare the best contiguous window of English words to allow fragments.
  const negatives = (ws: string[]) =>
    ws.filter((w) => /^(not|never|no|nothing|none|nor|neither)$/.test(w)).length;
  const indices = (list: string[]) => list.flatMap((w, i) => (w.length > 1 && !stop.has(w) ? [i] : []));
  const content = indices(tokens).map((i) => tokens[i]);
  const offsets = indices(src);
  const aligned = offsets.map((i) => src[i]);
  let center = 0;
  let best = 0,
    window: string[] = [];
  for (let i = 0; i < aligned.length; i++) {
    let n = 0;
    for (let j = i; j < aligned.length && j < i + content.length + 2; j++) {
      if (content.includes(aligned[j])) n++;
      const quality = n / (content.length + (j - i + 1));
      if (quality > best) {
        best = quality;
        center = (offsets[i] + offsets[j] + 1) / (2 * src.length);
        window = aligned.slice(i, j + 1);
      }
    }
  }
  if (negatives(content) !== negatives(window)) return;
  if (/^(?:Salmo de David|Псалом Давид)/i.test(selected) && !/\bdavid\b/i.test(englishPhrase)) return;
  if (/^(?:Псалом|Песнь|Молитва) Давида/i.test(selected) && !/\bdavid\b/i.test(englishPhrase)) return;
  const quoteWords = selected.match(/[\p{L}]+/gu)?.length ?? 0;
  if (!quoteWords || tokens.length < 4 || quoteWords > tokens.length * 1.65 + 2) return;
  const a = terms(englishPhrase),
    b = terms(c.source);
  if (a.size < 2 || [...a].filter((v) => b.has(v)).length / a.size < 0.5) return;
  if (selected === c.text && (tokens.length < src.length * 0.78 || negatives(src) !== negatives(tokens)))
    return;
  if (quoteWords < Math.max(2, tokens.length * 0.3)) return;
  const index = c.text.indexOf(selected);
  // Distant spans are unsafe when the word order of the two editions differs.
  if (Math.abs(center - (index + selected.length / 2) / c.text.length) > 0.3) return;
  if (/[\p{L}]/u.test(c.text[index - 1] ?? "") || /[\p{L}]/u.test(c.text[index + selected.length] ?? ""))
    return;
  return { text: selected, reference: c.ref };
}
