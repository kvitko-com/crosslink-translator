import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { PoolClient } from "pg";
import { z } from "zod";
import type { database } from "../../packages/db/index.ts";
import {
  target,
  type Target,
  editions,
  profile,
  prep,
  plan,
  sermon,
  voice,
  prices,
  type Selection,
  type Recipe,
  testInput,
  testResult,
} from "../../packages/contracts/worship.ts";
import {
  analysisInput,
  aiInput,
  aiResult,
  estimateReview,
  editionName,
  edition,
  standard,
} from "../../packages/contracts/analysis.ts";
import { analyze, forLanguage } from "../../packages/sermon/analysis.ts";
import { seedFor, lookup, installed, passageKeys } from "../../packages/sermon/bible.ts";
type Deny = (code: number, message?: string) => never;
async function getPrefs(sql: PoolClient, church: string, code: Target) {
  const {
    rows: [row],
  } = await sql.query(
    "SELECT data,last_mode,last_voice FROM language_preferences WHERE church_id=$1 AND code=$2",
    [church, code],
  );
  return {
    current: row?.data ? profile.parse(row.data) : seedFor(code),
    mode: row?.last_mode,
    voice: row?.last_voice,
  };
}
import { modelSettings, defaults, baseline } from "../../packages/contracts/models.ts";
export async function models(sql: PoolClient, church: string) {
  const { rows } = await sql.query("SELECT data FROM ai_models WHERE church_id=$1", [church]);
  return modelSettings.parse(rows[0]?.data ?? defaults);
}
export async function loadRecipe(
  sql: PoolClient,
  church: string,
  selected: Selection,
  code: Target,
  deny: Deny,
): Promise<Recipe> {
  const { current } = await getPrefs(sql, church, code);
  if (selected.revision !== current.revision)
    deny(409, "The language settings changed. Reload the studio.");
  let prepared: Recipe["plan"];
  if (selected.sermonId) {
    const {
      rows: [row],
    } = await sql.query("SELECT data FROM sermon_plan WHERE id=$1 AND church_id=$2", [
      selected.sermonId,
      church,
    ]);
    if (
      !row ||
      (!row.data.shared && (row.data.target ?? "ru") !== code) ||
      row.data.revision !== selected.sermonRevision
    )
      deny(409, "The sermon changed. Reload the studio.");
    const { id, revision, ...rest } = sermon.parse(row.data);
    prepared = forLanguage(rest, code);
  }
  await sql.query(
    "INSERT INTO language_preferences(church_id,last_mode,last_voice,code) VALUES($1,$2,$3,$4) ON CONFLICT(church_id,code) DO UPDATE SET last_mode=$2,last_voice=$3",
    [church, selected.mode, selected.voice, code],
  );
  return { profile: current, plan: prepared, models: await models(sql, church) };
}
export function preparation(
  app: FastifyInstance,
  store: ReturnType<typeof database>,
  staff: (req: FastifyRequest, admin?: boolean) => { id: string },
  deny: Deny,
  secret: string,
  live: boolean,
) {
  const path = "/api/v1/staff/preparation";
  const enforce = () => {
    if (!live) deny(409, "Translation settings require live standby.");
  };
  const admin = "/api/v1/admin/models";
  app.get(admin, async (req) => {
    staff(req, true);
    enforce();
    return store.transaction(({ sql, church }) => models(sql, church));
  });
  app.patch(admin, async (req) => {
    const user = staff(req, true);
    enforce();
    const data = modelSettings.parse(req.body);
    return store.transaction(async ({ sql, church, s, audit }) => {
      if (s && s.state !== "ended") deny(409, "Change models in standby.");
      if ((await models(sql, church)).revision !== data.revision)
        deny(409, "Model settings changed. Reopen this section.");
      const next = { ...data, revision: data.revision + 1 };
      await sql.query(
        "INSERT INTO ai_models(church_id,data) VALUES($1,$2) ON CONFLICT(church_id) DO UPDATE SET data=$2",
        [church, next],
      );
      await audit(user.id, "ai_models_changed");
      return next;
    });
  });
  app.post(`${admin}/test`, { config: { rateLimit: { max: 6, timeWindow: 60000 } } }, async (req) => {
    const user = staff(req, true);
    enforce();
    const body = testInput.parse(req.body);
    const profile = await store.transaction(async ({ s, church, sql, audit }) => {
      if (s && s.state !== "ended") deny(409, "Test translations in standby.");
      await audit(user.id, "translation_test_requested");
      return (await getPrefs(sql, church, body.target)).current;
    });
    const result = await fetch("http://worker:4002/translation-test", {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, profile }),
      signal: AbortSignal.timeout(9500),
    });
    if (!result.ok) deny(503, "Test unavailable. Check key and model access or try lower effort.");
    return testResult.parse(await result.json());
  });
  const languageOf = (req: FastifyRequest) =>
    target.parse((req.query as { target?: string }).target ?? "ru");
  async function options(sql: PoolClient, church: string) {
    const {
      rows: [row],
    } = await sql.query("SELECT versions,preferred,prepared_id FROM sermon_options WHERE church_id=$1", [
      church,
    ]);
    return {
      versions: [
        ...new Set([...standard, ...installed, ...editionName.array().parse(row?.versions ?? [])]),
      ],
      installed,
      preferred: edition.parse(row?.preferred ?? "Auto"),
      preparedId: row?.prepared_id ?? undefined,
    };
  }
  app.post(`${path}/versions`, async (req) => {
    const actor = staff(req, true);
    enforce();
    const body = z
      .object({ add: editionName.optional(), preferred: edition.optional() })
      .strict()
      .parse(req.body);
    return store.transaction(async ({ church, sql, audit }) => {
      const current = await options(sql, church);
      const versions = current.versions.filter((v) => !standard.includes(v) && !installed.includes(v));
      if (body.add && !current.versions.some((v) => v.toLowerCase() === body.add?.toLowerCase()))
        versions.push(body.add);
      if (versions.length > 100) deny(400, "Too many version labels.");
      await sql.query(
        "INSERT INTO sermon_options(church_id,versions,preferred) VALUES($1,$2,$3) ON CONFLICT(church_id) DO UPDATE SET versions=$2,preferred=$3",
        [church, JSON.stringify(versions), body.preferred ?? current.preferred],
      );
      await audit(actor.id, "english_versions");
      return options(sql, church);
    });
  });
  app.post(
    `${path}/analyze`,
    { bodyLimit: 800000, config: { rateLimit: { max: 15, timeWindow: 60000 } } },
    async (req) => {
      staff(req);
      enforce();
      const { text, edition } = analysisInput.parse(req.body);
      const { profiles, versions } = await store.transaction(async ({ church, sql }) => ({
        profiles: {
          ru: (await getPrefs(sql, church, "ru")).current,
          es: (await getPrefs(sql, church, "es")).current,
          uk: (await getPrefs(sql, church, "uk")).current,
        },
        versions: (await options(sql, church)).versions,
      }));
      return analyze(text, edition, profiles, versions);
    },
  );
  app.post(
    `${path}/review`,
    { bodyLimit: 800000, config: { rateLimit: { max: 3, timeWindow: 60000 } } },
    async (req) => {
      const user = staff(req);
      enforce();
      const input = aiInput.parse(req.body);
      if (input.estimate !== estimateReview(input.text, input.reviewModel))
        deny(409, "Refresh the review estimate.");
      const headers = { authorization: `Bearer ${secret}` };
      const key = await fetch("http://worker:4002/credential", {
        headers,
        signal: AbortSignal.timeout(1800),
      });
      if (!key.ok || (await key.json()).state !== "saved")
        deny(409, "Save a project key before AI analysis.");
      await store.transaction(async ({ church, sql, s, audit }) => {
        if (s && s.state !== "ended") deny(409, "AI analysis requires standby.");
        const saved = (await models(sql, church)).preparation,
          requested = input.reviewModel ?? baseline;
        if (saved.model !== requested.model || saved.effort !== requested.effort)
          deny(409, "Model changed. Reload preparation before analyzing.");
        await sql.query("INSERT INTO sermon_review_usage(id,church_id,estimate) VALUES($1,$2,$3)", [
          randomUUID(),
          church,
          input.estimate,
        ]);
        await audit(user.id, "sermon_review_requested");
      });
      const result = await fetch("http://worker:4002/review", {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(95000),
      });
      if (!result.ok)
        deny(503, "AI analysis unavailable. Your notes are unchanged. Check usage before retrying.");
      return aiResult.parse(await result.json());
    },
  );
  app.get(path, async (req) => {
    const code = languageOf(req);
    staff(req);
    enforce();
    return store.transaction(async ({ sql, church }) => {
      const { current, mode, voice } = await getPrefs(sql, church, code);
      const { rows } = await sql.query(
        "SELECT data FROM sermon_plan WHERE church_id=$1 AND (COALESCE(data->>'target','ru')=$2 OR data->>'shared'='true') ORDER BY data->>'date' DESC,updated DESC",
        [church, code],
      );
      return prep.parse({
        reviewModel: (await models(sql, church)).preparation,
        ...(await options(sql, church)),
        profile: current,
        sermons: rows.map((r) => r.data),
        defaultMode: mode ?? current.mode,
        defaultVoice: voice ?? current.voice,
      });
    });
  });
  app.post(`${path}/passages`, { bodyLimit: 800000 }, async (req) => {
    staff(req);
    enforce();
    const check = z
      .enum(["english", "mapped"])
      .optional()
      .parse((req.query as { check?: string }).check);
    if (check) {
      const language = languageOf(req);
      return z
        .array(z.string().max(90))
        .max(24000)
        .parse(req.body)
        .map((ref) => (check === "english" ? !!passageKeys(ref).length : lookup(ref, language).mapped));
    }
    return z
      .array(z.string().max(90))
      .max(25)
      .parse(req.body)
      .map((ref) => ({ ...lookup(ref, languageOf(req)), valid: !!passageKeys(ref).length }));
  });
  app.post("/api/v1/admin/languages/:code", { bodyLimit: 1500000 }, async (req) => {
    const user = staff(req, true);
    enforce();
    const code = target.parse((req.params as { code: string }).code);
    const edited = profile.parse(req.body);
    if (edited.bible !== editions[code]) deny(400, "Check Bible edition.");
    return store.transaction(async ({ sql, church, audit }) => {
      const { current } = await getPrefs(sql, church, code);
      if (current.revision !== edited.revision)
        deny(409, "Settings changed in another tab. Reload before saving.");
      const next = { ...edited, revision: current.revision + 1 };
      await sql.query(
        "INSERT INTO language_preferences(church_id,data,code) VALUES($1,$2,$3) ON CONFLICT(church_id,code) DO UPDATE SET data=$2,last_mode=NULL,last_voice=NULL",
        [church, next, code],
      );
      await audit(user.id, `${code}_profile`);
      return next;
    });
  });
  app.get("/api/v1/admin/languages/:code/defaults", async (req) => {
    staff(req, true);
    enforce();
    return seedFor(target.parse((req.params as { code: string }).code));
  });
  app.post(`${path}/sermon`, { bodyLimit: 1200000 }, async (req) => {
    const user = staff(req);
    enforce();
    const { prepare, ...body } = plan
      .extend({
        prepare: z.boolean().optional(),
        id: z.uuid().optional(),
        revision: z.int().nonnegative(),
      })
      .parse(req.body);
    for (const p of body.passages)
      if (body.shared ? !passageKeys(p.ref).length : !lookup(p.ref, body.target).mapped)
        deny(400, "Check the English passage. Use a valid book, chapter and optional verse range.");
    return store.transaction(async ({ sql, church, audit }) => {
      const next = sermon.parse({ ...body, id: body.id ?? randomUUID(), revision: body.revision + 1 });
      if (body.id) {
        const result = await sql.query(
          "UPDATE sermon_plan SET data=$1,updated=now() WHERE id=$2 AND church_id=$3 AND (data->>'revision')::int=$4 AND COALESCE(data->>'target','ru')=$5",
          [next, body.id, church, body.revision, body.target ?? "ru"],
        );
        if (!result.rowCount) deny(409, "This sermon changed. Reload before saving.");
      } else {
        await sql.query("INSERT INTO sermon_plan(id,church_id,data) VALUES($1,$2,$3)", [
          next.id,
          church,
          next,
        ]);
      }
      if (prepare) {
        if (!next.shared) deny(400, "Only shared sermons can be prepared for every language.");
        await sql.query(
          "INSERT INTO sermon_options(church_id,prepared_id) VALUES($1,$2) ON CONFLICT(church_id) DO UPDATE SET prepared_id=$2",
          [church, next.id],
        );
      }
      await audit(user.id, "sermon_saved", next.id);
      return next;
    });
  });
  app.post(`${path}/clear`, async (req) => {
    const actor = staff(req);
    enforce();
    return store.transaction(async ({ church, sql, audit }) => {
      await sql.query("UPDATE sermon_options SET prepared_id=NULL WHERE church_id=$1", [church]);
      await audit(actor.id, "sermon_unassigned");
      return { ok: true };
    });
  });
  app.post(`${path}/delete`, async (req) => {
    const user = staff(req);
    enforce();
    const body = z.object({ id: z.uuid(), revision: z.int().positive() }).strict().parse(req.body);
    return store.transaction(async ({ sql, church, audit, s }) => {
      if (
        s &&
        s.state !== "ended" &&
        (s.selection?.sermonId === body.id ||
          Object.values(s.selections ?? {}).some((x) => x.sermonId === body.id))
      )
        deny(409, "Stop the active service before deleting its sermon.");
      const result = await sql.query(
        "DELETE FROM sermon_plan WHERE id=$1 AND church_id=$2 AND (data->>'revision')::int=$3",
        [body.id, church, body.revision],
      );
      if (!result.rowCount) deny(409, "Reload before deleting this sermon.");
      await audit(user.id, "sermon_deleted", body.id);
      return { ok: true };
    });
  });
  app.post(
    `${path}/preview`,
    { config: { rateLimit: { max: 6, timeWindow: 60000 } } },
    async (req, res) => {
      const user = staff(req);
      enforce();
      const body = z
        .object({ voice, target: target.optional(), confirmed: z.literal(true) })
        .strict()
        .parse(req.body);
      const key = await fetch("http://worker:4002/credential", {
        headers: { authorization: `Bearer ${secret}` },
        signal: AbortSignal.timeout(1800),
      });
      if (!key.ok || (await key.json()).state !== "saved")
        deny(409, "Save an API key in Admin to preview a voice.");
      const previewSettings = await store.transaction(async ({ s, church, sql, audit }) => {
        if (s && s.state !== "ended") deny(409, "Voice preview is available only in standby.");
        const { voiceModel: model, tuning } = await models(sql, church);
        await sql.query("INSERT INTO voice_preview(id,church_id,estimate) VALUES($1,$2,$3)", [
          randomUUID(),
          church,
          model === "gpt-realtime-2.1" ? 35000 : prices.preview,
        ]);
        await audit(user.id, "voice_preview");
        return { voiceModel: model, speed: tuning.speed };
      });
      const sample = await fetch("http://worker:4002/preview", {
        method: "POST",
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: JSON.stringify({ ...body, ...previewSettings }),
        signal: AbortSignal.timeout(19000),
      });
      if (!sample.ok)
        deny(503, "Preview unavailable. Check model access, billing and worker readiness.");
      return res.type("audio/wav").send(Buffer.from(await sample.arrayBuffer()));
    },
  );
}
