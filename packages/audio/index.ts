import { AudioFrame, AudioResampler, AudioResamplerQuality } from "@livekit/rtc-node";
export const rate = 24000;
export const frameSize = 480;
export function downmix(data: Int16Array, channels: number) {
  if (channels === 1) return data;
  if (channels !== 2 || data.length % 2) throw Error("Invalid stereo frame");
  const mono = new Int16Array(data.length / 2);
  for (let i = 0; i < mono.length; i++) mono[i] = Math.round((data[i * 2] + data[i * 2 + 1]) / 2);
  return mono;
}
export function resample(data: Int16Array, hz: number) {
  const r = new AudioResampler(hz, rate, 1, AudioResamplerQuality.HIGH);
  try {
    const output = [...r.push(new AudioFrame(data, hz, 1, data.length)), ...r.flush()];
    const result = new Int16Array(output.reduce((n, f) => n + f.samplesPerChannel, 0));
    let offset = 0;
    for (const f of output) {
      result.set(f.data, offset);
      offset += f.samplesPerChannel;
    }
    return result;
  } finally {
    r.close();
  }
}
export class Framer {
  private pending = Buffer.alloc(0);
  push(bytes: Buffer, send: (frame: Int16Array) => void) {
    const buf = Buffer.concat([this.pending, bytes]);
    let offset = 0;
    for (; offset + frameSize * 2 <= buf.length; offset += frameSize * 2) {
      const pcm = new Int16Array(frameSize);
      for (let i = 0; i < frameSize; i++) pcm[i] = buf.readInt16LE(offset + 2 * i);
      send(pcm);
    }
    this.pending = Buffer.from(buf.subarray(offset));
  }
  clear() {
    this.pending = Buffer.alloc(0);
  }
}
export class OutputQueue {
  frames: Int16Array[] = [];
  gaps = 0;
  get ms() {
    return this.frames.length * 20;
  }
  add(data: Int16Array) {
    if (this.ms >= 1000) {
      this.gaps++;
      this.frames = [];
    }
    this.frames.push(data);
  }
  take() {
    return this.frames.shift();
  }
  clear() {
    this.frames = [];
  }
}
