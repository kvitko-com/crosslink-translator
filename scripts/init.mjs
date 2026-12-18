import { randomBytes, generateKeyPairSync } from "node:crypto";
import { existsSync, writeFileSync, readFileSync, chmodSync, chownSync } from "node:fs";
const key = () => randomBytes(32).toString("hex");
const path = "/settings/local.json";
if (!existsSync(path))
  writeFileSync(path, JSON.stringify({ db: key(), rtc: key(), session: key(), worker: key() }), {
    flag: "wx",
    mode: 0o644,
  });
const settings = JSON.parse(readFileSync(path, "utf8"));
writeFileSync("/pgpass/password", settings.db);
writeFileSync("/media/keys.yaml", `crosslink: ${settings.rtc}\n`);
chmodSync("/media/keys.yaml", 0o600);
writeFileSync("/worker/token", settings.worker);

// Never regenerate the worker's decryption key on a normal restart.
const identity = "/worker/vault.pem";
if (!existsSync(identity)) {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 3072 });
  writeFileSync(identity, privateKey.export({ type: "pkcs8", format: "pem" }), {
    flag: "wx",
    mode: 0o600,
  });
}
chownSync(identity, 1000, 1000);
