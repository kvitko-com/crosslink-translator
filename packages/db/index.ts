import pg from "pg";
import { readFileSync } from "node:fs";
import { defaults, prefs, service, type Service, type Settings, estimated } from "../contracts/index.ts";

export function database(password: string) {
  const db = new pg.Pool({
    host: "db",
    database: "crosslink",
    user: "crosslink",
    password,
    max: 8,
    connectionTimeoutMillis: 2500,
    statement_timeout: 3000,
  });
  db.on("error", () => console.error('{"code":"DB_OFFLINE"}'));
  async function migrate() {
    await db.query(readFileSync(new URL("./migrations/001.sql", import.meta.url), "utf8"));
    await db.query("INSERT INTO church(slug,settings) VALUES ('local',$1) ON CONFLICT DO NOTHING", [
      defaults,
    ]);
    await db.query("DELETE FROM diagnostic WHERE created < now()-interval '14 days'");
    await db.query("DELETE FROM audit WHERE created < now()-interval '90 days'");
    await db.query("DELETE FROM broadcast WHERE ended < now()-interval '12 months'");
  }
  async function current() {
    const {
      rows: [row],
    } = await db.query(
      "SELECT settings,(SELECT state FROM broadcast WHERE church_id=church.id ORDER BY created DESC LIMIT 1) AS state FROM church WHERE slug='local'",
    );
    return { settings: prefs.parse(row.settings), s: row.state ? service.parse(row.state) : null };
  }
  async function transaction<T>(
    fn: (ctx: {
      s: Service | null;
      settings: Settings;
      sql: pg.PoolClient;
      church: string;
      save: (b: Service) => Promise<void>;
      audit: (actor: string, action: string, id?: string) => Promise<void>;
    }) => Promise<T>,
  ) {
    const sql = await db.connect();
    try {
      await sql.query("BEGIN");
      const {
        rows: [row],
      } = await sql.query("SELECT id,settings FROM church WHERE slug='local' FOR UPDATE");
      const church: string = row.id;
      const {
        rows: [last],
      } = await sql.query(
        "SELECT state FROM broadcast WHERE church_id=$1 ORDER BY created DESC LIMIT 1",
        [church],
      );
      const s = last ? service.parse(last.state) : null;
      const previous = s?.events?.slice() ?? [],
        previousState = s?.state;
      const records: { kind: string; ref: string; detail: object }[] = [];
      const result = await fn({
        s,
        settings: prefs.parse(row.settings),
        church,
        sql,
        async save(b) {
          service.parse(b);
          if (b.id !== last?.state.id) records.push({ kind: "service_start", ref: b.id, detail: {} });
          for (const e of b.events ?? [])
            if (!previous.includes(e))
              records.push({
                kind: e.kind,
                ref: b.id,
                detail: { code: e.code, failure: e.failure, duration: e.duration },
              });
          if (b.state === "ended" && previousState !== "ended") {
            const channels = Object.values(b.performance?.channels ?? {});
            const played = channels.reduce((n, c) => n + c.played, 0);
            const average = played
              ? Math.round(channels.reduce((n, c) => n + c.wait, 0) / played)
              : undefined;
            const gaps = channels.reduce((n, c) => n + c.gaps, 0);
            records.push({
              kind: "service_end",
              ref: b.id,
              detail: { reason: b.reason, duration: b.used, peak: b.performance?.peak, average, gaps },
            });
          }
          const ended = b.state === "ended";
          await sql.query(
            "INSERT INTO broadcast(id,church_id,request_key,state,cost,reserved,ended) VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $7 THEN now() END) ON CONFLICT(id) DO UPDATE SET state=EXCLUDED.state, cost=EXCLUDED.cost, ended=EXCLUDED.ended, reserved=EXCLUDED.reserved",
            [
              b.id,
              church,
              b.key,
              b,
              estimated(b, b.used + (b.activeSince ? Date.now() - b.activeSince : 0)),
              ended ? 0 : b.budget,
              ended,
            ],
          );
        },
        async audit(actor, action, id) {
          await sql.query("INSERT INTO audit(church_id,actor,action,resource) VALUES($1,$2,$3,$4)", [
            church,
            actor,
            action,
            id,
          ]);
        },
      });
      await sql.query("COMMIT");
      // Diagnostics must never roll back a service change.
      if (records.length)
        void db
          .query(
            `INSERT INTO diagnostic(church_id,broadcast_id,kind,detail)
 SELECT $1,ref::uuid,kind,detail FROM jsonb_to_recordset($2::jsonb) AS e(ref text,kind text,detail jsonb)`,
            [church, JSON.stringify(records)],
          )
          .catch(() => console.warn('{"code":"DIAGNOSTICS_UNAVAILABLE"}'));
      return result;
    } catch (error) {
      await sql.query("ROLLBACK");
      throw error;
    } finally {
      sql.release();
    }
  }
  return { db, migrate, current, transaction };
}
