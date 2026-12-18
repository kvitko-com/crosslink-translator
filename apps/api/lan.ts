import { randomBytes, randomUUID, X509Certificate, createPrivateKey } from "node:crypto";
import { lookup } from "node:dns/promises";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type ServerResponse } from "node:http";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import throttle from "@fastify/rate-limit";
import files from "@fastify/static";
import cookie from "@fastify/cookie";
import { z } from "zod";
import { type Service, type Lang, type View, language } from "../../packages/contracts/index.ts";
import { listenerLink, qrChange, qrSettings } from "../../packages/contracts/listener-links.ts";
import type { database } from "../../packages/db/index.ts";
import type { CaptionHub } from "./captions.ts";
import { guard } from "./lifecycle.ts";
import { opusType } from "../../packages/contracts/opus.ts";
import { LanRelay, canEncodeOpus } from "./lan-relay.ts";
import { bridgeGateway, listenerAsset, parseAddress, sameSubnet } from "./lan-policy.ts";

const net = parseAddress(process.env.CROSSLINK_LAN);
const origin = net ? `https://${net.host}:8443` : "";
const keyPath = "/phones/";
const root = "/api/v1";
const grant = z.object({ room: z.uuid(), until: z.number(), english: z.boolean().optional() });
const relays = new Map<Lang, LanRelay>();
let relayEnabled = false;
let wifi = false;
const lanClients = new Set<ServerResponse>();
export function closeLanStreams() {
  for (const r of relays.values()) r.close();
  for (const c of lanClients) if (!c.writableEnded && !c.destroyed) c.end();
  lanClients.clear();
}
export function lanAudioCount() {
  return [...relays.values()].reduce((n, r) => n + r.listenerCount, 0);
}
export function joinUrl() {
  return wifi ? `${origin}/listen/` : "";
}
function tlsFiles() {
  if (!net) return;
  try {
    const key = readFileSync(`${keyPath}server.key`);
    const cert = readFileSync(`${keyPath}server.crt`);
    const issuer = new X509Certificate(readFileSync(`${keyPath}root.cer`));
    const leaf = new X509Certificate(cert);
    if (
      !issuer.ca ||
      !leaf.checkIP(net.host) ||
      !leaf.verify(issuer.publicKey) ||
      !leaf.checkPrivateKey(createPrivateKey(key)) ||
      Date.parse(leaf.validTo) <= Date.now()
    )
      return;
    return { key, cert, issuer };
  } catch {
    return;
  }
}
type Store = ReturnType<typeof database>;
type Options = {
  store: Store;
  api: FastifyInstance;
  admin: (req: FastifyRequest) => string;
  view: () => Promise<View>;
  hubs: Map<Lang, CaptionHub>;
  rtcURL: string;
  token: (s: Service, identity: string) => Promise<string>;
  current: (s: Service) => boolean;
};
export async function setupNetwork({ store, api, admin, view, hubs, rtcURL, token, current }: Options) {
  const tls = tlsFiles();
  const identity = tls?.issuer.fingerprint256 ?? "";

  let ready = false;
  function detectedLinks() {
    let tailscale = "";
    try {
      const host = readFileSync("/listener-info/tailscale-host", "utf8").trim();
      if (/^[a-z0-9.-]+\.ts\.net$/i.test(host)) {
        const parsed = listenerLink.safeParse(`https://${host}/listen/`);
        if (parsed.success) tailscale = parsed.data;
      }
    } catch {
      // Optional host discovery is absent on installations without Tailscale.
    }
    return { local: ready ? `${origin}/listen/` : "", tailscale };
  }
  async function links() {
    const { rows } = await store.db.query(
      "SELECT target,url FROM listener_qr WHERE church_id=(SELECT id FROM church WHERE slug='local')",
    );
    return qrSettings.parse({
      ...detectedLinks(),
      overrides: Object.fromEntries(rows.map((r) => [r.target, r.url])),
    });
  }
  api.patch(`${root}/admin/network/qr`, async (req) => {
    const id = admin(req);
    const change = qrChange.parse(req.body);
    await store.transaction(async ({ church, sql, audit }) => {
      if (change.url === null) {
        await sql.query("DELETE FROM listener_qr WHERE church_id=$1 AND target=$2", [
          church,
          change.target,
        ]);
      } else {
        await sql.query(
          "INSERT INTO listener_qr(church_id,target,url) VALUES($1,$2,$3) ON CONFLICT(church_id,target) DO UPDATE SET url=excluded.url",
          [church, change.target, change.url],
        );
      }
      await audit(id, `qr_${change.target}_${change.url === null ? "restore" : "edit"}`);
    });
    return links();
  });
  function localStatus() {
    try {
      const [header, ...lines] = readFileSync("/listener-info/addresses", "utf8").trim().split("\n");
      const [timestamp, preferred, detected, code, request, changed] = header.split(" ");
      const at = Number(timestamp) * 1000;
      if (!Number.isFinite(at) || at <= 0 || at > Date.now() + 5000) return null;
      const choices = lines.flatMap((line) => {
        const [device, ip] = line.split(" ");
        return /^en[0-9]{1,3}$/.test(device) && z.ipv4().safeParse(ip).success ? [{ device, ip }] : [];
      });
      return {
        at,
        request,
        updated: changed === "1",
        code,
        preferred,
        choices,
        detected: parseAddress(detected)?.host ?? "",
        matches: !!net && detected === process.env.CROSSLINK_LAN,
      };
    } catch {
      return null;
    }
  }
  api.patch(`${root}/admin/network/interface`, async (req, res) => {
    const actor = admin(req);
    const { device } = z
      .object({ device: z.string().regex(/^(auto|en[0-9]{1,3})$/) })
      .strict()
      .parse(req.body);
    const report = localStatus();
    if (device !== "auto" && !report?.choices.some((c) => c.device === device))
      return res
        .code(409)
        .send({ message: "Refresh the network list and choose an available interface." });
    const { s } = await store.current();
    if (s && s.state !== "ended")
      return res.code(409).send({ message: "Stop broadcasting before changing networks." });
    await store.transaction(async ({ audit }) => audit(actor, "listener_interface"));
    // The Mac watches only this request directory. No Docker socket or host commands enter the API.
    const request = randomUUID();
    try {
      writeFileSync(`/network-requests/${Date.now()}_${request}_${device}`, "", { flag: "wx" });
    } catch {
      return res
        .code(503)
        .send({ message: "Reopen Start Crosslink Translator to enable manual address checks." });
    }
    return { request };
  });
  function funnelStatus() {
    try {
      const report = z
        .object({
          at: z.number(),
          host: z.hostname(),
          status: z.enum(["ready", "off", "blocked", "unreachable", "unknown"]),
        })
        .parse(JSON.parse(readFileSync("/listener-info/funnel.json", "utf8")));
      if (
        Date.now() - report.at > 35000 ||
        report.at > Date.now() + 5000 ||
        detectedLinks().tailscale !== `https://${report.host}/listen/`
      )
        return null;
      return report;
    } catch {
      return null;
    }
  }
  // Probe only the launcher-discovered Tailscale listener, never a QR override.
  api.get(`${root}/admin/network/funnel`, async (req) => {
    admin(req);
    const url = detectedLinks().tailscale;
    if (!url || !funnelStatus() || !relayEnabled) return { result: "unavailable" };
    try {
      const r = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(5000) });
      if (!r.ok) {
        await r.body?.cancel();
        return { result: "failed", code: r.status };
      }
      return {
        result: (await r.text()).includes("Crosslink Translator") ? "ok" : "failed",
        code: r.status,
      };
    } catch {
      return { result: "failed" };
    }
  });
  const info = async () => ({
    links: await links(),
    available: ready,
    relayEnabled,
    funnel: funnelStatus(),
    local: localStatus(),
    url: joinUrl(),
    fingerprint: identity,
  });
  api.get(`${root}/admin/network`, async (req) => {
    admin(req);
    return info();
  });
  api.get(`${root}/admin/network/certificate`, async (req, res) => {
    admin(req);
    if (!tls || !ready) return res.code(404).send({ message: "Local certificate unavailable." });
    return res
      .header("content-disposition", 'attachment; filename="Crosslink-Translator-Local.cer"')
      .type("application/pkix-cert")
      .send(tls.issuer.raw);
  });
  api.patch(`${root}/admin/network`, async (req, res) => {
    const id = admin(req);
    const change = z.object({ enabled: z.boolean() }).strict().parse(req.body);
    if (!ready)
      return res
        .code(409)
        .send({ message: "Use Start Crosslink Translator on a private network first." });
    await store.transaction(async ({ sql, church, audit }) => {
      await sql.query(
        "INSERT INTO listener_network(church_id,network,enabled) VALUES($1,$2,$3) ON CONFLICT(church_id) DO UPDATE SET network=$2,enabled=$3",
        [church, "tailscale", change.enabled],
      );
      await audit(id, change.enabled ? "tailscale_on" : "tailscale_off");
    });
    relayEnabled = change.enabled;
    if (!relayEnabled) {
      // Local and remote phones can share one encoder. End only the remote responses.
      for (const client of lanClients) {
        if (client.socket?.localPort === 8444 && !client.writableEnded && !client.destroyed)
          client.end();
      }
    }
    return info();
  });
  if (!tls || !net) return async () => {};
  // The listener has its own router, TLS endpoint, signed cookies and allowlist.
  // There is no proxy or fallback into the staff application.
  const phone = Fastify({
    https: { key: tls.key, cert: tls.cert, minVersion: "TLSv1.2" },
    bodyLimit: 512,
    requestTimeout: 10000,
  });
  await phone.register(cookie, { secret: randomBytes(32).toString("hex") });
  await phone.register(throttle, { max: 18000, timeWindow: "1 minute" });
  await phone.register(files, { root: resolve("apps/web/out"), serve: false });
  phone.server.maxConnections = 700;
  phone.setErrorHandler((err, _req, res) => {
    const status =
      err instanceof z.ZodError ? 400 : ((err as { statusCode?: number }).statusCode ?? 503);
    res.code(status).send({ message: "Listener unavailable." });
  });
  // Desktop forwards connections from its own configurable gateway. Bind the
  // host port only to the selected LAN address. Never trust forwarded headers.
  const gateway =
    process.env.CROSSLINK_DESKTOP === "mac"
      ? await lookup("gateway.docker.internal", { family: 4 })
          .then(({ address }) => address)
          .catch(() => undefined)
      : undefined;
  let bridge: string | undefined;
  try {
    bridge = bridgeGateway(readFileSync("/proc/net/route", "utf8"));
  } catch {
    /* Non-Linux hosts may not expose a bridge route. */
  }
  phone.addHook("onRequest", async (req, res) => {
    res.headers({
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "permissions-policy": "microphone=(), camera=(), geolocation=()",
      "content-security-policy":
        "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
    });
    const peer = req.ip;
    const fromRelay = req.raw.socket.localPort === 8444;
    const expected = fromRelay ? "http://127.0.0.1:18445" : origin;
    if (
      (fromRelay ? !relayEnabled : !wifi) ||
      (peer !== gateway && peer !== bridge && (fromRelay || !sameSubnet(peer, net))) ||
      req.headers.host !== new URL(expected).host ||
      (req.headers.origin && req.headers.origin !== expected) ||
      (req.method === "POST" &&
        (req.headers.origin !== expected ||
          req.headers["x-crosslink"] !== "1" ||
          !req.headers["content-type"]?.startsWith("application/json")))
    )
      return res.code(403).send({ message: "Listener access is off or unavailable." });
  });
  // The bundled Tailscale proxies forward only a fixed list of headers.
  // They never pass X-Crosslink-Direct, even when a public client supplies it.
  const direct = (req: FastifyRequest) =>
    req.raw.socket.localPort !== 8444 && req.headers["x-crosslink-direct"] === "1";
  phone.get(`${root}/public/active`, async (req) => {
    const status = await view();
    if (!direct(req) && !status.englishExternal) {
      status.languages = status.languages.filter((c) => c !== (status.spoken ?? "en"));
      status.ready = status.ready.filter((c) => c !== (status.spoken ?? "en"));
    }
    return { ...status, lanAudio: true };
  });
  async function playing(code: Lang, req: FastifyRequest) {
    const { s } = await store.current();
    const ch = s?.channels.find(
      (c) => c.code === code && (c.state === "ready" || c.state === "degraded"),
    );
    if (
      (req.raw.socket.localPort === 8444 ? !relayEnabled : !wifi) ||
      !s ||
      s.state !== "live" ||
      !ch?.sid ||
      !current(s) ||
      guard(s, Date.now())
    )
      return;
    return { s, sid: ch.sid };
  }
  phone.post(
    `${root}/listener/session`,
    { config: { rateLimit: { max: 1000, timeWindow: 60000 } } },
    async (req, res) => {
      const { code } = z.object({ code: language, audio: z.boolean() }).strict().parse(req.body);
      const live = await playing(code, req);
      if (!live) return res.code(409).send({ message: "Waiting for translation." });
      const { s } = live;
      const english = !!s.englishExternal || direct(req);
      if (code === (s.spoken ?? "en") && !english) return res.code(403).send();
      res.setCookie(
        "__Host-listen",
        JSON.stringify({ english, room: s.room, until: Date.now() + 600000 }),
        {
          path: "/",
          sameSite: "strict",
          secure: true,
          httpOnly: true,
          signed: true,
          maxAge: 600,
        },
      );
      return { epoch: s.room.slice(0, 12), sid: "", token: "", url: "", lanAudio: true };
    },
  );
  for (const kind of ["captions", "audio"]) {
    phone.get(`${root}/listener/${kind}/:code`, async (req, res) => {
      const { code } = z.object({ code: language }).parse(req.params);
      const cookie = req.unsignCookie(req.cookies["__Host-listen"] ?? "");
      const access =
        cookie.valid && cookie.value ? grant.safeParse(JSON.parse(cookie.value)) : undefined;
      if (!access?.success || access.data.until <= Date.now()) return res.code(403).send();
      const live = await playing(code, req);
      const hub = hubs.get(code);
      if (!live || live.s.room !== access.data.room || !hub) return res.code(409).send();
      if (
        code === (live.s.spoken ?? "en") &&
        (!access.data.english || (kind === "audio" && !live.s.englishExternal && !direct(req)))
      )
        return res.code(403).send();
      if (lanClients.size >= 400 || (kind === "captions" && hub.clients.size >= 200))
        return res.code(429).send();
      const c = res.raw;
      res.hijack();
      c.on("error", () => c.destroy());
      const opus = kind === "audio" && req.headers.accept === opusType && canEncodeOpus();
      c.writeHead(200, {
        "content-type":
          kind === "audio" ? (opus ? opusType : "application/octet-stream") : "text/event-stream",
        "cache-control": "no-store, no-transform",
        "x-content-type-options": "nosniff",
        "x-accel-buffering": "no",
      });
      c.flushHeaders();
      lanClients.add(c);
      const expiry = setTimeout(() => c.end(), access.data.until - Date.now());
      c.on("close", () => {
        clearTimeout(expiry);
        lanClients.delete(c);
        hub.clients.delete(c);
      });
      if (kind === "captions") {
        hub.clients.add(c);
        c.write(`event: snapshot\ndata: ${JSON.stringify(hub.snapshot)}\n\n`);
        return;
      }
      let relay = relays.get(code);
      if (relay && relay.sid !== live.sid) {
        relay.close();
        relay = undefined;
      }
      if (!relay) {
        relay = new LanRelay(code, live.sid, () => relays.delete(code), live.s.spoken);
        relays.set(code, relay);
        void relay.start(rtcURL, token(live.s, `relay-${randomUUID()}`));
      }
      relay.add(c, opus);
    });
  }
  phone.get("/*", async (req, res) => {
    const asset = listenerAsset(req.url.split("?")[0]);
    if (!asset) return res.code(404).send();
    return res.sendFile(asset);
  });
  const { rows } = await store.db.query(
    "SELECT enabled FROM listener_network WHERE church_id=(SELECT id FROM church WHERE slug='local')",
  );
  await phone.listen({ port: 8443, host: "0.0.0.0" });
  // Docker publishes this separate phone-only entry on Mac loopback.
  // A LAN client cannot select this route by forging a header.
  const relayServer = createServer({ requestTimeout: 10000 }, (req, res) => {
    phone.server.emit("request", req, res);
  });
  relayServer.maxConnections = 700;
  await new Promise<void>((ok, fail) => {
    relayServer.once("error", fail);
    relayServer.listen(8444, "0.0.0.0", () => ok());
  });
  wifi = true;
  ready = true;
  relayEnabled = rows[0]?.enabled === true;
  return async () => {
    relayEnabled = false;
    wifi = false;
    closeLanStreams();
    relayServer.close();
    await phone.close();
  };
}
