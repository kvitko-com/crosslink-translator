// 24 kHz mono s16le. Keep sample rate and pitch constant. Align adjacent
// waveform fragments before overlap-add, compensating for the previous offset.
export function speechRate(ageMs: number, waitingMs: number, previous = 100) {
  // Processing time alone does not mean there is more speech ready to play.
  // Protect a second of ready narration and change speed only between phrases.
  if (waitingMs <= 1000) return 100;
  const pressure = Math.min(waitingMs - 1000, Math.max(0, ageMs - 2000));
  const desired = 100 + Math.min(12, Math.round(pressure / 300));
  return Math.max(previous - 4, Math.min(previous + 4, desired));
}
export function tempo(pcm: Buffer, percent: number) {
  if (pcm.length < 4800 || percent <= 100) return pcm;
  const speed = Math.min(1.3, percent / 100);
  const input = new Int16Array(pcm.buffer, pcm.byteOffset, Math.floor(pcm.length / 2));
  const hop = 480,
    overlap = 240,
    radius = 150;
  const length = Math.round(input.length / speed);
  const output = new Int16Array(length);
  output.set(input.subarray(0, hop + overlap));
  for (let out = hop; out + overlap < length; out += hop) {
    const count = Math.min(hop + overlap, length - out);
    const expected = Math.min(input.length - count, Math.round(out * speed));
    let best = expected,
      score = -Infinity;
    for (
      let i = Math.max(0, expected - radius);
      i <= Math.min(input.length - count, expected + radius);
      i += 2
    ) {
      let cross = 0,
        energy = 1;
      for (let j = 0; j < overlap; j += 3) {
        const a = output[out + j],
          b = input[i + j];
        cross += a * b;
        energy += a * a + b * b;
      }
      const similarity = (2 * cross) / energy - (0.015 * Math.abs(i - expected)) / radius;
      if (similarity > score) {
        best = i;
        score = similarity;
      }
    }
    for (let j = 0; j < overlap; j++) {
      const w = j / overlap;
      output[out + j] = Math.round((1 - w) * output[out + j] + w * input[best + j]);
    }
    output.set(input.subarray(best + overlap, best + count), out + overlap);
  }
  return Buffer.from(output.buffer);
}
// Preserve consonants and natural pauses. Trim only long near-silence outside speech.
export function trimEdges(pcm: Buffer) {
  if (pcm.length < 9600) return pcm;
  let start = 0,
    end = pcm.length & ~1;
  while (start < end && Math.abs(pcm.readInt16LE(start)) < 120) start += 2;
  if (start === end) return pcm;
  while (end > start && Math.abs(pcm.readInt16LE(end - 2)) < 120) end -= 2;
  return pcm.subarray(Math.max(0, start - 2400), Math.min(pcm.length, end + 4800));
}
