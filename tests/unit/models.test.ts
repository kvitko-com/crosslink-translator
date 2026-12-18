import { test, expect } from "vitest";
import { choice, defaults, textCost, type ModelSettings } from "../../packages/contracts/models.ts";
import { estimateReview } from "../../packages/contracts/analysis.ts";
import { seedFor } from "../../packages/sermon/bible.ts";
import { translate, Spend } from "../../packages/providers/enhanced.ts";
import { reviewSermon } from "../../packages/providers/sermon-review.ts";
const credential = { key: "synthetic", safety: "unit" };
const term = {
  source: "thank you",
  aliases: "we thank you",
  russian: "благодарим",
  reviewed: true,
  enabled: true,
  context: "",
  pronunciation: "",
};
const live = choice.parse({ model: "gpt-6.1-terra", effort: "low" });
test("only supported combinations pass", () => {
  for (const model of ["gpt-6.2-sol", "gpt-6.3-astra", "custom"])
    expect(choice.safeParse({ model, effort: "none" }).success).toBe(false);
  expect(choice.safeParse({ ...live, endpoint: "outside" }).success).toBe(false);
});
test("exact wording only overrides eligible standalone phrases and counts selected model usage", async () => {
  const wallet = new Spend();
  const request: typeof fetch = async (_, init) => {
    const payload = JSON.parse(String(init?.body));
    expect(payload).toMatchObject({ model: live.model, reasoning_effort: "low", store: false });
    expect(payload.max_completion_tokens).toBeGreaterThan(410);
    expect(payload.messages[0].content).toContain("mandatory wording");
    return Response.json({
      choices: [{ message: { content: JSON.stringify({ translation: "Спасибо", quote: "" }) } }],
      usage: { prompt_tokens: 100, completion_tokens: 30 },
    });
  };
  const sample = (speech: string, t = term, vocabulary: ModelSettings["vocabulary"] = "exact") =>
    translate(
      credential,
      { models: { ...defaults, live, vocabulary }, profile: { ...seedFor("ru"), terms: [t] } },
      speech,
      "",
      "",
      "",
      undefined,
      "",
      AbortSignal.timeout(1000),
      wallet,
      request,
      "ru",
    );
  expect((await sample("Thank you!")).text).toBe(term.russian);
  expect((await sample("We thank you.")).text).toBe(term.russian);
  expect(wallet.used).toBe(0);
  for (const t of [
    { ...term, reviewed: false },
    { ...term, enabled: false },
    { ...term, context: "prayer" },
  ])
    expect((await sample("Thank you", t)).text).toBe("Спасибо");
  await sample("Thank you for coming.");
  await sample("Thank you", term, "required");
  expect(wallet.used).toBe(textCost(live, 100, 30) * 5);
});
test("sermon review uses its own model, effort and estimate", async () => {
  const reviewModel = choice.parse({ model: "gpt-6.2-sol", effort: "high" });
  const text = "Synthetic manuscript";
  const estimate = estimateReview(text, reviewModel);
  const input = { text, confirmed: true as const, estimate, reviewModel, edition: "Auto" };
  const request: typeof fetch = async (_, init) => {
    expect(JSON.parse(String(init?.body))).toMatchObject({
      model: reviewModel.model,
      reasoning_effort: "high",
      store: false,
    });
    return Response.json({
      choices: [
        {
          message: {
            content: JSON.stringify({
              title: "Example",
              summary: "Sample",
              outline: [],
              findings: [],
              translations: {},
            }),
          },
        },
      ],
    });
  };
  expect(estimate).toBeGreaterThan(estimateReview(text) * 20);
  expect((await reviewSermon(credential, input, request)).title).toBe("Example");
  await expect(
    reviewSermon(credential, { ...input, estimate: estimateReview(text) }, request),
  ).rejects.toThrow("Estimate changed");
});
test("legacy settings retain Mini and voice selection is restricted to supported models", async () => {
  const { modelSettings } = await import("../../packages/contracts/models.ts");
  const old = { ...defaults, voiceModel: undefined };
  expect(modelSettings.parse(old).voiceModel).toBe("gpt-realtime-2.1-mini");
  expect(modelSettings.parse({ ...old, voiceModel: "gpt-realtime-2.1" }).voiceModel).toBe(
    "gpt-realtime-2.1",
  );
  expect(modelSettings.safeParse({ ...old, voiceModel: "arbitrary" }).success).toBe(false);
});

test("Enhanced translates a non-English source without injecting an unrelated glossary", async () => {
  const request: typeof fetch = async (_, init) => {
    const body = JSON.parse(String(init?.body));
    expect(body.messages[0].content).toContain("Russian speech into concise natural spoken English");
    expect(JSON.parse(body.messages[1].content)).toMatchObject({
      speech: "Мир вам.",
      glossary: "",
      corrections: [],
    });
    return Response.json({
      choices: [
        { message: { content: JSON.stringify({ translation: "Peace be with you.", quote: "" }) } },
      ],
    });
  };
  const result = await translate(
    credential,
    { profile: { terms: [] } },
    "Мир вам.",
    "",
    "",
    "",
    undefined,
    "",
    AbortSignal.timeout(1500),
    new Spend(),
    request,
    "en",
    "ru",
  );
  expect(result.text).toBe("Peace be with you.");
});
