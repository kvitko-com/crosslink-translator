import { it, expect, vi } from "vitest";
import { WebSocketServer, WebSocket } from "ws";
import { once } from "node:events";
import { OpenAITranslation } from "../../packages/providers/index.ts";
it("waits for Russian configuration, sends PCM and decodes split output and duplicate captions", async () => {
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(server, "listening");
  const address = server.address();
  if (typeof address !== "object" || !address) throw Error();
  let lang = "",
    bytes = 0,
    closed = false;
  server.on("connection", (socket) => {
    const send = (type: string, rest: object = {}) => socket.send(JSON.stringify({ type, ...rest }));
    send("session.created");
    socket.on("message", (raw) => {
      const data = JSON.parse(raw.toString());
      if (data.type === "session.update") {
        lang = data.session.audio.output.language;
        send("session.updated", { session: data.session });
      }
      if (data.type === "session.input_audio_buffer.append") {
        const b = Buffer.from(data.audio, "base64");
        bytes += b.length;
        for (const delta of [b.subarray(0, 7), b.subarray(7)])
          send("session.output_audio.delta", { delta: delta.toString("base64") });
        for (let i = 0; i < 2; i++)
          send("session.output_transcript.delta", {
            delta: "Привет!",
            event_id: "one",
            elapsed_ms: 200,
          });
      }
      if (data.type === "session.close") {
        closed = true;
        send("session.closed");
      }
    });
  });
  const events = { text: vi.fn(), audio: vi.fn(), fail: vi.fn() };
  const provider = new OpenAITranslation(
    "ru",
    events,
    { key: "demo", safety: "test" },
    () => new WebSocket(`ws://127.0.0.1:${address.port}`),
  );
  try {
    const ready = provider.connect(new AbortController().signal);
    const pcm = new Int16Array(480).fill(-512);
    provider.send(pcm);
    await ready;
    provider.send(pcm);
    await vi.waitFor(() => expect(events.text).toHaveBeenCalledTimes(1));
    expect(lang).toBe("ru");
    expect(bytes).toBe(960);
    expect(events.audio.mock.calls[0][0]).toEqual(pcm);
    provider.close();
    await vi.waitFor(() => expect(closed).toBe(true));
    expect(events.fail).not.toHaveBeenCalled();
  } finally {
    provider.close();
    server.close();
  }
});
