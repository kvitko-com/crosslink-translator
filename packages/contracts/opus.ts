// Private HTTP format: consecutive 20 ms hard-CBR packets. No container or
// length prefixes. A new packet size or sample rate requires a new media type.
export const opusType = "audio/x-crosslink-opus-v1";
export const mono = { sampleRate: 24000, channels: 1 } as const;
export const samples = 480;
export const packetBytes = 80;
export const encoderOptions = { ...mono, frameSize: samples, bitrate: 32000, vbr: false } as const;

// HTTP can split anywhere or coalesce several writes. Never play a partial
// packet or decompress an unbounded backlog after the network stalls.
export class OpusStream {
  private pending: Uint8Array = new Uint8Array();
  constructor(private decoder: { decode: (packet: Uint8Array) => Int16Array }) {}
  read(chunk: Uint8Array) {
    const n = this.pending.length + chunk.length;
    const end = n - (n % packetBytes);
    const start = Math.max(0, end - 30 * packetBytes);
    let data: Uint8Array;
    if (start) data = chunk.subarray(start - this.pending.length);
    else if (this.pending.length) {
      data = new Uint8Array(n);
      data.set(this.pending);
      data.set(chunk, this.pending.length);
    } else data = chunk;
    this.pending = data.slice(end - start);
    const frames = (end - start) / packetBytes;
    const pcm = new Int16Array(frames * samples);
    for (let i = 0; i < frames; i++) {
      const frame = this.decoder.decode(data.subarray(i * packetBytes, (i + 1) * packetBytes));
      if (frame.length !== samples) throw Error("Invalid Opus frame");
      pcm.set(frame, i * samples);
    }
    return new Uint8Array(pcm.buffer);
  }
}
