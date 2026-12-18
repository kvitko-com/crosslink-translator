import { defaults } from "../../packages/contracts/models.ts";
import { seedFor } from "../../packages/sermon/bible.ts";
import { it, expect, afterEach } from "vitest";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Trial } from "../../apps/translation-worker/credentials.ts";
import { Vault } from "../../apps/translation-worker/vault.ts";
import { keyControl } from "../../apps/translation-worker/key-control.ts";
import { sealKey, keyStatus } from "../../packages/contracts/key.ts";
const pair = generateKeyPairSync("rsa", { modulusLength: 3072 });
const identity = Buffer.from(pair.privateKey.export({ format: "pem", type: "pkcs8" }));
const folders: string[] = [];
function file() {
  const folder = mkdtempSync(join(tmpdir(), "crosslink-key-"));
  folders.push(folder);
  return join(folder, "openai.json");
}
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const fixture = () => ["sk", randomBytes(64).toString("hex")].join("-");
it("keeps only sealed data, issues a fresh ticket for each confirmed use and removes the saved key", async () => {
  const path = file();
  const first = new Trial(new Vault(path, identity));
  const raw = fixture();
  const stored = first.status();
  const sealed = await sealKey(raw, stored.publicKey);
  expect(first.update({ action: "save", sealed, revision: stored.revision })).toBe(200);
  expect(readFileSync(path, "utf8").includes(raw)).toBe(false);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  const restored = new Trial(new Vault(path, identity));
  expect(restored.state).toBe("saved");
  const ticket = restored.ticket;
  expect(restored.take("one").key === raw).toBe(true);
  expect(restored.update({ action: "remove", revision: restored.status().revision })).toBe(409);
  expect(() => restored.take("one")).toThrow();
  restored.clear();
  expect(restored.ticket).not.toBe(ticket);
  expect(restored.take("two").key === raw).toBe(true);
  restored.clear();
  expect(restored.update({ action: "remove", revision: restored.status().revision })).toBe(200);
  expect(existsSync(path)).toBe(false);
  expect(restored.ticket).toBeUndefined();
});
it("rejects a tampered replacement, stale change and invalid input, and fails closed on unreadable data", async () => {
  const path = file();
  const t = new Trial(new Vault(path, identity));
  const raw = fixture(),
    next = fixture();
  const { revision, publicKey } = t.status();
  const sealed = await sealKey(raw, publicKey);
  expect(t.update({ action: "save", sealed, revision })).toBe(200);
  expect(t.update({ action: "remove", revision })).toBe(409);
  const updated = t.status().revision;
  const replacement = await sealKey(next, publicKey);
  expect(
    t.update({ action: "save", sealed: { ...replacement, wrapped: sealed.wrapped }, revision: updated }),
  ).toBe(400);
  expect(new Vault(path, identity).read() === raw).toBe(true);
  expect(t.update({ action: "save", sealed: replacement, revision: updated })).toBe(200);
  expect(new Vault(path, identity).read() === next).toBe(true);
  await expect(sealKey("bad", publicKey)).rejects.toThrow();
  writeFileSync(path, "bad data");
  const corrupt = new Trial(new Vault(path, identity));
  expect(corrupt.status().state).toBe("unreadable");
  expect(corrupt.ticket).toBeUndefined();
  expect(corrupt.update({ action: "remove", revision: corrupt.status().revision })).toBe(200);
});
it("requires worker authentication and only returns status and a private trial ticket", async () => {
  const t = new Trial(new Vault(file(), identity));
  const token = randomUUID(),
    headers = { authorization: `Bearer ${token}` };
  const controller = keyControl(t, token, async () =>
    Response.json({
      choices: [{ message: { content: JSON.stringify({ translation: "Спасибо", quote: "" }) } }],
    }),
  );
  const url = "/credential";
  try {
    expect((await controller.inject({ url })).statusCode).toBe(403);
    const status = keyStatus.parse((await controller.inject({ url, headers })).json());
    const raw = fixture(),
      sealed = await sealKey(raw, status.publicKey);
    const response = await controller.inject({
      url,
      method: "POST",
      headers,
      payload: { action: "save", revision: status.revision, sealed },
    });
    expect(response.statusCode).toBe(200);
    expect(response.body.includes(raw) || response.body.includes(sealed.data)).toBe(false);
    const safe = keyStatus.parse(response.json());
    expect(safe.state).toBe("saved");
    expect(safe).not.toHaveProperty("ticket");
    const payload = {
      models: defaults,
      profile: seedFor("ru"),
      target: "ru",
      speech: "Thanks.",
      confirmed: true,
    };
    expect(JSON.stringify(payload).length).toBeGreaterThan(4096);
    const sample = await controller.inject({
      url: "/translation-test",
      method: "POST",
      headers,
      payload,
    });
    expect(sample.statusCode).toBe(200);
    expect(sample.json().text).toBe("Спасибо");
    expect(sample.body.includes(raw)).toBe(false);
    expect(t.handle(JSON.stringify({ type: "clear" }))).toContain("Admin");
  } finally {
    await controller.close();
  }
});
