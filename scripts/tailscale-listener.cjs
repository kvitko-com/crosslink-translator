const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

const [publicHost, installation, mode] = process.argv.slice(2);
const publicOrigin = `https://${publicHost}`;
const funnel = mode === "funnel";
const port = funnel ? 18443 : 18444;
const upstreamHost = "127.0.0.1:18445";

// Only the dedicated listener router is published here. The Mac's changing
// Wi-Fi address, private CA and local certificate do not participate in Funnel.
const server = http.createServer((req, res) => {
  if (
    req.headers.host !== publicHost ||
    (req.headers.origin && req.headers.origin !== publicOrigin) ||
    (req.method === "POST" && req.headers.origin !== publicOrigin)
  ) {
    res.writeHead(403).end();
    return;
  }
  const headers = { host: upstreamHost };
  // Never forward X-Crosslink-Direct, even when supplied by a public client.
  for (const name of ["cookie", "content-type", "x-crosslink", "accept"]) {
    if (req.headers[name]) headers[name] = req.headers[name];
  }
  if (req.headers.origin) headers.origin = `http://${upstreamHost}`;
  const upstream = http.request(
    {
      hostname: "127.0.0.1",
      port: 18445,
      method: req.method,
      path: req.url,
      headers,
    },
    (reply) => {
      clearTimeout(deadline);
      res.writeHead(reply.statusCode, reply.headers);
      res.flushHeaders();
      reply.on("error", () => res.destroy());
      reply.pipe(res);
    },
  );
  const deadline = setTimeout(() => upstream.destroy(new Error("Listener unavailable")), 10000);
  upstream.on("error", () => {
    clearTimeout(deadline);
    if (res.headersSent) res.destroy();
    else res.writeHead(502).end("Crosslink Translator listener unavailable.");
  });
  res.on("close", () => {
    clearTimeout(deadline);
    upstream.destroy();
  });
  req.pipe(upstream);
});

async function check() {
  let status = "unknown";
  try {
    const bin = [
      "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
      "/opt/homebrew/bin/tailscale",
      "/usr/local/bin/tailscale",
    ].find((p) => fs.existsSync(p));
    const config = await new Promise((resolve, reject) => {
      execFile(
        bin,
        ["serve", "status", "--json"],
        { timeout: 4000, env: { ...process.env, TAILSCALE_BE_CLI: "1" } },
        (error, stdout) => {
          if (error) reject(error);
          else resolve(stdout);
        },
      );
    });
    const settings = JSON.parse(config);
    const site = `${publicHost}:443`;
    const route = settings.Web?.[site]?.Handlers?.["/"]?.Proxy;
    status =
      settings.AllowFunnel?.[site] && route === `http://127.0.0.1:${port}` ? "unreachable" : "off";
    if (status === "unreachable") {
      const code = await new Promise((resolve, reject) => {
        http
          .get(
            {
              hostname: "127.0.0.1",
              port,
              path: "/listen/",
              headers: { host: publicHost },
              signal: AbortSignal.timeout(3000),
            },
            (res) => {
              res.resume();
              resolve(res.statusCode);
            },
          )
          .on("error", reject);
      });
      if (code === 200) status = "ready";
      if (code === 403) status = "blocked";
    }
  } catch {
    /* Leave unknown or unreachable on a failed probe. */
  }
  try {
    const file = path.join(installation, ".local", "listener-info", "funnel.json");
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ at: Date.now(), host: publicHost, status }));
    fs.renameSync(`${file}.tmp`, file);
  } catch {
    /* Admin treats a missing or stale report as unavailable. */
  }
  setTimeout(check, 10000).unref();
}
server.listen(port, "127.0.0.1", () => {
  if (funnel) void check();
});
