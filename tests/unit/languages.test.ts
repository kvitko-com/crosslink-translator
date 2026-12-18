import { expect, it } from "vitest";
import { existsSync } from "node:fs";
import {
  seedFor,
  lookup,
  Matcher,
  extractQuote,
  serviceCorrections,
} from "../../packages/sermon/bible.ts";
import { target, editions } from "../../packages/contracts/worship.ts";
import { CaptionHub } from "../../apps/api/captions.ts";
import type { ServerResponse } from "node:http";

it("provides independent church and book vocabularies", () => {
  for (const code of target.options) {
    const profile = seedFor(code);
    expect(profile.bible).toBe(editions[code]);
    expect(profile.terms).toHaveLength(322);
    expect(profile.terms.find((t) => t.source === "grace")?.russian).toBe(
      { ru: "благодать", es: "gracia", uk: "благодать" }[code],
    );
  }
  expect(serviceCorrections("grace → gracia", "Grace is a gift", [], "es")).toEqual([
    ["grace", "gracia"],
  ]);
});
it("maps Ohienko and falls back for ambiguous chapters", () => {
  expect(lookup("John 3:16", "uk").text).toContain("Бог полюбив");
  expect(lookup("Psalm 23:1", "uk").text).toContain("Пастир");
  expect(lookup("John 3:999", "uk").mapped).toBe(false);
});
it("never substitutes Russian text for a missing Spanish edition", () => {
  const found = lookup("John 3:16", "es");
  if (!existsSync(".local/bibles/rvr60.json.gz")) expect(found.mapped).toBe(false);
  else {
    expect(found.reference).toBe("Juan 3:16");
    expect(found.text).toContain("amó Dios");
    const c = new Matcher(undefined, "es").candidates(
      "For God so loved the world that he gave his one and only Son, that whoever believes in him should not perish, but have eternal life.",
    )[0];
    expect(c.ref).toBe(found.reference);
    expect(extractQuote(c, c.source, c.text)?.reference).toBe(found.reference);
  }
});
it("drops stale caption context and deduplication after the last reader leaves", () => {
  const hub = new CaptionHub("es", 1);
  const client = { write: () => true, destroyed: false };
  hub.clients.add(client as unknown as ServerResponse);
  const row = { code: "es" as const, eventId: "1", text: "Una frase.", final: true };
  hub.add(row);
  expect(hub.demand).toBe(1);
  expect(hub.snapshot.rows.length).toBe(1);
  client.destroyed = true;
  expect(hub.demand).toBe(0);
  expect(hub.snapshot.rows.length).toBe(0);
  hub.add({ ...row, text: "Otra frase." });
  expect(hub.snapshot.rows[0].text).toBe("Otra frase.");
});
