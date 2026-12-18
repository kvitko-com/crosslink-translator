// A transcription item can end at a breath, even in the middle of a sentence.
// Keep timestamps with the words so the next sentence doesn't inherit the first one's age.
import { factory, type Tuning } from "../contracts/tuning.ts";
const unfinished =
  /(?:[,;:—–-]|\b(?:a|an|the|to|for|and|or|but|if|because|as|so|that|when|with|at|in|from|of|by|through|not|who|which|whose|is|was|are|were|his|her|their|our|my|your|this|these|would|could|should|will|have|has))$/i;
const title =
  /(?:\b(?:mr|mrs|dr|rev|prof|st|vs|gen|exod|ps|prov|matt|rom|cor|eph|phil|heb|jn|v|vv|ch|e\.g|i\.e)|\b[A-Z])\.$/i;

function boundary(
  text: string,
  age: number,
  idle: number,
  quiet: number,
  { softMs, maxMs, maxChars, punctuationMs }: Tuning,
) {
  // A citation and the words being read need separate translations: only
  // the reading can receive the verified Synodal wording and verse label.
  const introduction =
    /^(?:[^.!?]{0,130}\b(?:(?:says|reads|it is written|we read):|(?:says|reads|we read),(?=\s+["“]))|[^.!?]{0,120}\d+:\d+(?:[-–]\d+)?[:])(?=\s+["“]?[A-Z])/i.exec(
      text,
    );
  if (introduction) return introduction[0].length;
  for (const m of text.matchAll(/[。？！]+[”’」』）]*|[.!?]+[”’'")\]]*(?=\s|$)/gu)) {
    const end = m.index + m[0].length;
    if (end > maxChars) break;
    if (m[0] === "." && title.test(text.slice(0, end))) continue;
    // A just-arrived dot may still be part of a number or a closing quotation.
    if (end === text.length && idle < punctuationMs) return 0;
    return end;
  }
  // Avoid releasing a trailing preposition or splitting a chapter and verse
  // while the next transcription item is still arriving.
  const paused = (idle >= 2100 && quiet >= 1600) || idle >= 4200;
  if (text.length <= maxChars && paused && !unfinished.test(text)) return text.length;
  const hard = age >= maxMs || text.length > maxChars;
  if (!hard && age < softMs) return 0;
  const cuts = [
    ...text.matchAll(
      /[,;—–](?=\s|$)|(?<!\d):(?=\s|$)|\s(?=(?:and|but|because|yet|so|although|when|while|which|who)\s)/gi,
    ),
  ]
    .map((m) => m.index + m[0].trim().length)
    .filter((i) => i >= 28 && i <= maxChars && text.slice(i).trim());
  for (const cut of cuts.reverse()) {
    const tail = text.slice(cut).trim();
    if (/^(?:verses?\b|chapter\b|\d)/i.test(tail)) continue;
    if (!hard && !/[,;:—–]/.test(text[cut - 1]) && tail.split(/\s+/).length < 3) continue;
    if (
      !unfinished.test(
        text
          .slice(0, cut)
          .replace(/[,;:—–]$/, "")
          .trim(),
      )
    )
      return cut;
  }
  if (!hard) return 0;
  if (text.length > maxChars && /[\p{Script=Han}]/u.test(text)) {
    const part = text.slice(0, maxChars);
    const pause = Math.max(part.lastIndexOf("，"), part.lastIndexOf("；"));
    return pause > 20 ? pause + 1 : part.length;
  }
  if (text.length <= maxChars && idle >= 1200 && (!unfinished.test(text) || idle >= 4200))
    return text.length;
  if (text.length <= maxChars && unfinished.test(text) && idle < 4200) return 0;
  // Unpunctuated monologue. Leave the last, possibly unfinished, word for the next turn.
  let space = text.lastIndexOf(" ", maxChars);
  while (space > 28 && unfinished.test(text.slice(0, space))) {
    space = text.lastIndexOf(" ", space - 1);
  }
  return space > 0 ? space : text.length > maxChars ? maxChars : 0;
}

export class Sentences {
  private text = "";
  private times: { end: number; at: number }[] = [];
  private item = "";
  get pending() {
    return !!this.text.trim();
  }
  add(part: string, id: string, now: number) {
    if (!part) return;
    if (this.text && id !== this.item && !/\s$/.test(this.text) && /^[\p{L}\p{N}“"‘]/u.test(part))
      this.text += " ";
    this.item = id;
    if (!this.text) part = part.trimStart();
    if (!part) return;
    this.text += part;
    this.times.push({ end: this.text.length, at: now });
  }
  take(now: number, quiet: number, tuning: Tuning = factory) {
    if (!this.times.length) return;
    const started = this.times[0].at;
    const n = boundary(
      this.text.trimEnd(),
      now - started,
      now - (this.times.at(-1)?.at ?? now),
      quiet,
      tuning,
    );
    if (n <= 0) return;
    const speech = this.text.slice(0, n).trim();
    this.text = this.text.slice(n).trimStart();
    const removed = (this.times.at(-1)?.end ?? 0) - this.text.length;
    this.times = this.times
      .filter((t) => t.end > removed)
      .map((t) => ({ end: t.end - removed, at: t.at }));
    return { speech, started };
  }
}
