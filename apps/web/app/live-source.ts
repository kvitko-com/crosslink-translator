import { Room, RoomEvent, Track } from "livekit-client";
import { grant } from "../../../packages/contracts/index";
import { api, ApiError, service } from "./shared";

// The original input belongs to useInput. A room may go away without stopping it.
// Only the operator's Start path creates a service. All repairs use the original ID.
export class LiveSource {
  private room?: Room;
  private sid = "";
  private closed = false;
  private replacing = false;
  private checking = false;
  private media = false;
  private resumed = false;
  private failedAt = 0;
  private missed?: "network" | "timeout" | "http";
  private attempts = 0;
  private publishedAt = 0;
  private checkTimer?: ReturnType<typeof setTimeout>;
  private mediaTimer?: ReturnType<typeof setTimeout>;
  constructor(
    readonly id: string,
    private track: MediaStreamTrack,
    private status: (value: string) => void,
    private refresh: () => Promise<void>,
    private expectedEpoch?: string,
  ) {}
  private update() {
    if (this.closed) return;
    this.status(
      this.track.readyState === "ended"
        ? "Input disconnected. Stop and select a working input."
        : this.media
          ? "Reconnecting the English source. Some speech may be missed."
          : this.missed
            ? "Studio check-in missed. Retrying automatically…"
            : "",
    );
  }
  private online = () => {
    if (this.media && !this.replacing) void this.reconnect();
    else void this.check();
    void this.refresh();
  };
  async start() {
    await this.publish();
    if (this.closed) return;
    window.addEventListener("online", this.online);
    await this.check();
  }
  private async publish() {
    const ticket = grant.parse(await api(`${service}/${this.id}/token`, {}, "POST", undefined, 3200));
    if (this.closed) return;
    if (this.expectedEpoch && ticket.epoch !== this.expectedEpoch)
      throw Error("Broadcast changed. Refresh the studio.");
    if (this.track.readyState !== "live") throw Error("Input disconnected");
    const previous = this.room;
    this.room = undefined;
    this.sid = "";
    if (previous) await previous.disconnect(false);
    if (this.closed) return;
    const room = new Room({ stopLocalTrackOnUnpublish: false });
    this.room = room;
    const valid = () => !this.closed && this.room === room;
    await room.connect(ticket.url, ticket.token, {
      autoSubscribe: false,
      maxRetries: 0,
      websocketTimeout: 3200,
      peerConnectionTimeout: 4000,
    });
    if (!valid()) return void room.disconnect(false);
    const restrict = () =>
      room.localParticipant.setTrackSubscriptionPermissions(false, [
        { participantIdentity: "interpreter", allowAll: true },
      ]);
    restrict();
    const pub = await room.localParticipant.publishTrack(this.track, {
      name: "source.original",
      source: Track.Source.Microphone,
      dtx: false,
      red: false,
    });
    if (!valid()) return void room.disconnect(false);
    this.sid = pub.trackSid;
    this.publishedAt = performance.now();
    const recovering = (ms: number) => {
      if (!valid()) return;
      this.media = true;
      this.update();
      clearTimeout(this.mediaTimer);
      this.mediaTimer = setTimeout(() => void this.reconnect(), ms);
    };
    room.on(RoomEvent.Reconnecting, () => recovering(4600));
    room.on(RoomEvent.SignalReconnecting, () => recovering(6000));
    room.on(RoomEvent.Disconnected, () => recovering(400));
    const restored = () => {
      if (!valid()) return;
      restrict();
      const current = room.localParticipant.getTrackPublication(Track.Source.Microphone);
      if (!current) return recovering(900);
      clearTimeout(this.mediaTimer);
      this.media = false;
      this.resumed = true;
      this.sid = current.trackSid;
      this.publishedAt = performance.now();
      this.update();
      void this.check();
    };
    room.on(RoomEvent.Reconnected, restored);
    room.on(RoomEvent.LocalTrackPublished, restored);
  }
  repairIfMissing() {
    // A stale poll for the previous track can arrive after a successful repair.
    if (!this.media && performance.now() - this.publishedAt > 3200) void this.reconnect();
  }
  async reconnect() {
    if (this.closed || this.replacing || this.track.readyState !== "live") return;
    clearTimeout(this.mediaTimer);
    this.replacing = this.media = true;
    this.update();
    try {
      await this.publish();
      if (this.closed) return;
      this.media = false;
      this.attempts = 0;
      this.resumed = true;
      this.update();
      void this.check();
    } catch (e) {
      if (this.closed) return;
      void this.refresh();
      if (e instanceof ApiError && [401, 403, 404, 409].includes(e.status)) return;
      if (++this.attempts < 4)
        this.mediaTimer = setTimeout(
          () => void this.reconnect(),
          Math.min(2800, 500 * 2 ** this.attempts) + Math.random() * 250,
        );
      else this.status("Source unavailable. Check the network and reconnect the source.");
    } finally {
      this.replacing = false;
    }
  }
  private async check() {
    if (this.closed || !this.sid || this.checking) return;
    clearTimeout(this.checkTimer);
    this.checking = true;
    const sid = this.sid;
    let delay = 4000;
    try {
      await api(
        `${service}/${this.id}/heartbeat`,
        {
          sid,
          missed: this.missed,
          media: this.resumed,
          duration: this.missed ? Math.min(60000, Math.max(0, Date.now() - this.failedAt)) : undefined,
        },
        "POST",
        undefined,
        2800,
      );
      if (!this.closed && sid === this.sid) {
        if (this.resumed || this.missed) void this.refresh();
        this.missed = undefined;
        this.resumed = false;
        this.update();
      }
    } catch (e) {
      if (this.closed) return;
      void this.refresh();
      if (e instanceof ApiError && [401, 404, 409].includes(e.status)) return;
      if (!this.missed) this.failedAt = Date.now();
      this.missed =
        e instanceof ApiError
          ? "http"
          : e instanceof Error && e.name === "TimeoutError"
            ? "timeout"
            : "network";
      this.update();
      delay = 850 + Math.random() * 300;
    } finally {
      this.checking = false;
      if (!this.closed)
        this.checkTimer = setTimeout(() => void this.check(), sid === this.sid ? delay : 0);
    }
  }
  stop() {
    this.closed = true;
    window.removeEventListener("online", this.online);
    clearTimeout(this.checkTimer);
    clearTimeout(this.mediaTimer);
    void this.room?.disconnect(false);
  }
}
