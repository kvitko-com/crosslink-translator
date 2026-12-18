import { it, expect, vi } from "vitest";
import { Framer, resample, downmix, OutputQueue } from "../../packages/audio/index.ts";
import { Mock } from "../../packages/providers/index.ts";
it.each([44100, 48000])("preserves 10 seconds of %i Hz audio", (hz) => {
  const mono = resample(
    Int16Array.from({ length: hz * 10 }, (_, i) => Math.sin((i * 880 * Math.PI) / hz) * 12000),
    hz,
  );
  expect(Math.abs(mono.length - 240000)).toBeLessThanOrEqual(1);
  expect(mono.some((x) => x > 11000)).toBe(true);
});
it("mixes opposed stereo peaks without overflow", () => {
  expect([...downmix(new Int16Array([32767, -32767, -32768, -32768]), 2)]).toEqual([0, -32768]);
});
it("frames little endian audio across odd chunk boundaries", () => {
  const f = new Framer(),
    q = new OutputQueue();
  const b = Buffer.alloc(51 * 960);
  b.writeInt16LE(-512, 50 * 960);
  for (let i = 0; i < b.length; i += 137) f.push(b.subarray(i, i + 137), (data) => q.add(data));
  expect(q.ms).toBe(20);
  expect(q.gaps).toBe(1);
  expect(q.take()?.[0]).toBe(-512);
});
it("produces Russian speech and terminates on abort", async () => {
  const out = { text: vi.fn(), audio: vi.fn(), fail: vi.fn() };
  const mock = new Mock("ru", out);
  const c = new AbortController();
  await mock.connect(c.signal);
  for (let i = 0; i < 80; i++) mock.send(new Int16Array(480));
  expect(out.text.mock.calls[0][0].text).toBe("Добро");
  expect(out.audio.mock.calls.some(([a]) => a.some((v: number) => v > 0))).toBe(true);
  c.abort();
  mock.send(new Int16Array(480));
  expect(out.audio).toHaveBeenCalledTimes(70);
});
