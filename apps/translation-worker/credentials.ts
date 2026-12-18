import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { chmodSync } from "node:fs";
import { z } from "zod";

import { openAIKey, type KeyStatus, type KeyUpdate } from "../../packages/contracts/key.ts";
import type { Vault } from "./vault.ts";

const path = "/tmp/crosslink-trial.sock";
const request = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("arm"),
      key: openAIKey,
      safety: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
    })
    .strict(),
  z.object({ type: z.literal("clear") }).strict(),
]);

export class Trial {
  private revision = randomUUID();
  private sampling = false;
  async sample<T>(run: (key: string) => Promise<T>) {
    if (this.vault?.state !== "saved" || this.room || this.sampling) throw Error("Unavailable");
    this.sampling = true;
    try {
      return await run(this.vault.read());
    } finally {
      this.sampling = false;
    }
  }
  private savedTicket?: string;
  constructor(private readonly vault?: Vault) {}
  private pending?: { key: string; safety: string; id: string; expires: number };
  private room?: string;
  get ticket() {
    if (this.sampling) return undefined;
    if (!this.room && this.pending && performance.now() >= this.pending.expires) this.clear();
    if (this.vault?.state === "saved") {
      this.savedTicket ??= randomUUID();
      return this.savedTicket;
    }
    return this.pending?.id;
  }
  get state(): KeyStatus["state"] {
    if (this.pending && this.ticket) return "temporary";
    return this.vault?.state ?? "empty";
  }
  status(): KeyStatus {
    if (!this.vault) throw Error("Key management unavailable");
    return {
      state: this.state,
      revision: this.revision,
      publicKey: this.vault.publicKey,
      updated: this.vault.updated,
    };
  }
  update(change: KeyUpdate) {
    if (!this.vault || this.sampling || this.room || this.status().revision !== change.revision)
      return 409;
    if (!this.vault.update(change)) return 400;
    this.clear();
    return 200;
  }
  take(room: string) {
    if (!this.ticket || this.room) throw Error("No unused session");
    if (this.vault?.state === "saved") {
      const key = this.vault.read();
      this.room = room;
      return { key, safety: randomUUID() };
    }
    if (!this.pending) throw Error("No unused session");
    this.room = room;
    const { key, safety } = this.pending;
    this.pending.key = "";
    return { key, safety };
  }
  clear() {
    this.savedTicket = undefined;
    this.revision = randomUUID();
    this.pending = undefined;
    this.room = undefined;
  }
  handle(payload: string) {
    if (this.vault && this.vault.state !== "empty") return "Manage the saved API key in Admin.";
    if (this.room) return "Stop the current broadcast first.";
    try {
      const data = request.parse(JSON.parse(payload));
      if (data.type === "clear") {
        this.clear();
        return "OK";
      }
      this.revision = randomUUID();
      this.pending = {
        id: randomUUID(),
        key: data.key,
        safety: data.safety,
        expires: performance.now() + 900000,
      };
      return "OK";
    } catch {
      return "Invalid input. Use a project API key and try again.";
    }
  }
  // Only a process running inside this worker can open the socket. No HTTP or host port.
  listen() {
    const server = createServer({ allowHalfOpen: true }, (socket) => {
      let content = "";
      socket.setTimeout(4000, () => socket.destroy());
      socket.on("error", () => socket.destroy());
      socket.setEncoding("utf8");
      socket.on("data", (chunk) => {
        content += chunk;
        if (content.length > 1600) socket.destroy();
      });
      socket.on("end", () => {
        if (!socket.destroyed) socket.end(this.handle(content));
        content = "";
      });
    });
    server.listen(path, () => chmodSync(path, 0o600));
    return server;
  }
}
