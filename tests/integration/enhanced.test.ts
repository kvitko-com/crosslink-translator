import { spokenName, language as channelLanguage } from "../../packages/contracts/languages.ts";
import { presets, applyPreset } from "../../packages/contracts/presets.ts";
import { defaults } from "../../packages/contracts/models.ts";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { it, expect, vi } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { Enhanced, Spend } from "../../packages/providers/enhanced.ts";
import { seed } from "../../packages/sermon/bible.ts";
import type { Recipe } from "../../packages/contracts/worship.ts";

it("streams a prepared reading once, pins the voice, ignores late text and suppresses changed speech", async () => {
  const fixture = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(fixture, "listening");
  const port = fixture.address();
  if (typeof port !== "object" || !port) throw Error("No loopback port");
  const recipe: Recipe = {
    profile: seed,
    models: { ...defaults, tuning: { ...defaults.tuning, speed: 130 } },
    plan: {
      title: "Sermon",
      date: "2026-12-13",
      edition: "NASB 1995",
      terms: "",
      names: "Bethany, <invalid>",
      outline: "God's love",
      passages: [{ ref: "John 3:16", edition: "ESV" }],
    },
  };
  const speech = "For God so loved the world.";
  const quote = "Ибо так возлюбил Бог мир";
  const transcript = "conversation.item.input_audio_transcription.";
  let voice = "",
    speed = 0,
    sent = 0,
    reads = 0,
    keywords: string[] = [];
  const inputs: string[] = [];
  fixture.on("connection", (socket) => {
    const send = (type: string, rest: object) => socket.send(JSON.stringify({ type, ...rest }));
    socket.on("message", (raw) => {
      const packet = JSON.parse(raw.toString());
      if (packet.type === "session.update") {
        const s = packet.session;
        if (s.type === "transcription") keywords = s.audio.input.transcription.keywords;
        else {
          voice = s.audio.output.voice;
          speed = s.audio.output.speed;
        }
        send("session.updated", { session: s });
      }
      if (packet.type === "input_audio_buffer.append" && ++sent === 1) {
        send(`${transcript}delta`, { item_id: "one", event_id: "a", delta: "For God so" });
        send(`${transcript}delta`, { item_id: "one", event_id: "a", delta: "For God so" });
        send(`${transcript}completed`, { item_id: "one", transcript: "For God so" });
        send(`${transcript}completed`, { item_id: "one", transcript: "For God so" });
        send(`${transcript}completed`, { item_id: "continuation", transcript: "loved the world." });
      }
      if (packet.type === "input_audio_buffer.commit")
        send(`${transcript}completed`, { item_id: "two", transcript: speech });
      if (packet.type === "response.create") {
        const text = packet.response.input[0].content[0].text;
        inputs.push(text);
        send("response.output_audio.delta", { delta: Buffer.alloc(960, 2).toString("base64") });
        send("response.output_audio_transcript.done", {
          transcript: ++reads === 1 ? text : "Изменённый текст",
        });
        send("response.done", {
          response: { status: "completed", usage: { input_tokens: 70, output_tokens: 50 } },
        });
      }
    });
  });
  const events = { fail: vi.fn(), text: vi.fn(), audio: vi.fn(), gap: vi.fn() };
  const stop = new AbortController();
  const contexts: Record<string, unknown>[] = [];
  const provider = new Enhanced(
    events,
    { key: "loopback", safety: "test" },
    recipe,
    "marin",
    new Spend(),
    false,
    () => new WebSocket(`ws://127.0.0.1:${port.port}`),
    async (_, options) => {
      const body = JSON.parse(String(options?.body));
      contexts.push(JSON.parse(body.messages[1].content));
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ translation: "ordinary", quote }) } }],
      });
    },
  );
  try {
    await provider.connect(stop.signal);
    expect(voice).toBe("marin");
    expect(speed).toBe(1.3);
    expect(keywords).toEqual(["Bethany"]);
    provider.send(new Int16Array(480).fill(800));
    await vi.waitFor(() => expect(events.audio).toHaveBeenCalledTimes(1));
    expect(provider.status().timing.played).toBe(1);
    expect(events.text).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ code: "ru", reference: "Иоанна 3:16", text: quote, final: true }),
    );
    expect(contexts).toHaveLength(1);
    expect(contexts[0]).toMatchObject({
      speech,
      edition: "ESV",
      candidate: { ref: "Иоанна 3:16", edition: "ESV" },
    });
    for (let i = 0; i < 62; i++) provider.send(new Int16Array(480));
    await vi.waitFor(() => expect(events.gap).toHaveBeenCalledTimes(1));
    expect(inputs).toEqual([quote, quote, quote]);
    expect(events.fail).not.toHaveBeenCalled();
    expect(events.audio).toHaveBeenCalledTimes(1);
    stop.abort();
    provider.send(new Int16Array(480));
    await delay(30);
    expect(events.audio).toHaveBeenCalledTimes(1);
  } finally {
    provider.close();
    for (const c of fixture.clients) c.terminate();
    fixture.close();
  }
});

