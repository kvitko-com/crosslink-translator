import { canReconnect } from "../../packages/providers/enhanced.ts";
import { it, expect } from "vitest";
import {
  seed,
  passageKeys,
  lookup,
  Matcher,
  termsFor,
  serviceCorrections,
  extractQuote,
} from "../../packages/sermon/bible.ts";
import { voices, profile, plan } from "../../packages/contracts/worship.ts";
import { Spend, agrees, resolveText } from "../../packages/providers/enhanced.ts";
const prepared = plan.parse({
  title: "Sunday",
  date: "2026-12-13",
  names: "",
  outline: "",
  terms: "",
  edition: "NASB 1995",
  passages: [
    { ref: "Psalm 23", edition: "NASB 1995" },
    { ref: "John 3:16", edition: "ESV" },
  ],
});
it("ships an editable church vocabulary with whole word and alias matching", () => {
  expect(voices).toEqual(["cedar", "marin", "echo"]);
  expect(seed.terms.length).toBe(322);
  expect(seed.terms.filter((t) => t.reviewed)).toHaveLength(0);
  const term = { ...seed.terms[0], aliases: "unmerited favor" };
  expect(termsFor("Unmerited favor.", [term])).toContain("благодать");
  expect(termsFor("disgrace", [term])).toBe("");
  expect(termsFor("Grace", [{ ...term, enabled: false }])).toBe("");
  expect(profile.safeParse({ ...seed, terms: [term, { ...term, source: "GRACE" }] }).success).toBe(
    false,
  );
});
it("maps chapters, ranges, alternate book names and nonuniform numbering", () => {
  expect(passageKeys("Psalm 23")).toHaveLength(6);
  expect(lookup("Psalms 23:1–3")).toMatchObject({ mapped: true, reference: "Псалом 22:1–3" });
  expect(lookup("Psalm 51:1").reference).toBe("Псалом 50:3");
  expect(lookup("First Samuel 2:1").reference).toBe("1-я Царств 2:1");
  expect(lookup("John 3:16").text).toContain("Ибо так возлюбил Бог мир");
  for (const s of ["John 0:1", "John 3:16-13", "Jn 3:16–4:1", "Genesis 66", "Neh 7:67", "Bogus 3:1"])
    expect(lookup(s).mapped).toBe(false);
});
it("follows an announced reference, waits for the reading and progresses to the next verse", () => {
  const m = new Matcher(prepared);
  expect(m.candidates("Let's read Psalm 23:1.")).toHaveLength(0);
  expect(m.candidates("For God so loved the world")).toHaveLength(0);
  expect(m.uncertain).toBe(true);
  const speech = "The Lord is my shepherd, I shall not want";
  const [c] = m.candidates(speech);
  expect(c.ref).toBe("Псалом 22:1");
  expect(extractQuote(c, speech, c.text)).toBeUndefined();
  expect(extractQuote(c, speech, "Господь - Пастырь мой; я ни в чем не буду нуждаться")?.reference).toBe(
    c.ref,
  );
  m.matched(c.id);
  expect(m.candidates("He makes me lie down in green pastures")[0].ref).toBe("Псалом 22:2");
  expect(m.candidates("For God so loved the world")[0].edition).toBe("ESV");
  expect(m.candidates("In the beginning God created the heavens and the earth")[0].ref).toBe(
    "Бытие 1:1",
  );
});
it("uses only a corresponding local span, never a full verse on a short fragment", () => {
  const m = new Matcher();
  const speech = "For God so loved the world";
  const [c] = m.candidates(speech);
  const quote = "Ибо так возлюбил Бог мир";
  expect(resolveText({ translation: "ordinary", quote }, speech, c)).toEqual({
    text: quote,
    reference: "Иоанна 3:16",
  });
  for (const invalid of [c.text, "Ибо так возлюбил Бог ми", "Бог любит мир", "но имел жизнь вечную."])
    expect(resolveText({ translation: "ordinary", quote: invalid }, speech, c)).toEqual({
      text: "ordinary",
    });
  expect(extractQuote(c, "For God did not so love the world", quote)).toBeUndefined();
  for (const line of [
    "In other words, God so loved the world",
    "John 3:16",
    "The ESV uses for God so loved the world",
    "What this means is God loved the world",
  ])
    expect(m.candidates(line)).toHaveLength(0);
});
it("checks narration and reserves processing costs before making a request", () => {
  const text = "Ибо так возлюбил Бог мир";
  expect(agrees({ text, reference: "Иоанна 3:16" }, `${text}!`)).toBe(true);
  expect(agrees({ text, reference: "Иоанна 3:16" }, "Ибо так возлюбил Господь мир")).toBe(false);
  expect(agrees({ text }, "Ибо так не возлюбил Бог мир")).toBe(false);
  const spend = new Spend();
  spend.reserve(960000);
  expect(() => spend.reserve(9200)).toThrow("budget");
});

it("maps spoken citations and ranges without reading unspoken verses", () => {
  const m = new Matcher();
  expect(m.candidates("Let's read Luke chapter nineteen, verses one through ten.")).toEqual([]);
  expect(m.announcedReference).toBe("Луки 19:1–10");
  expect(m.candidates("He entered Jericho and was passing through.")[0].ref).toBe("Луки 19:1");
  expect(m.announcedReference).toBe("");
  m.candidates("Psalm twenty-three verse one");
  expect(m.announcedReference).toBe("Псалом 22:1");
  m.candidates("Isaiah 9:6");
  expect(m.announcedReference).toBe("Исаия 9:6");
  expect(m.candidates("In other words a child is born to us")).toEqual([]);
  m.candidates("John 3:99");
  expect(m.announcedReference).toBe("");
});

it("applies explicit sermon corrections to untranslated words and protects verified quotations", () => {
  const corrections = serviceCorrections(
    "Crosslink → Кросслинк\nworld -> земля\nangel → ангел",
    "Crosslink and the world",
  );
  expect(corrections).toHaveLength(2);
  expect(
    resolveText(
      { translation: "Crosslink, Crosslinker", quote: "" },
      "Crosslink",
      undefined,
      corrections,
    ).text,
  ).toBe("Кросслинк, Crosslinker");
  const spoken = "For God so loved the world";
  const [candidate] = new Matcher().candidates(spoken);
  const quote = "Ибо так возлюбил Бог мир";
  expect(resolveText({ translation: "ordinary", quote }, spoken, candidate, [["мир", "земля"]])).toEqual(
    { text: quote, reference: "Иоанна 3:16" },
  );
});

it("bounds Quick voice recovery and never retries provider refusals", () => {
  expect(canReconnect("narration", true, 2)).toBe(true);
  expect(canReconnect("narration", true, 3)).toBe(false);
  expect(canReconnect("narration", false, 0)).toBe(false);
  expect(canReconnect("connection", false, 0)).toBe(true);
  for (const reason of ["access", "configuration", "limit", "budget", "protocol", "media"] as const)
    expect(canReconnect(reason, true, 0)).toBe(false);
});
