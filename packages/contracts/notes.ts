import books from "./books.json" with { type: "json" };
import { standard } from "./analysis.ts";
import type { Edition } from "./worship.ts";
const bookNames = [
  ...books.flat(),
  "Psalms",
  "Psalm",
  "Ps",
  "Jn",
  "Jhn",
  "Mt",
  "Mk",
  "Lk",
  "Rev",
  "Song of Songs",
  "Php",
  "Jas",
  "Heb",
  "Prov",
  "Eph",
  "Matt",
  "Gen",
  "Josh",
];
const pattern = bookNames
  .sort((a, b) => b.length - a.length)
  .map((name) =>
    name
      .replace(/^1 /, "(?:1|first|1st) ")
      .replace(/^2 /, "(?:2|second|2nd) ")
      .replace(/^3 /, "(?:3|third|3rd) ")
      .replaceAll(" ", "\\s+"),
  )
  .join("|");
const reference = new RegExp(
  `\\b(${pattern})\\.?\\s*(\\d{1,3})(?:\\s*:\\s*(\\d{1,3}[abc]?)(?:\\s*[-–—]\\s*(\\d{1,3}[abc]?))?)?\\b(?!\\s*[:–—-]\\s*\\d)`,
  "gi",
);
export function versionAt(text: string, choices: string[] = standard) {
  const cleaned = text.replace(/^[ \t([,\-–:]+/, "");
  const options = [...new Set([...choices, ...standard])].sort((a, b) => b.length - a.length);
  const name = options.find(
    (v) =>
      cleaned.slice(0, v.length).toLowerCase() === v.toLowerCase() &&
      !/[a-z0-9]/i.test(cleaned.charAt(v.length)),
  );
  return name ?? (/^NASB(?!\s*\d)\b/i.test(cleaned) ? "NASB" : undefined);
}
export function manuscriptEdition(text: string, edition: Edition, choices: string[]) {
  const header = text.match(
    /^(?:English Bible|Bible version|Scripture version|Scripture quotations (?:are )?(?:taken )?from)\s*[:–-]?\s*([^\n]{2,65})/im,
  );
  return edition === "Auto" && header ? (versionAt(header[1], choices) ?? edition) : edition;
}
export function findReadings(text: string, edition: Edition, choices: string[] = standard) {
  const fallback = manuscriptEdition(text, edition, choices);
  const refs = new Map<string, { ref: string; edition: Edition }>();
  for (const match of text.matchAll(reference)) {
    const [, name, chapter, verse, end] = match;
    if (!verse && name.length < 4) continue;
    const label = `${name.replace(/\s+/g, " ")} ${chapter}${verse ? `:${verse}${end ? `-${end}` : ""}` : ""}`;
    const labels = [label];
    let cursor = match.index + match[0].length;
    // Comma-separated verses inherit the book and chapter. Stop at dates or prose.
    if (verse) {
      const next =
        /[ \t]*,[ \t]*(\d{1,3})([abc]?)(?:[ \t]*[-–—][ \t]*(\d{1,3})([abc]?))?\b(?!\s*[:–—-]\s*\d)/iy;
      for (;;) {
        next.lastIndex = cursor;
        const more = next.exec(text);
        if (!more || Number(more[1]) > 176 || Number(more[1]) < 1 || Number(more[3]) > 176) break;
        labels.push(
          name.replace(/\s+/g, " ") +
            " " +
            chapter +
            ":" +
            more[1] +
            more[2] +
            (more[3] ? `-${more[3]}${more[4]}` : ""),
        );
        cursor = next.lastIndex;
      }
    }
    const selected = versionAt(text.slice(cursor, cursor + 80), choices) ?? fallback;
    for (const ref of labels) {
      const key = ref.toLowerCase();
      if (!refs.has(key) || (refs.get(key)?.edition === "Auto" && selected !== "Auto"))
        refs.set(key, { ref, edition: selected });
    }
  }
  return Array.from(refs.values());
}
export function documentTitle(filename: string) {
  const base = filename
    .replace(/\.[^.]+$/, "")
    .replace(/_/g, " ")
    .trim();
  const date = base.match(/^(\d{4})[ .-]?(\d\d)[ .-]?(\d\d)\b/);
  const iso = date?.slice(1).join("-");
  const title = base
    .slice(date?.[0].length ?? 0)
    .replace(/^[\s–—-]+/, "")
    .trim();
  return {
    title: (title || base).slice(0, 70),
    date:
      iso && !Number.isNaN(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso)
        ? iso
        : undefined,
  };
}

export function manuscriptTitle(text: string) {
  const lines = text
    .split(/\r?\n/)
    .map((l) =>
      l
        .trim()
        .replace(/^\*\*|\*\*$/g, "")
        .replace(/^["“](.+)["”]$/, "$1"),
    )
    .filter(Boolean)
    .slice(0, 12);
  const named = lines
    .map((l) => l.match(/^(?:(?:sermon |message )?title\s*[:–—-]\s*|#\s+)(.+)$/i)?.[1])
    .find(Boolean);
  if (named) return named.trim().slice(0, 70);
  return lines
    .slice(0, 3)
    .find(
      (line) =>
        line.length <= 70 &&
        line.length >= 3 &&
        !/^(?:scripture|bible version|text\b|passage|date\b|pastor\b|speaker\b|preacher\b|by\b|series\b|introduction\b|outline\b|notes\b|study notes|sunday\b|\d)/i.test(
          line,
        ) &&
        !/[.:;]$|\d+:\d+|\b\d{4}\b/.test(line) &&
        !new RegExp(reference.source, "i").test(line) &&
        (/^[A-Z][^\s]*$/.test(line) || line.split(/\s+/).filter((w) => /^[A-Z]/.test(w)).length >= 2),
    )
    ?.slice(0, 70);
}

export function rankReadings<T extends { ref: string }>(
  text: string,
  list: T[],
  quoted = new Set<string>(),
) {
  quoted = new Set(quoted);
  const stats = new Map<string, { main: boolean; count: number }>();
  for (const m of text.matchAll(reference)) {
    const [, book, ch, start, end] = m;
    const key = (
      book.replace(/\s+/g, " ") +
      " " +
      ch +
      (start ? `:${start}${end ? `-${end}` : ""}` : "")
    ).toLowerCase();
    const prev = stats.get(key);
    const following = text.slice(m.index + m[0].length, m.index + m[0].length + 70);
    if (
      /^\s*(?:\([A-Z0-9 ]{2,20}\)\s*)?(?:(?:says|reads|continues|states|tells us|declares|that)\s*)?[,.:–—-]?\s*[“"]/i.test(
        following,
      )
    )
      quoted.add(key);
    const lead = text.slice(Math.max(0, m.index - 70), m.index);
    const opening =
      m.index < 300 &&
      text.slice(0, m.index).split("\n").length <= 5 &&
      !(lead.split("\n").pop() ?? "").trim() &&
      /^[ \t]*(?:\(?[A-Z]{2,6}(?: \d{4})?\)?)?[ \t]*(?:\n|$)/.test(text.slice(m.index + m[0].length));
    const main =
      opening ||
      /(?:main (?:passage|text|reading|scripture)|sermon (?:passage|text)|key verse|scripture reading|primary text|our text(?: today)?(?: is)?|(?:^|\n)text)\s*[:–—-]?\s*$/i.test(
        lead,
      );
    stats.set(key, { main: main || !!prev?.main, count: (prev?.count ?? 0) + 1 });
  }
  return list
    .map((p) => {
      const key = p.ref.toLowerCase(),
        stat = stats.get(key),
        count = stat?.count ?? 1;
      const reason = stat?.main
        ? "Main reading"
        : quoted.has(key)
          ? "Quoted in sermon"
          : count > 1
            ? `Mentioned ${count} times`
            : "";
      const score = stat?.main ? 3 : quoted.has(key) ? 2 : count > 1 ? 1 : 0;
      return { passage: { ...p, ...(reason ? { priority: reason } : {}) }, score, count };
    })
    .sort((a, b) => b.score - a.score || b.count - a.count)
    .map((x) => x.passage);
}
