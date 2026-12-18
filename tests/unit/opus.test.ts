import { createDecoder } from "libopus-wasm";
import { expect, test } from "vitest";
import { audioEncoder } from "../../apps/api/opus.ts";
import { OpusStream, mono, packetBytes, samples } from "../../packages/contracts/opus.ts";

test("one second of voice transport uses 4000 bytes and decodes across arbitrary HTTP boundaries", async () => {
  const enc = await audioEncoder(),
    a = await createDecoder(mono),
    b = await createDecoder(mono);
  try {
    const tone = Int16Array.from({ length: 24000 }, (_, i) =>
      Math.round(14000 * Math.sin((2 * Math.PI * i * 440) / 24000)),
    );
    expect(() => enc.encode(tone.subarray(1))).toThrow("Incomplete");
    const wire = enc.encode(tone);
    expect(wire.length).toBe(4000);
    const stream = new OpusStream(a),
      reference = new OpusStream(b);
    const pieces: Uint8Array[] = [];
    for (let i = 0; i < wire.length; i += 137) pieces.push(stream.read(wire.subarray(i, i + 137)));
    const decoded = Buffer.concat(pieces);
    expect(decoded.length).toBe(tone.byteLength);
    expect(
      decoded.equals(
        Buffer.concat([reference.read(wire.subarray(0, 2000)), reference.read(wire.subarray(2000))]),
      ),
    ).toBe(true);
    expect(new Int16Array(decoded.buffer, decoded.byteOffset, 24000).some((v) => v > 8000)).toBe(true);
  } finally {
    enc.free();
    a.free();
    b.free();
  }
});

test("stalled stream drops whole packets and preserves the next packet boundary", () => {
  const seen: number[] = [];
  const stream = new OpusStream({
    decode(packet) {
      seen.push(packet[0]);
      return new Int16Array(samples);
    },
  });
  const wire = Buffer.concat(Array.from({ length: 36 }, (_, i) => Buffer.alloc(packetBytes, i)));
  expect(stream.read(wire.subarray(0, 13))).toHaveLength(0);
  expect(stream.read(wire.subarray(13, -1))).toHaveLength(30 * samples * 2);
  expect(stream.read(wire.subarray(-1))).toHaveLength(samples * 2);
  expect(seen).toEqual(Array.from({ length: 31 }, (_, i) => i + 5));
  expect(() => new OpusStream({ decode: () => new Int16Array(0) }).read(wire)).toThrow(
    "Invalid Opus frame",
  );
});
