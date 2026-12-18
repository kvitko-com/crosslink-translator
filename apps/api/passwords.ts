import { randomBytes, scrypt, timingSafeEqual, randomUUID } from "node:crypto";
import { chmod, rm } from "node:fs/promises";
import Fastify from "fastify";
import type { database } from "../../packages/db/index.ts";

type Role = "admin" | "broadcaster";
function derive(password: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password.normalize("NFC"),
      salt,
      64,
      { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key)),
    ),
  );
}

export function passwords(store: ReturnType<typeof database>, revoke: (role?: Role) => void) {
  let busy = false;
  // Bound scrypt memory and serialize logins with password rotation.
  async function exclusive<T>(fn: () => Promise<T>) {
    if (busy) return;
    busy = true;
    try {
      return await fn();
    } finally {
      busy = false;
    }
  }
  async function verify(role: Role, password: string) {
    const {
      rows: [row],
    } = await store.db.query(
      "SELECT salt,verifier FROM local_staff WHERE church_id=(SELECT id FROM church WHERE slug='local') AND role=$1",
      [role],
    );
    return !!row && timingSafeEqual(row.verifier, await derive(password, row.salt));
  }
  async function change(role: Role, password: string, actor?: string) {
    const length = [...password.normalize("NFC")].length;
    if (length < 15 || length > 128 || !password.trim())
      return "Use a password of 15 to 128 characters.";
    const salt = randomBytes(16),
      verifier = await derive(password, salt);
    const saved = await store.transaction(async ({ s, sql, church, audit }) => {
      if (s && s.state !== "ended") return false;
      await sql.query(
        "INSERT INTO local_staff(church_id,role,salt,verifier) VALUES($1,$2,$3,$4) ON CONFLICT(church_id,role) DO UPDATE SET salt=excluded.salt, verifier=excluded.verifier",
        [church, role, salt, verifier],
      );
      await audit(actor ?? randomUUID(), actor ? `password_changed_${role}` : "local_admin_reset");
      return true;
    });
    if (!saved) return "End the broadcast before changing passwords.";
    revoke(role === "admin" ? undefined : role);
    return "";
  }
  async function recovery() {
    // Private to the API container. No TCP route for setup or forgotten passwords.
    const path = "/tmp/crosslink-admin.sock";
    const local = Fastify({ bodyLimit: 4096 });
    local.post("/", async (req, res) => {
      const password = req.body;
      if (typeof password !== "string") return res.code(400).send("Invalid input");
      const result = await exclusive(() => change("admin", password));
      if (result !== "") return res.code(409).send(result ?? "Sign-in in progress. Try again.");
      return "Admin password saved. Sign in on the operator Mac.";
    });
    await rm(path, { force: true });
    await local.listen({ path });
    await chmod(path, 0o600);
    return local;
  }
  return { verify, change, exclusive, recovery };
}
