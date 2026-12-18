import type { ServerResponse } from "node:http";
import {
  AudioStream,
  Room,
  RoomEvent,
  TrackKind,
  TrackSource,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from "@livekit/rtc-node";
import { audioEncoder } from "./opus.ts";
import type { Lang } from "../../packages/contracts/index.ts";

// If the local codec fails, reconnect compressed clients with PCM.
let opusAvailable = true;
export function canEncodeOpus() {
  return opusAvailable;
}

// A single subscribe-only participant per requested language. Never accept a
// track ID, participant name, room name or LiveKit token from a phone.
export class LanRelay {
  private readonly clients = new Map<ServerResponse, boolean>();
  private readonly room = new Room();
  private closed = false;
  private active?: RemoteTrack;
  private timer?: ReturnType<typeof setTimeout>;
  private cancel?: () => void;
  constructor(
    readonly code: Lang,
    readonly sid: string,
    private remove: () => void,
    private spoken: Lang = "en",
  ) {}
  get listenerCount() {
    return this.clients.size;
  }
  add(res: ServerResponse, opus: boolean) {
    this.clients.set(res, opus);
    res.on("close", () => {
      this.clients.delete(res);
      if (!this.clients.size) this.close();
    });
  }
  async start(url: string, token: Promise<string>) {
    const match = (pub: RemoteTrackPublication, p: RemoteParticipant) =>
      !this.closed &&
      p.identity === "interpreter" &&
      pub.sid === this.sid &&
      pub.name === (this.code === this.spoken ? `original.${this.code}` : `translation.${this.code}`) &&
      pub.kind === TrackKind.KIND_AUDIO &&
      pub.source === TrackSource.SOURCE_MICROPHONE;
    const subscribe = (pub: RemoteTrackPublication, p: RemoteParticipant) => {
      if (match(pub, p)) pub.setSubscribed(true);
    };
    this.room.on(RoomEvent.TrackPublished, subscribe);
    this.room.on(RoomEvent.TrackSubscribed, (t, pub, p) => {
      if (this.active || !match(pub, p)) return;
      this.active = t;
      clearTimeout(this.timer);
      void this.pump(t)
        .catch(() => {})
        .finally(() => this.close());
    });
    this.room.on(RoomEvent.TrackUnsubscribed, (t) => {
      if (this.active === t) this.close();
    });
    this.room.on(RoomEvent.Disconnected, () => this.close());
    this.timer = setTimeout(() => this.close(), 9000);
    try {
      const jwt = await token;
      if (this.closed) return;
      await this.room.connect(url, jwt, { autoSubscribe: false, dynacast: false });
      if (this.closed) {
        await this.room.disconnect();
        return;
      }
      for (const p of this.room.remoteParticipants.values())
        for (const pub of p.trackPublications.values()) subscribe(pub, p);
    } catch {
      this.close();
    }
  }
  private async pump(track: RemoteTrack) {
    const reader = new AudioStream(track, {
      sampleRate: 24000,
      numChannels: 1,
      frameSizeMs: 20,
    }).getReader();
    this.cancel = () => void reader.cancel().catch(() => {});
    const frames: Buffer[] = [];
    let encoder: Awaited<ReturnType<typeof audioEncoder>> | undefined;
    try {
      while (!this.closed) {
        const { done, value } = await reader.read();
        if (done || this.closed || value.sampleRate !== 24000 || value.channels !== 1) return;
        frames.push(
          Buffer.from(new Uint8Array(value.data.buffer, value.data.byteOffset, value.data.byteLength)),
        );
        if (this.code !== this.spoken && frames.length < 4) continue;
        const pcm = Buffer.concat(frames.splice(0));
        let compressed: Buffer | undefined;
        if (opusAvailable && [...this.clients.values()].some(Boolean)) {
          try {
            encoder ??= await audioEncoder();
            if (this.closed) return;
            compressed = encoder.encode(new Int16Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 2));
          } catch {
            opusAvailable = false;
          }
        }
        for (const [client, opus] of this.clients) {
          if (client.writableEnded || client.destroyed) continue;
          const data = opus ? compressed : pcm;
          if (!data || client.writableLength > (opus ? 2000 : 24000)) client.destroy();
          else client.write(data);
        }
      }
    } finally {
      encoder?.free();
    }
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    this.remove();
    this.cancel?.();
    for (const c of this.clients.keys()) if (!c.writableEnded && !c.destroyed) c.end();
    this.clients.clear();
    void this.room.disconnect().catch(() => {});
  }
}
