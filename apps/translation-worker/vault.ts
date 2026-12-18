import {
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  privateDecrypt,
  randomUUID,
  constants,
} from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { z } from "zod";
import { envelope, keyContext, openAIKey, type KeyUpdate } from "../../packages/contracts/key.ts";

type Sealed = z.infer<typeof envelope>;

// Only the worker mounts both the read-only private key and writable encrypted data.
export class Vault {
  private readonly secret;
  readonly publicKey: string;
  private sealed?: Sealed;
  state: "saved" | "unreadable" | "empty" = "empty";
  updated: number | null = null;

  constructor(
    private readonly file: string,
    privateKey: Buffer,
  ) {
    this.secret = createPrivateKey(privateKey);
    this.publicKey = createPublicKey(this.secret)
      .export({ type: "spki", format: "der" })
      .toString("base64");
    if (existsSync(file)) {
      try {
        const data = envelope.parse(JSON.parse(readFileSync(file, "utf8")));
        this.open(data);
        this.sealed = data;
        this.updated = Math.floor(statSync(file).mtimeMs);
        this.state = "saved";
      } catch {
        this.state = "unreadable";
      }
    }
  }
  private open(sealed: Sealed) {
    const aes = privateDecrypt(
      { key: this.secret, oaepHash: "sha256", padding: constants.RSA_PKCS1_OAEP_PADDING },
      Buffer.from(sealed.wrapped, "base64"),
    );
    try {
      const cipher = createDecipheriv("aes-256-gcm", aes, Buffer.from(sealed.iv, "base64"));
      const data = Buffer.from(sealed.data, "base64");
      cipher.setAuthTag(data.subarray(-16));
      cipher.setAAD(Buffer.from(keyContext));
      const plain = Buffer.concat([cipher.update(data.subarray(0, -16)), cipher.final()]);
      try {
        return openAIKey.parse(plain.toString("utf8"));
      } finally {
        plain.fill(0);
      }
    } finally {
      aes.fill(0);
    }
  }
  read() {
    if (!this.sealed) throw Error("No saved key");
    return this.open(this.sealed);
  }
  update(change: KeyUpdate) {
    if (change.action === "remove") {
      rmSync(this.file, { force: true });
      this.sealed = undefined;
      this.updated = null;
      this.state = "empty";
      return true;
    }
    try {
      this.open(change.sealed);
    } catch {
      return false;
    }
    const temp = `${this.file}.${randomUUID()}`;
    try {
      writeFileSync(temp, JSON.stringify(change.sealed), { mode: 0o600, flag: "wx", flush: true });
      renameSync(temp, this.file);
    } finally {
      rmSync(temp, { force: true });
    }
    this.updated = Date.now();
    this.sealed = change.sealed;
    this.state = "saved";
    return true;
  }
}
