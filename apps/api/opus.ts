import { createEncoder } from "libopus-wasm";
import { encoderOptions, samples, packetBytes } from "../../packages/contracts/opus.ts";

export async function audioEncoder() {
  const codec = await createEncoder(encoderOptions);
  return {
    encode(pcm: Int16Array) {
      if (pcm.length % samples) throw Error("Incomplete audio frame");
      const output = Buffer.alloc((pcm.length / samples) * packetBytes);
      for (let i = 0; i < pcm.length; i += samples) {
        const packet = codec.encode(pcm.subarray(i, i + samples));
        if (packet.length !== packetBytes) throw Error("Unexpected Opus packet size");
        output.set(packet, (i / samples) * packetBytes);
      }
      return output;
    },
    delay: codec.getLookahead(),
    free: () => codec.free(),
  };
}
