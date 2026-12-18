import { request } from "node:http";
let input = "";
process.stdin.setEncoding("utf8");
for await (const chunk of process.stdin) input += chunk;
const req = request(
  {
    socketPath: "/tmp/crosslink-admin.sock",
    method: "POST",
    path: "/",
    headers: { "Content-Type": "text/plain" },
  },
  (res) => {
    if (res.statusCode !== 200) process.exitCode = 1;
    if (res.statusCode === 200 || res.statusCode === 409) res.pipe(process.stdout);
    else console.error("Password update failed.");
  },
);
req.on("error", () => {
  console.error("Start Crosslink Translator in live standby first.");
  process.exitCode = 1;
});
req.end(input);
