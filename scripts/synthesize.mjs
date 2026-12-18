// Offline synthetic fixtures only. Run in Debian with espeak-ng installed.
import { execFileSync } from "node:child_process";
import { writeFileSync, readFileSync } from "node:fs";
const samples = JSON.parse(readFileSync("samples.json", "utf8"));
for (const [code, lines] of Object.entries(samples)) {
  for (const [i, line] of lines.entries()) {
    const wav = execFileSync("espeak-ng", [
      "-v",
      code === "pt" ? "pt-br" : code,
      "-s",
      "142",
      "--stdout",
      line,
    ]);
    if (wav.readUInt32LE(24) !== 22050) throw new Error("Unexpected fixture rate");
    writeFileSync(`synthetic/${code}${i}.pcm`, wav.subarray(44));
  }
}
