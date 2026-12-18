import { mono, opusType, OpusStream } from "../../../packages/contracts/opus";
// Decoded audio is signed 16-bit little-endian mono at 24 kHz. The HTTPS stream can
// split at any byte, even in the middle of a sample. Use the device's output
// sample rate and let Web Audio resample at playback.
function audioSession(type: "playback" | "auto") {
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  try {
    if (session) session.type = type;
  } catch {
    // Some browsers manage the output category themselves.
  }
}

export class LanPlayer {
  private context?: AudioContext;
  private gain?: GainNode;
  private controller?: AbortController;
  private playing = new Set<AudioBufferSourceNode>();
  private cursor = 0;
  private rawOnly = false;
  constructor(private blocked: (v: boolean) => void) {}
  volume(level: number) {
    if (this.gain) this.gain.gain.value = level;
  }
  // Call synchronously from a tap on iOS and Android, including while waiting.
  enable(level: number) {
    try {
      if (this.context?.state === "closed") this.close();
      if (!this.context) audioSession("playback");
      const ctx = this.context ?? new AudioContext();
      if (!this.context) {
        this.context = ctx;
        this.gain = ctx.createGain();
        this.gain.connect(ctx.destination);
        let retried = false;
        ctx.onstatechange = () => {
          if (this.context !== ctx) return;
          this.blocked(ctx.state !== "running");
          if (ctx.state === "running") {
            retried = false;
            return;
          }
          this.clear();
          if (!retried && ctx.state !== "closed") {
            retried = true;
            void ctx.resume().catch(() => {});
          }
        };
      }
      this.volume(level);
      void ctx
        .resume()
        .then(() => {
          if (this.context === ctx) this.blocked(ctx.state !== "running");
        })
        .catch(() => {
          if (this.context === ctx) this.blocked(true);
        });
    } catch {
      this.blocked(true);
    }
  }
  private clear() {
    for (const node of this.playing) node.stop();
    this.playing.clear();
    this.cursor = 0;
  }
  private schedule(bytes: Uint8Array, original: boolean) {
    const ctx = this.context;
    if (!ctx || !this.gain || ctx.state !== "running") {
      this.blocked(true);
      this.clear();
      return;
    }
    if (!bytes.length) return;
    if (this.cursor > ctx.currentTime + (original ? 0.2 : 0.7)) this.clear();
    const pcm = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const data = ctx.createBuffer(1, bytes.length / 2, 24000);
    const out = data.getChannelData(0);
    for (let n = 0; n < out.length; n++) out[n] = pcm.getInt16(n * 2, true) / 32768;
    const player = ctx.createBufferSource();
    player.buffer = data;
    player.connect(this.gain);
    this.playing.add(player);
    player.onended = () => this.playing.delete(player);
    if (this.cursor < ctx.currentTime + 0.008) this.cursor = ctx.currentTime + (original ? 0.06 : 0.16);
    player.start(this.cursor);
    this.cursor += data.duration;
  }
  async stream(url: string, ready: () => void, original = false) {
    this.stop();
    const controller = new AbortController();
    this.controller = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = () => {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), 12000);
    };
    timeout();
    let decoder: import("libopus-wasm").OpusDecoderHandle | undefined;
    try {
      if (!this.rawOnly) {
        try {
          const { createDecoder } = await import("libopus-wasm");
          decoder = await createDecoder(mono);
        } catch {
          this.rawOnly = true;
        }
      }
      if (controller.signal.aborted) return;
      const r = await fetch(url, {
        cache: "no-store",
        signal: controller.signal,
        headers: { "X-Crosslink-Direct": "1", Accept: decoder ? opusType : "application/octet-stream" },
      });
      if (!r.ok || !r.body) return;
      const format = r.headers.get("content-type")?.split(";")[0];
      const compressed = format === opusType && decoder ? new OpusStream(decoder) : undefined;
      if (!compressed && format !== "application/octet-stream") return;
      const reader = r.body.getReader();
      let odd = -1,
        started = false;
      while (!controller.signal.aborted) {
        const { done, value } = await reader.read();
        if (done || controller.signal.aborted) return;
        timeout();
        if (!value.length) continue;
        let bytes: Uint8Array = value;
        if (compressed) {
          try {
            bytes = compressed.read(value);
          } catch {
            this.rawOnly = true;
            return;
          }
          if (!bytes.length) continue;
        }
        if (odd !== -1) {
          bytes = new Uint8Array(value.length + 1);
          bytes[0] = odd;
          bytes.set(value, 1);
          odd = -1;
        }
        if (bytes.length % 2) {
          odd = bytes[bytes.length - 1];
          bytes = bytes.subarray(0, bytes.length - 1);
        }
        const cap = original ? 6720 : 28800;
        this.schedule(bytes.length > cap ? bytes.subarray(bytes.length - cap) : bytes, original);
        if (!started) {
          started = true;
          ready();
        }
      }
    } finally {
      decoder?.free();
      clearTimeout(timer);
      controller.abort();
    }
  }
  stop() {
    this.controller?.abort();
    this.controller = undefined;
    this.clear();
  }
  close() {
    this.stop();
    const ctx = this.context;
    this.context = undefined;
    if (ctx) {
      ctx.onstatechange = null;
      void ctx.close().catch(() => {});
      audioSession("auto");
    }
    this.gain = undefined;
  }
}
