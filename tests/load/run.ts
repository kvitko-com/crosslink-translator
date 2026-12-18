import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "@playwright/test";
import type { RemoteTrackPublication, RemoteParticipant, Room } from "livekit-client";
declare global {
  interface Window {
    LivekitClient: typeof import("livekit-client");
    rooms: Room[];
    meter: AudioContext;
  }
}
import { grant, view } from "../../packages/contracts/index.ts";
import { z } from "zod";
const count = z.coerce
  .number()
  .int()
  .min(1)
  .max(100)
  .parse(process.env.COUNT ?? 20);
const seconds = z.coerce
  .number()
  .int()
  .min(5)
  .max(5400)
  .parse(process.env.SECONDS_TO_RUN ?? 12);
const base = "http://localhost:3000";
const root = `${base}/api/v1`;
const before = view.parse(await (await fetch(`${root}/public/active`)).json());
if (before.provider !== "mock" || !(before.state === "ended" || before.state === "idle"))
  throw Error("Use an idle mock stack");
const browser = await chromium.launch({
  args: ["--autoplay-policy=no-user-gesture-required"],
  channel: process.platform === "darwin" ? "chrome" : undefined,
});
const page = await browser.newPage();
const audience = await browser.newPage();
await audience.goto(`${base}/listen/`);
await audience.addScriptTag({ path: "node_modules/livekit-client/dist/livekit-client.umd.js" });
await audience.exposeFunction("sample", (i: number, ok: boolean) => {
  if (closing) return;
  if (!ok) {
    errors.add(i);
    return;
  }
  energy.add(i);
  heard.set(i, Date.now());
});
await audience.evaluate(() => {
  window.rooms = [];
  window.meter = new AudioContext();
});
const captions = new Set<number>(),
  energy = new Set<number>(),
  heard = new Map<number, number>(),
  errors = new Set<number>();
const cancel = new AbortController();
let closing = false;
async function receive(i: number) {
  const code = ["ru", "es", "fr"][i % 3];
  const session = await fetch(`${root}/listener/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Crosslink": "1", Origin: base },
    body: JSON.stringify({ code, audio: true }),
  });
  const ticket = grant.parse(await session.json());
  const res = await fetch(`${root}/listener/captions/${code}`, {
    headers: { Cookie: session.headers.get("set-cookie")?.split(";")[0] ?? "" },
    signal: cancel.signal,
  });
  const reader = res.body?.getReader();
  if (!res.ok || !reader) throw Error("No SSE");
  void (async () => {
    while (!closing) {
      const { done, value } = await reader.read();
      if (done) break;
      if (new TextDecoder().decode(value).includes(`"language":"${code}"`)) captions.add(i);
    }
  })().catch(() => {
    if (!closing) errors.add(i);
  });
  await audience.evaluate(
    async ({ ticket, i }) => {
      const { Room, RoomEvent } = window.LivekitClient;
      const room = new Room();
      window.rooms.push(room);
      const select = (pub: RemoteTrackPublication, p: RemoteParticipant) => {
        if (p.identity === "interpreter" && pub.trackSid === ticket.sid) pub.setSubscribed(true);
      };
      const record = (value: boolean) => Reflect.get(window, "sample")(i, value);
      room.on(RoomEvent.TrackPublished, select);
      room.on(RoomEvent.Disconnected, () => record(false));
      room.on(RoomEvent.TrackSubscribed, (track, pub, p) => {
        if (pub.trackSid !== ticket.sid || p.identity !== "interpreter") {
          record(false);
          return;
        }
        const ctx = window.meter;
        const el = document.createElement("audio");
        el.muted = true;
        track.attach(el);
        document.body.appendChild(el);
        void el.play();
        void ctx.resume();
        const a = ctx.createAnalyser();
        const source = ctx.createMediaStreamSource(new MediaStream([track.mediaStreamTrack]));
        source.connect(a);
        const buf = new Float32Array(2048);
        setInterval(() => {
          a.getFloatTimeDomainData(buf);
          if (buf.some((n) => Math.abs(n) > 0.005)) record(true);
        }, 300);
      });
      await room.connect(ticket.url, ticket.token, { autoSubscribe: false });
      for (const p of room.remoteParticipants.values())
        for (const pub of p.audioTrackPublications.values()) select(pub, p);
    },
    { ticket, i },
  );
}
try {
  await page.goto(base);
  for (const name of ["Spanish", "French"]) await page.getByRole("switch", { name }).click();
  await page.getByText("Start broadcast", { exact: true }).click();
  await page.getByRole("checkbox").check();
  await page.getByText("Start mock broadcast").click();
  await page.locator(".pill.live").waitFor({ timeout: 20000 });
  const t = performance.now();
  for (let i = 0; i < count; i += 5) {
    await Promise.all(Array.from({ length: Math.min(5, count - i) }, (_, n) => receive(i + n)));
  }
  const joinMs = Math.round(performance.now() - t);
  for (let s = 0; s < seconds; s++) {
    await sleep(1000);
    if (s % 10 === 0)
      console.log(
        JSON.stringify({
          second: s + 1,
          audio: energy.size,
          captions: captions.size,
          errors: errors.size,
        }),
      );
  }
  const stats = view.parse(
    await (await page.request.get(`${root}/staff/broadcasts/current`)).json(),
  ).staff;
  const recent = [...heard.values()].filter((t) => Date.now() - t < 5000).length;
  console.log(
    JSON.stringify({
      count,
      seconds,
      joinMs,
      channels: stats?.channels,
      estimate: stats?.listeners,
      audio: energy.size,
      recent,
      captions: captions.size,
      errors: errors.size,
    }),
  );
  if (recent !== count || captions.size !== count || errors.size || stats?.channels.length !== 3)
    process.exitCode = 1;
} finally {
  closing = true;
  cancel.abort();
  await audience.evaluate(() => Promise.allSettled(window.rooms.map((r) => r.disconnect())));
  const stop = page.getByText("Stop broadcast", { exact: true });
  if (await stop.isVisible()) await stop.click();
  await browser.close();
}
