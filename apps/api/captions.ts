import type { ServerResponse } from "node:http";
import type { z } from "zod";
import { type Caption, type Lang, type delta, reduceCaption } from "../../packages/contracts/index.ts";
export class CaptionHub {
  private rows: Caption[] = [];
  private seen = new Set<string>();
  clients = new Set<ServerResponse>();
  private seq = 0;
  private segment = 0;
  private pending = "";
  private since = 0;
  constructor(
    private lang: Lang,
    private generation: number,
  ) {}
  get snapshot() {
    this.rows = this.rows.filter((x) => Date.now() - x.serverTimeMs < 120000);
    return { generation: this.generation, sequence: this.seq, rows: this.rows };
  }
  add(event: z.infer<typeof delta>) {
    if (event.eventId) {
      if (this.seen.has(event.eventId)) return;
      this.seen.add(event.eventId);
      if (this.seen.size > 400) this.seen.delete(this.seen.values().next().value ?? "");
    }
    if (event.final) {
      if (this.pending) this.commit(true);
      this.pending = event.text;
      this.commit(true, event.elapsed, event.reference);
      return;
    }
    for (const char of event.text) {
      if (!this.pending) {
        if (!char.trim()) continue;
        this.since = Date.now();
      }
      this.pending += char;
      if (this.pending.length >= 319 || /[.!?。？！\n]/u.test(char)) this.commit(true, event.elapsed);
    }
    if (this.pending) this.commit(false, event.elapsed);
  }
  get demand() {
    for (const client of this.clients)
      if (client.destroyed || client.writableEnded) this.clients.delete(client);
    if (!this.clients.size) {
      this.rows = [];
      this.pending = "";
      this.seen.clear();
    }
    return this.clients.size;
  }
  tick() {
    if (this.pending && Date.now() - this.since > 8000) this.commit(true);
    void this.snapshot;
  }
  private commit(final: boolean, elapsed?: number, reference?: string) {
    const entry: Caption = {
      version: 1,
      generation: this.generation,
      sequence: ++this.seq,
      segmentId: this.segment,
      language: this.lang,
      text: this.pending,
      status: final ? "final" : "partial",
      serverTimeMs: Date.now(),
      providerElapsedMs: elapsed,
      reference,
    };
    if (final) {
      this.pending = "";
      this.segment++;
    }
    this.rows = reduceCaption(this.rows, entry);
    this.emit("caption", entry);
  }
  emit(type: string, payload: unknown) {
    for (const c of this.clients) {
      // end() marks the response unwritable before its asynchronous close event.
      if (c.writableEnded || c.destroyed) {
        this.clients.delete(c);
        continue;
      }
      if (c.writableLength > 64000) {
        c.destroy();
        this.clients.delete(c);
        continue;
      }
      c.write(`id: ${this.seq}\nevent: ${type}\ndata: ${JSON.stringify(payload)}\n\n`);
    }
  }
  end() {
    this.emit("broadcast-status", { active: false });
    for (const c of this.clients) c.end();
    this.clients.clear();
    this.rows = [];
    this.pending = "";
  }
}
