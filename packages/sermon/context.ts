// Rank local snippets only. Even a long manuscript contributes a bounded excerpt per request.
const common = new Set(
  "that this them they your with have from about into were will some there would know just what today when then like their".split(
    " ",
  ),
);
function cues(text: string) {
  return new Set((text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !common.has(w)));
}
export class NotesIndex {
  private chunks: { text: string; tokens: Set<string> }[] = [];
  private counts = new Map<string, number>();
  constructor(notes = "") {
    const pieces = notes.replace(/\s*\n\s*/g, "\n").match(/[^\n]{1,250}(?:\s|$)|[^\n]{1,250}/gu) ?? [];
    for (const p of pieces) {
      const text = p.trim();
      if (!text) continue;
      const tokens = cues(text);
      for (const t of tokens) this.counts.set(t, (this.counts.get(t) ?? 0) + 1);
      this.chunks.push({ text, tokens });
    }
  }
  excerpt(speech: string, previous = "") {
    if (!this.chunks.length) return "";
    const current = cues(speech),
      recent = cues(previous.slice(-110));
    const weight = (tokens: Set<string>, matches: Set<string>) => {
      let score = 0;
      for (const token of matches) {
        if (tokens.has(token)) score += Math.log(1 + this.chunks.length / (this.counts.get(token) ?? 1));
      }
      return score;
    };
    const ranked = this.chunks
      .map(({ tokens, text }, index) => ({
        text,
        index,
        score: weight(tokens, current) + 0.18 * weight(tokens, recent),
      }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    const summary = this.chunks[0].text.slice(0, 110);
    return [
      summary,
      ...ranked
        .filter((c) => c.index !== 0 || c.text.length > 110)
        .slice(0, 3)
        .map((c) => c.text),
    ]
      .join("\n")
      .slice(0, 640);
  }
}
