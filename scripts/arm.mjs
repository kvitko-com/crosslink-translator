// Invoked inside the worker by the Mac launcher or the guarded CLI.
import { randomUUID } from "node:crypto";
import { createConnection } from "node:net";
if (process.stdin.isTTY) {
  console.error("Use the Crosslink Translator one-time key launcher.");
  process.exit(1);
}
let key = "";
for await (const chunk of process.stdin) {
  key += chunk;
  if (key.length > 1100) process.exit(1);
}
const socket = createConnection("/tmp/crosslink-trial.sock");
socket.setTimeout(4000, () => socket.destroy(new Error("Timeout")));
socket.on("error", () => {
  console.error("Live worker unavailable. Start Crosslink Translator first.");
  process.exitCode = 1;
});
socket.on("connect", () => {
  socket.end(
    JSON.stringify(
      process.argv.includes("--clear")
        ? { type: "clear" }
        : { type: "arm", key: key.trim(), safety: randomUUID() },
    ),
  );
  key = "";
});
let response = "";
socket.setEncoding("utf8");
socket.on("data", (part) => {
  response += part;
});
socket.on("end", () => {
  if (response !== "OK") {
    console.error(response || "Worker did not accept the request.");
    process.exitCode = 1;
  } else
    console.log(
      process.argv.includes("--clear")
        ? "One-time key cleared."
        : "Key loaded for one broadcast. Confirm in the studio within 15 minutes.",
    );
});
