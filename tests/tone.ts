export function tone(seconds = 5) {
  const hz = 8000;
  const bytes = hz * seconds * 2;
  const buf = Buffer.alloc(bytes + 44);
  buf.write("RIFF");
  buf.writeUInt32LE(bytes + 36, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(hz, 24);
  buf.writeUInt32LE(hz * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(bytes, 40);
  for (let i = 0; i < hz * seconds; i++)
    buf.writeInt16LE(Math.floor(12000 * Math.sin((i * 2 * Math.PI * 440) / hz)), 44 + 2 * i);
  return buf;
}
