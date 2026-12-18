import { ProviderError } from "./narrator.ts";
import type { Failure, VoiceIssue } from "../contracts/index.ts";
import { readFileSync } from "node:fs";
import { WebSocket } from "ws";
import { z } from "zod";
import type { Lang, delta } from "../contracts/index.ts";
import { Framer, resample } from "../audio/index.ts";
import lines from "./samples.json" with { type: "json" };
export type Events = {
  voiceIssue?: (issue: VoiceIssue) => void;
  gap?: () => void;
  played?: (wait: number) => void;
  audio: (frame: Int16Array) => void;
  text: (event: z.infer<typeof delta>) => void;
  fail: (reason: Failure) => void;
};
export interface TranslationProvider {
  connect(signal: AbortSignal): Promise<void>;
  send(pcm: Int16Array): void;
  close(): void;
}
const fixtures = new Map<Lang, Int16Array[]>();
export class Mock implements TranslationProvider {
  private pos = 0;
  private index = 0;
  private clips: Int16Array[] = [];
  private active = false;
  constructor(
    private code: Lang,
    private events: Events,
    private faults: { delay?: number; failAt?: number; duplicate?: boolean } = {},
  ) {}
  async connect(signal: AbortSignal) {
    signal.throwIfAborted();
    this.clips =
      fixtures.get(this.code) ??
      lines[this.code].map((_, i) => {
        if (this.code === "en" || this.code === "de" || this.code === "zh")
          return Int16Array.from({ length: 48000 }, (_, n) =>
            Math.round(3200 * Math.sin((n / 24000) * Math.PI * 880)),
          );
        const b = readFileSync(new URL(`./synthetic/${this.code}${i}.pcm`, import.meta.url));
        return resample(new Int16Array(b.buffer, b.byteOffset, b.length / 2), 22050);
      });
    fixtures.set(this.code, this.clips);
    this.pos = -(this.faults.delay ?? 10);
    this.active = true;
    signal.addEventListener("abort", () => this.close(), { once: true });
  }
  send(_input: Int16Array) {
    if (!this.active || this.pos++ < 0) return;
    if (this.faults.failAt === this.pos) {
      this.close();
      this.events.fail("connection");
      return;
    }
    const n = this.index % this.clips.length;
    const clip = this.clips[n];
    const offset = (this.pos - 1) * 480;
    const words = lines[this.code][n].split(" ");
    const word = Math.floor((offset * words.length) / clip.length);
    if (
      word < words.length &&
      (offset === 0 || Math.floor(((offset - 480) * words.length) / clip.length) < word)
    ) {
      const event = {
        code: this.code,
        text: (word ? " " : "") + words[word],
        eventId: `${this.index}-${word}`,
      };
      this.events.text(event);
      if (this.faults.duplicate) this.events.text(event);
    }
    const frame = new Int16Array(480);
    frame.set(clip.subarray(offset, offset + 480));
    this.events.audio(frame);
    if (offset >= clip.length + 16800) {
      this.index++;
      this.pos = 0;
    }
  }
  close() {
    this.active = false;
  }
}
const endpoint = "wss://api.openai.com/v1/realtime/translations?model=gpt-realtime-translate";
const envelope = z.object({
  type: z.string(),
  event_id: z.string().max(150).optional(),
  elapsed_ms: z.int().nonnegative().nullish(),
});
const ack = z.object({
  session: z.object({ audio: z.object({ output: z.object({ language: z.string() }) }) }),
});
const audio = z.object({
  delta: z.base64().min(1),
  format: z.literal("pcm16").optional(),
  channels: z.literal(1).optional(),
  sample_rate: z.literal(24000).optional(),
});
export class OpenAITranslation implements TranslationProvider {
  private ws?: WebSocket;
  private framer = new Framer();
  private ready = false;
  private closed = false;
  private seen = new Set<string>();
  constructor(
    private code: Lang,
    private events: Events,
    private credentials: { key: string; safety: string },
    private socket = (url: string, headers: Record<string, string>) =>
      new WebSocket(url, {
        headers,
        handshakeTimeout: 8000,
        maxPayload: 1024 * 1024,
        perMessageDeflate: false,
      }),
  ) {}
  async connect(signal: AbortSignal) {
    signal.throwIfAborted();
    if (this.code !== "ru" || !this.credentials.key || !this.credentials.safety || this.ws)
      throw Error("Unsupported smoke configuration");
    const ws = this.socket(endpoint, {
      Authorization: `Bearer ${this.credentials.key}`,
      "OpenAI-Safety-Identifier": this.credentials.safety,
    });
    this.credentials.key = "";
    this.ws = ws;
    return new Promise<void>((resolve, reject) => {
      const fail = (reason: Parameters<Events["fail"]>[0]) => {
        if (this.closed) return;
        const connected = this.ready;
        this.close();
        reject(new ProviderError(reason));
        if (connected) this.events.fail(reason);
      };
      const timeout = setTimeout(() => fail("connection"), 10000);
      const cancel = () => {
        clearTimeout(timeout);
        this.close();
        reject(Error("cancelled"));
      };
      signal.addEventListener("abort", cancel, { once: true });
      ws.on("error", () => fail("connection"));
      ws.on("unexpected-response", (_, res) => {
        res.resume();
        fail(
          res.statusCode === 429
            ? "limit"
            : res.statusCode === 401 || res.statusCode === 403
              ? "access"
              : Number(res.statusCode) >= 500
                ? "connection"
                : "configuration",
        );
      });
      ws.on("close", () => {
        clearTimeout(timeout);
        signal.removeEventListener("abort", cancel);
        fail("connection");
      });
      ws.on("message", (raw) => {
        try {
          const data: unknown = JSON.parse(raw.toString());
          const event = envelope.parse(data);
          if (event.type === "session.closed") {
            ws.close();
            return;
          }
          if (this.closed) return;
          if (event.event_id) {
            if (this.seen.has(event.event_id)) return;
            this.seen.add(event.event_id);
            if (this.seen.size > 512) this.seen.delete(this.seen.values().next().value ?? "");
          }
          if (event.type === "error") {
            const details = z
              .object({ error: z.object({ code: z.string().nullish() }) })
              .safeParse(data);
            const code = details.data?.error.code ?? "";
            fail(
              ["insufficient_quota", "rate_limit_exceeded"].includes(code)
                ? "limit"
                : code === "invalid_api_key"
                  ? "access"
                  : "configuration",
            );
            return;
          }
          if (event.type === "session.created") {
            ws.send(
              JSON.stringify({
                type: "session.update",
                session: { audio: { output: { language: this.code } } },
              }),
            );
          } else if (event.type === "session.updated") {
            if (ack.parse(data).session.audio.output.language !== this.code)
              return fail("configuration");
            this.ready = true;
            clearTimeout(timeout);
            resolve();
          } else if (this.ready && event.type === "session.output_audio.delta") {
            this.framer.push(Buffer.from(audio.parse(data).delta, "base64"), this.events.audio);
          } else if (this.ready && event.type === "session.output_transcript.delta") {
            const text = z.object({ delta: z.string().max(4096) }).parse(data).delta;
            if (text)
              this.events.text({
                code: this.code,
                text,
                eventId: event.event_id,
                elapsed: event.elapsed_ms ?? undefined,
              });
          }
        } catch {
          fail("protocol");
        }
      });
    });
  }
  send(pcm: Int16Array) {
    if (!this.ready || !this.ws || this.closed) return;
    if (this.ws.bufferedAmount > 33000) {
      this.close();
      this.events.fail("overflow");
      return;
    }
    this.ws.send(
      JSON.stringify({
        type: "session.input_audio_buffer.append",
        audio: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString("base64"),
      }),
    );
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.ready = false;
    this.framer.clear();
    const ws = this.ws;
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "session.close" }));
      setTimeout(() => ws.terminate(), 600).unref();
    } else if (ws?.readyState === WebSocket.CONNECTING) ws.terminate();
  }
}
