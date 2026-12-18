import { ServerResponse, IncomingMessage } from "node:http";
import { Socket } from "node:net";
import { it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { service, reduceCaption, start } from "../../packages/contracts/index.ts";
import { guard, close, elapsed, remaining, cost, measure, observe } from "../../apps/api/lifecycle.ts";
import { CaptionHub } from "../../apps/api/captions.ts";
function current() {
  return service.parse({
    id: randomUUID(),
    owner: randomUUID(),
    room: randomUUID(),
    key: randomUUID(),
    generation: 1,
    title: "Test",
    languages: ["ru"],
    input: "test",
    state: "live",
    created: 1000,
    activeSince: 1000,
    deadline: 301000,
    heartbeat: 1000,
    lastAudio: 1000,
    used: 0,
    budget: 1e6,
    rate: 34000,
    sourceSid: "track",
    worker: "worker",
    lease: 7000,
    channels: [],
    reason: "",
    provider: "mock",
  });
}
it("fences stalled workers, expired sources, and tab closure", () => {
  const s = current();
  expect(guard(s, 6800)).toBeUndefined();
  expect(guard(s, 7001)).toMatch(/Worker/);
  s.lease = 50000;
  expect(guard(s, 16001)).toMatch(/input/);
  s.lastAudio = 20000;
  expect(guard(s, 21001)).toMatch(/Broadcaster/);
});
it("halts before time or budget and does not charge paused wall time", () => {
  const s = current();
  expect(remaining(s, 2000)).toBe(299000);
  expect(guard(s, 296000)).toMatch(/limit/);
  s.budget = 34000;
  expect(remaining(s, 56000)).toBe(5000);
  expect(guard(s, 56000)).toMatch(/limit/);
  close(s, true, "", 4000);
  expect(elapsed(s, 220000)).toBe(3000);
  expect(s.worker).toBe("");
  expect(guard(s, 280000)).toBeUndefined();
  expect(guard(s, 301001)).toMatch(/limit/);
});
it("caps history and ignores duplicate events and stale generations", () => {
  const h = new CaptionHub("ru", 4);
  h.add({ code: "ru", text: "Доб", eventId: "1" });
  h.add({ code: "ru", text: "Доб", eventId: "1" });
  const snapshot = h.snapshot;
  h.add({ code: "ru", text: "ро! 👋", eventId: "2" });
  const rows = h.snapshot.rows;
  expect(rows[0].text).toBe("Добро!");
  expect(rows[1].text).toBe("👋");
  expect(reduceCaption(rows, snapshot.rows[0])).toBe(rows);
  expect(reduceCaption(rows, { ...rows[0], generation: 1, sequence: 99 })).toBe(rows);
  for (let i = 0; i < 50; i++) h.add({ code: "ru", text: " Новая строка." });
  expect(h.snapshot.rows).toHaveLength(30);
  h.end();
  expect(h.snapshot.rows).toHaveLength(0);
});
it("rejects unknown or duplicate language codes, missing confirmation and empty choices", () => {
  const payload = { title: "Test", input: "test", confirmed: true };
  for (const languages of [["ru", "ru"], ["xx"], []])
    expect(start.safeParse({ ...payload, languages }).success).toBe(false);
  expect(start.safeParse({ ...payload, languages: ["ru"], confirmed: false }).success).toBe(false);
});
it("accounts for both rates across switches without renewing the deadline", () => {
  const s = current();
  const change = (at: number, rate: number) => {
    s.priorCost = cost(s, at);
    s.changedAt = elapsed(s, at);
    s.rate = rate;
  };
  change(61000, 180000);
  expect(cost(s, 121000)).toBe(214000);
  change(121000, 34000);
  expect(cost(s, 181000)).toBe(248000);
  expect(remaining(s, 181000)).toBe(120000);
  s.budget = 265000;
  expect(remaining(s, 181000)).toBe(30000);
});
it("keeps exact verse wording in a single caption and clears attribution for commentary", () => {
  const hub = new CaptionHub("ru", 2);
  const event = {
    code: "ru" as const,
    text: "Господь - Пастырь мой; я ни в чем не буду нуждаться:",
    final: true,
    eventId: "a",
    reference: "Псалом 22:1",
  };
  hub.add(event);
  hub.add(event);
  hub.add({ code: "ru", text: "Что это значит?", final: true, uncertain: true });
  expect(hub.snapshot.rows).toHaveLength(2);
  expect(hub.snapshot.rows[0]).toMatchObject({
    reference: event.reference,
    text: event.text,
    status: "final",
  });
  expect(hub.snapshot.rows[1].reference).toBeUndefined();
  expect(hub.snapshot.rows[1]).not.toHaveProperty("uncertain");
});
it("records connection transitions without duplicating them or moving the stop deadline", async () => {
  const { observe, note } = await import("../../apps/api/lifecycle.ts");
  const s = current();
  const channel = {
    code: "ru" as const,
    state: "ready" as const,
    sid: "track",
    samples: 10,
    gaps: 0,
    queueMs: 0,
  };
  s.channels = [channel];
  s.lease = 50000;
  observe(s, 3400, true, 2400, [channel]);
  expect(s.lastAudio).toBe(1000);
  observe(s, 3600, false, 2600, [channel]);
  observe(s, 5500, false, 4500, [channel]);
  expect(guard(s, 16001)).toMatch(/input/);
  observe(s, 6200, true, 50, [{ ...channel, gaps: 1, reconnecting: true, reconnects: 1 }]);
  observe(s, 6700, true, 0, [{ ...channel, gaps: 1, reconnecting: false, reconnects: 1 }]);
  expect(s.sourceLost).toBe(false);
  expect(s.events?.map((x) => x.kind)).toEqual([
    "source_lost",
    "source_back",
    "provider_retry",
    "provider_back",
  ]);
  expect(s.events?.[1].duration).toBe(5200);
  expect(s.deadline).toBe(301000);
  for (let i = 0; i < 55; i++) note(s, "audio_gap", 7000 + i);
  close(s, false, "", 8500);
  expect(s.events?.length).toBe(40);
  expect(s.events?.at(-1)?.at).toBe(7054);
  expect(s.state).toBe("ended");
});

it("skips an expired phone response while sending the final status to other listeners", async () => {
  const hub = new CaptionHub("ru", 1);
  const request = new IncomingMessage(new Socket());
  const phone = new ServerResponse(request);
  const desktop = new ServerResponse(request);
  const errors: Error[] = [];
  phone.on("error", (error) => errors.push(error));
  hub.clients.add(phone);
  hub.clients.add(desktop);
  phone.end();
  hub.end();
  // Node reports a write after end on the next tick.
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(errors).toEqual([]);
  expect(desktop.writableEnded).toBe(true);
  expect(hub.clients.size).toBe(0);
  request.socket.destroy();
});
it("preserves peak audience and phrase timing through repeated reports, retries and stop", () => {
  const s = current();
  s.performance = { peak: 0, channels: {} };
  const channel = {
    code: "ru",
    sid: "track",
    state: "ready",
    epoch: 1,
    queueMs: 0,
    samples: 10,
    gaps: 1,
    pendingPhrases: 2,
    speechMs: 1700,
    phraseWaitMs: 8400,
    timing: { played: 1, wait: 8400, worst: 8400, buffer: 2000, translation: 1100, voiceTime: 3100 },
  } as const;
  for (const [peak, epoch] of [
    [4, 1],
    [3, 1],
    [1, 2],
  ] as const) {
    const rows = [{ ...channel, epoch }];
    measure(s, rows, { ru: peak }, 3000);
    observe(s, 3000, true, 0, rows);
  }
  close(s, false, "", 5000);
  const saved = service.parse(s);
  expect(saved.performance?.peak).toBe(4);
  expect(saved.performance?.channels.ru).toMatchObject({
    played: 2,
    wait: 16800,
    buffer: 4000,
    voiceTime: 6200,
    translation: 2200,
    gaps: 1,
    peak: 4,
    pending: 2,
    speech: 1700,
  });
  expect(saved.channels).toEqual([]);
});
it("keeps both the latest and worst rolling status when a channel recovers", () => {
  const s = current();
  s.performance = { peak: 0, channels: {} };
  for (const status of ["Healthy", "Degraded", "Elevated delay", "Healthy"] as const) {
    measure(
      s,
      [
        {
          code: "ru",
          state: "ready",
          samples: 1,
          queueMs: 0,
          gaps: 0,
          assessment: { status, played: 1, gaps: 0 },
        },
      ],
      { ru: 1 },
      3000,
    );
  }
  close(s, false, "", 5000);
  expect(service.parse(s).performance?.channels.ru).toMatchObject({
    lastHealth: { status: "Healthy" },
    worstHealth: "Degraded",
  });
});