it("associates interleaved speech events with the right phrase in one voice session", async () => {
  const fixture = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(fixture, "listening");
  const port = fixture.address();
  if (typeof port !== "object" || !port) throw Error("No loopback port");
  const { Narrator } = await import("../../packages/providers/narrator.ts");
  const narrator = new Narrator(
    { key: "loopback", safety: "test" },
    "cedar",
    (url) => {
      expect(new URL(url).searchParams.get("model")).toBe("gpt-realtime-2.1");
      return new WebSocket(`ws://127.0.0.1:${port.port}`);
    },
    "ru",
    false,
    "gpt-realtime-2.1",
  );
  fixture.on("connection", (socket) => {
    const send = (type: string, body: object) => socket.send(JSON.stringify({ type, ...body }));
    let n = 0;
    socket.on("message", (raw) => {
      const e = JSON.parse(raw.toString());
      if (e.type === "session.update") send("session.updated", { session: e.session });
      if (e.type !== "response.create") return;
      const id = String(++n);
      send("response.created", { response: { id, metadata: e.response.metadata } });
      if (n !== 3) return;
      for (const i of [3, 1, 2])
        send("response.output_audio.delta", {
          response_id: String(i),
          delta: Buffer.alloc(960, i).toString("base64"),
        });
      for (const i of [2, 3, 1]) {
        send("response.output_audio_transcript.done", { response_id: String(i), transcript: String(i) });
        send("response.done", { response: { id: String(i), status: "completed" } });
      }
    });
  });
  try {
    await narrator.connect(new AbortController().signal, vi.fn());
    const results = await Promise.all(["one", "two", "three"].map((t) => narrator.speak(t)));
    expect(results[0]?.micros).toBe(35000);
    expect(results.map((r) => [r.transcript, r.pcm[0]])).toEqual([
      ["1", 1],
      ["2", 2],
      ["3", 3],
    ]);
  } finally {
    narrator.close();
    for (const c of fixture.clients) c.terminate();
    fixture.close();
  }
});

it.each(channelLanguage.options)(
  "Quick uses one male voice and no separate text request for %s",
  async (code) => {
    const fixture = new WebSocketServer({ host: "127.0.0.1", port: 0 });
    await once(fixture, "listening");
    const address = fixture.address();
    if (typeof address !== "object" || !address) throw Error("No port");
    const translated = {
      ru: "Мир вам.",
      es: "Paz a vosotros.",
      uk: "Мир вам.",
      en: "Peace be with you.",
      fr: "Paix à vous.",
      de: "Friede sei mit euch.",
      pt: "Paz seja convosco.",
      zh: "愿你们平安。",
    }[code];
    const spoken = code === "en" ? "ru" : code === "fr" ? "zh" : "en";
    let actualSource: string[] = [];
    const language = spokenName(code);
    let voice = "",
      instructions = "";
    fixture.on("connection", (socket) => {
      const send = (type: string, fields: object) => socket.send(JSON.stringify({ type, ...fields }));
      socket.on("message", (raw) => {
        const packet = JSON.parse(String(raw));
        if (packet.type === "session.update") {
          if (packet.session.audio.output) voice = packet.session.audio.output.voice;
          else actualSource = packet.session.audio.input.transcription.languages;
          send("session.updated", { session: packet.session });
        }
        if (packet.type === "input_audio_buffer.append")
          send("conversation.item.input_audio_transcription.completed", {
            item_id: "one",
            transcript:
              spoken === "ru"
                ? "Мир вам."
                : spoken === "zh"
                  ? "愿你们平安。"
                  : "Peace to you, brothers and sisters.",
          });
        if (packet.type === "response.create") {
          instructions = packet.response.instructions;
          send("response.output_audio.delta", { delta: Buffer.alloc(960, 4).toString("base64") });
          send("response.output_audio_transcript.done", { transcript: translated });
          send("response.done", {
            response: { status: "completed", usage: { input_tokens: 75, output_tokens: 45 } },
          });
        }
      });
    });
    const api = vi.fn(),
      events = { text: vi.fn(), audio: vi.fn(), fail: vi.fn() };
    const provider = new Enhanced(
      events,
      { key: "fixture", safety: "test" },
      {
        profile: seed,
        models:
          code === "ru"
            ? { ...defaults, tuning: applyPreset(defaults.tuning, presets[defaults.voiceModel][0]) }
            : defaults,
      },
      "cedar",
      new Spend(Infinity),
      false,
      () => new WebSocket(`ws://127.0.0.1:${address.port}`),
      api,
      code,
      true,
      spoken,
    );
    try {
      await provider.connect(new AbortController().signal);
      provider.send(new Int16Array(480).fill(700));
      // A 20 ms synthetic tone followed by the Mini preset’s 180 ms sentence tail.
      await vi.waitFor(() => expect(events.audio).toHaveBeenCalledTimes(code === "ru" ? 10 : 1), {
        timeout: 3000,
      });
      if (code === "ru")
        expect(
          events.audio.mock.calls
            .slice(1)
            .every(([frame]) => frame.every((sample: number) => sample === 0)),
        ).toBe(true);
      expect(voice).toBe("cedar");
      expect(instructions).toContain(language);
      expect(instructions).toContain(spokenName(spoken));
      expect(actualSource).toEqual([spoken]);
      expect(events.text).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ code, text: translated, final: true }),
      );
      expect(api).not.toHaveBeenCalled();
      expect(events.fail).not.toHaveBeenCalled();
    } finally {
      provider.close();
      for (const socket of fixture.clients) socket.terminate();
      fixture.close();
    }
  },
);

