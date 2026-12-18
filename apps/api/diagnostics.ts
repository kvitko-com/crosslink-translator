import type { database } from "../../packages/db/index.ts";
import { z } from "zod";
type Store = ReturnType<typeof database>;
const paging = z.object({ page: z.coerce.number().int().min(1).max(1000000).default(1) });
export async function history(store: Store, query: unknown, logs = false) {
  const { page } = paging.parse(query);
  const { rows } = await store.db.query(
    logs
      ? `SELECT id,created,left(broadcast_id::text,8) AS ref,kind,detail FROM diagnostic
 WHERE church_id=(SELECT id FROM church WHERE slug='local') AND created>now()-interval '14 days'
 ORDER BY created DESC,id DESC LIMIT 11 OFFSET $1`
      : `SELECT left(id::text,8) AS ref,state->>'title' AS title,created,ended,cost::bigint::float8 AS cost,
 coalesce(state->>'spoken','en') AS spoken,state->'languages' AS languages,state->>'provider' AS provider,state->>'reason' AS reason,
 state->'performance' AS performance,state->>'input' AS input,
 (state->>'used')::bigint+CASE WHEN (state->>'activeSince')::bigint>0 THEN
 GREATEST(0,(extract(epoch from now())*1000)::bigint-(state->>'activeSince')::bigint) ELSE 0 END AS duration
 FROM broadcast WHERE church_id=(SELECT id FROM church WHERE slug='local')
 AND (ended IS NULL OR ended>now()-interval '12 months') ORDER BY created DESC,id DESC LIMIT 11 OFFSET $1`,
    [(page - 1) * 10],
  );
  return { more: rows.length > 10, rows: rows.slice(0, 10) };
}
type SystemCode =
  | "api_start"
  | "api_stop"
  | "unclean_restart"
  | "worker_offline"
  | "worker_back"
  | "worker_restart"
  | "api_error"
  | "preview_error"
  | "review_error"
  | "test_error"
  | "dependency_error";
export function diagnostics(store: Store) {
  const last = new Map<SystemCode, number>();
  async function log(kind: SystemCode) {
    if (Date.now() - (last.get(kind) ?? 0) < 10000) return;
    last.set(kind, Date.now());
    try {
      await store.db.query(
        "INSERT INTO diagnostic(church_id,kind) SELECT id,$1 FROM church WHERE slug='local'",
        [kind],
      );
    } catch {
      console.warn('{"code":"DIAGNOSTICS_UNAVAILABLE"}');
    }
  }
  async function startup() {
    const { rows } = await store.db.query(
      "SELECT kind FROM diagnostic WHERE church_id=(SELECT id FROM church WHERE slug='local') AND kind IN ('api_start','api_stop') ORDER BY id DESC LIMIT 1",
    );
    if (rows[0]?.kind === "api_start") await log("unclean_restart");
    await log("api_start");
  }
  return { log, startup };
}
