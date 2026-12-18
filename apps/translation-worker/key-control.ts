import { tuning } from "../../packages/contracts/tuning.ts";
import { voiceModel } from "../../packages/contracts/models.ts";
import { randomUUID } from "node:crypto";
import { testJob, testResult } from "../../packages/contracts/worship.ts";
import { translate, Spend } from "../../packages/providers/enhanced.ts";
import { aiInput } from "../../packages/contracts/analysis.ts";
import { reviewSermon } from "../../packages/providers/sermon-review.ts";
import { voice, target } from "../../packages/contracts/worship.ts";
import { preview } from "../../packages/providers/narrator.ts";
import Fastify from "fastify";
import { keyUpdate } from "../../packages/contracts/key.ts";
import type { Trial } from "./credentials.ts";

// Compose-only control port. No plaintext credentials in requests or responses.
export function keyControl(trial: Trial, token: string, request: typeof fetch = fetch) {
  const app = Fastify({ bodyLimit: 4096, requestTimeout: 3500 });
  app.addHook("onRequest", async (req, res) => {
    res.header("cache-control", "no-store");
    if (req.headers.authorization !== `Bearer ${token}`) return res.code(403).send({});
  });
  app.setErrorHandler((_e, _req, res) => res.code(503).send({}));
  const status = () => ({ ...trial.status(), ticket: trial.ticket });
  app.get("/credential", async () => status());
  app.post("/credential", async (req, res) => {
    const change = keyUpdate.safeParse(req.body);
    if (!change.success) return res.code(400).send({});
    const result = trial.update(change.data);
    if (result !== 200) return res.code(result).send({});
    return status();
  });
  app.post("/translation-test", { bodyLimit: 3000000 }, async (req) => {
    const { speech, target, models, profile } = testJob.parse(req.body);
    return trial.sample(async (key) => {
      const start = Date.now(),
        wallet = new Spend(2000000);
      const { text } = await translate(
        { key, safety: randomUUID() },
        { profile, models },
        speech,
        "",
        "",
        "",
        undefined,
        "",
        AbortSignal.timeout(8000),
        wallet,
        request,
        target,
      );
      return testResult.parse({ text, ms: Date.now() - start, micros: wallet.used });
    });
  });
  app.post("/review", { bodyLimit: 800000 }, async (req) => {
    const input = aiInput.parse(req.body);
    return trial.sample((key) => reviewSermon({ key, safety: randomUUID() }, input));
  });
  app.post("/preview", async (req, res) => {
    const id = voice.parse((req.body as { voice?: unknown })?.voice);
    const wave = await trial.sample((key) =>
      preview(
        { key, safety: randomUUID() },
        id,
        target.parse((req.body as { target?: unknown }).target ?? "ru"),
        voiceModel.parse((req.body as { voiceModel?: unknown }).voiceModel),
        tuning.shape.speed.parse((req.body as { speed?: unknown }).speed),
      ),
    );
    return res.type("audio/wav").send(wave);
  });
  return app;
}