it("Quick recovers one incomplete response, keeps the track on one loss and escalates consecutive losses", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("No port");
  let issued = 0,
    requests = 0;
  server.on("connection", (socket) => {
    const send = (type: string, fields: object) => socket.send(JSON.stringify({ type, ...fields }));
    socket.on("message", (raw) => {
      const packet = JSON.parse(raw.toString());
      if (packet.type === "session.update") send("session.updated", { session: packet.session });
      if (packet.type === "input_audio_buffer.append")
        send("conversation.item.input_audio_transcription.completed", {
          item_id: String(++issued),
          transcript: "Peace to you.",
        });
      if (packet.type !== "response.create") return;
      const id = String(++requests);
      send("response.created", { response: { id, metadata: packet.response.metadata } });
      if (requests === 2 || requests === 5) {
        send("response.output_audio.delta", {
          response_id: id,
          delta: Buffer.alloc(960, 5).toString("base64"),
        });
        send("response.output_audio_transcript.done", { response_id: id, transcript: "Мир вам." });
      }
      send("response.done", { response: { id, status: requests === 1 ? "incomplete" : "completed" } });
    });
  });
  const events = { audio: vi.fn(), text: vi.fn(), gap: vi.fn(), fail: vi.fn(), voiceIssue: vi.fn() };
  const provider = new Enhanced(
    events,
    { key: "fixture", safety: "fixture" },
    { profile: seed },
    "cedar",
    new Spend(Infinity),
    false,
    () => new WebSocket(`ws://127.0.0.1:${addr.port}`),
    vi.fn(),
    "ru",
    true,
  );
  const submit = () => provider.send(new Int16Array(480).fill(700));
  try {
    await provider.connect(new AbortController().signal);
    submit();
    await vi.waitFor(() => expect(events.audio).toHaveBeenCalledTimes(1));
    expect(requests).toBe(2);
    expect(events.voiceIssue).toHaveBeenCalledWith("incomplete");
    expect(events.gap).not.toHaveBeenCalled();
    submit();
    await vi.waitFor(() => expect(events.gap).toHaveBeenCalledTimes(1));
    expect(events.voiceIssue).toHaveBeenCalledWith("missing audio");
    expect(provider.status().rejected).toBe(1);
    expect(events.fail).not.toHaveBeenCalled();
    submit();
    await vi.waitFor(() => expect(events.audio).toHaveBeenCalledTimes(2));
    expect(events.text).toHaveBeenCalledTimes(2);
    submit();
    await vi.waitFor(() => expect(events.gap).toHaveBeenCalledTimes(2));
    expect(events.fail).not.toHaveBeenCalled();
    submit();
    await vi.waitFor(() => expect(events.fail).toHaveBeenCalledExactlyOnceWith("narration"));
    expect(requests).toBe(9);
    expect(events.text).toHaveBeenCalledTimes(2);
  } finally {
    provider.close();
    for (const socket of server.clients) socket.terminate();
    server.close();
  }
});
