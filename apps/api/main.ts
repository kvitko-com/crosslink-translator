import { measure } from "./lifecycle.ts";
import { diagnostics, history } from "./diagnostics.ts";
import { passwords } from "./passwords.ts";
import { setupNetwork, joinUrl, closeLanStreams } from "./lan.ts";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import Fastify, { type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import throttle from "@fastify/rate-limit";
import files from "@fastify/static";
import { AccessToken, RoomServiceClient, TrackSource, TrackType } from "livekit-server-sdk";
import { z } from "zod";
import { keyStatus, keyUpdate, type KeyStatus, type KeyUpdate } from "../../packages/contracts/key.ts";
import { settings } from "../../packages/config/index.ts";
import {
  type Lang,
  type Service,
  language,
  heartbeat,
  liveLimits,
  limitsMatch,
  prefs,
  originalOnly,
  outputOptions,
  preparedPair,
  translations,
  report,
  start,
  view,
} from "../../packages/contracts/index.ts";
import { database } from "../../packages/db/index.ts";
import { health } from "./health.ts";
import { CaptionHub } from "./captions.ts";
import {
  active,
  close,
  cost,
  elapsed,
  guard,
  note,
  observe,
  remaining,
  setDemandRate,
} from "./lifecycle.ts";

import { factory, healthSettings } from "../../packages/contracts/tuning.ts";
import { preparation, loadRecipe, models } from "./preparation.ts";
import {
  prices,
  correction,
  target,
  type Selection,
  type Recipe,
} from "../../packages/contracts/worship.ts";
let pinned: { id: string; recipes: Partial<Record<Lang, Recipe>> } | undefined;
let readingCode: Lang | undefined;
let uncertain = false;
let reading = "",
  lastCaptionAt = 0,
  hubGeneration = 0;
const conf = settings(),
  live = conf.provider === "openai",
  store = database(conf.db);
const roomService = new RoomServiceClient(conf.rtcURL.replace("ws:", "http:"), "crosslink", conf.rtc);
const journal = diagnostics(store);
let lastProcess = "",
  workerMissing = false;
const app = Fastify({ bodyLimit: 8192, requestTimeout: 10000, genReqId: () => randomUUID() });
const internal = Fastify({ bodyLimit: 128000, requestTimeout: 4000 });
const root = "/api/v1";
const hubs = new Map<Lang, CaptionHub>();
let lastWorker = 0,
  currentRoom = "";
let ticket: string | undefined;
let keyState: KeyStatus["state"] = "empty";
const workerReady = () => Date.now() - lastWorker < 5000;
const role = z.enum(["admin", "broadcaster"]);
const session = z.object({ id: z.uuid(), role, until: z.number() });
const sessions = new Map<string, z.infer<typeof session>>();
const credentials = passwords(store, (which) => {
  for (const [id, user] of sessions) if (!which || user.role === which) sessions.delete(id);
});
function currentSession(req: FastifyRequest) {
  const id = read(req, "staff");
  return typeof id === "string" ? sessions.get(id) : undefined;
}
const listener = z.object({ room: z.uuid(), until: z.number() });
const options = { path: "/", sameSite: "strict" as const, httpOnly: true, signed: true };
class Problem extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
function deny(status = 403, message = "Access denied"): never {
  throw new Problem(status, message);
}
function read(req: FastifyRequest, key: string) {
  const data = req.unsignCookie(req.cookies[key] || "");
  if (!data.valid || !data.value) return null;
  try {
    return JSON.parse(data.value);
  } catch {
    return null;
  }
}
function staff(req: FastifyRequest, admin = false) {
  const user = currentSession(req);
  if (!user || user.until <= Date.now()) deny(401, "Sign in to the local studio.");
  if (admin && user.role !== "admin") deny();
  return user;
}
function authorize(s: Service | null, user: z.infer<typeof session>, id: string) {
  if (!s || s.id !== id) deny(404, "Service not found");
  if (s.owner !== user.id && user.role !== "admin") deny();
  return s;
}
await app.register(cookie, { secret: conf.session });
await app.register(throttle, { max: 7000, timeWindow: "1 minute" });
app.setErrorHandler((error, req, res) => {
  const status =
    error instanceof Problem
      ? error.status
      : error instanceof z.ZodError
        ? 400
        : error instanceof Error && "statusCode" in error && typeof error.statusCode === "number"
          ? error.statusCode
          : 503;
  if (status >= 500) {
    const route = req.routeOptions.url ?? "";
    void journal.log(
      route.endsWith("/preview")
        ? "preview_error"
        : route.endsWith("/review")
          ? "review_error"
          : route.endsWith("/models/test")
            ? "test_error"
            : "api_error",
    );
  }
  if (status >= 500)
    console.error(
      JSON.stringify({
        requestId: req.id,
        code: "SERVICE_FAILURE",
        type: error instanceof Error ? error.name : "unknown",
      }),
    );
  res.code(status).send({
    code: `HTTP_${status}`,
    message:
      error instanceof Problem
        ? error.message
        : status === 400
          ? "Invalid input. Check your selections."
          : status === 429
            ? "Too many requests. Try again shortly."
            : "Service unavailable",
    requestId: req.id,
  });
});
app.addHook("onRequest", async (req, res) => {
  const page = req.url.split("?", 1)[0];
  res.headers({
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "permissions-policy": `camera=(), geolocation=(), microphone=${["/", "/index.html", "/broadcast", "/broadcast/", "/broadcast/index.html"].includes(page) ? "(self)" : "()"}`,
    "content-security-policy":
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:7880 http://127.0.0.1:7880; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
  });
  if (req.url.startsWith(root)) {
    res.header("cache-control", "no-store");
    if (
      req.method !== "GET" &&
      (req.headers.origin !== conf.publicUrl ||
        req.headers["x-crosslink"] !== "1" ||
        !req.headers["content-type"]?.startsWith("application/json"))
    )
      deny();
  }
});
health(app, () => Promise.all([store.db.query("SELECT 1"), roomService.listRooms()]));
app.get(`${root}/auth/status`, async () => {
  if (!live) return { mock: true };
  const { rows } = await store.db.query(
    "SELECT role FROM local_staff WHERE church_id=(SELECT id FROM church WHERE slug='local')",
  );
  return {
    admin: rows.some((r) => r.role === "admin"),
    broadcaster: rows.some((r) => r.role === "broadcaster"),
  };
});
const authLimit = { config: { rateLimit: { max: live ? 10 : 40, timeWindow: 60000 } } };
app.post(`${root}/auth/local`, authLimit, async (req, res) => {
  const login = z
    .object({ role, password: z.string().max(512).optional() })
    .strict()
    .parse(req.body);
  function issue() {
    const old = currentSession(req);
    if (old) sessions.delete(old.id);
    for (const [id, row] of sessions) if (row.until <= Date.now()) sessions.delete(id);
    const value = { id: randomUUID(), role: login.role, until: Date.now() + 8 * 3600000 };
    sessions.set(value.id, value);
    res.setCookie("staff", JSON.stringify(value.id), { ...options, maxAge: 28800 });
    return { role: login.role };
  }
  if (!live) return issue();
  return (
    (await credentials.exclusive(async () => {
      if (!login.password || !(await credentials.verify(login.role, login.password)))
        deny(401, "Incorrect account or password.");
      return issue();
    })) ?? deny(429, "Sign-in in progress. Try again.")
  );
});
app.post(`${root}/admin/password`, authLimit, async (req) => {
  const actor = staff(req, true);
  if (!live) deny();
  const input = z
    .object({ role, current: z.string().max(512), password: z.string().max(512) })
    .strict()
    .parse(req.body);
  const result = await credentials.exclusive(async () => {
    if (!(await credentials.verify("admin", input.current))) deny(403, "Incorrect current password.");
    if (input.password.normalize("NFC") === input.current.normalize("NFC"))
      deny(400, "Choose a different password.");
    return credentials.change(input.role, input.password, actor.id);
  });
  if (result === undefined) deny(429, "Sign-in in progress. Try again.");
  if (result) deny(409, result);
  return { ok: true };
});
app.post(`${root}/auth/logout`, async (req, res) => {
  const old = currentSession(req);
  if (old) sessions.delete(old.id);
  res.clearCookie("staff", { path: "/" });
  return { ok: true };
});
function audience(s: Service) {
  return Object.fromEntries(
    s.languages.map((code) => [
      code,
      s.room === currentRoom && s.generation === hubGeneration ? (hubs.get(code)?.demand ?? 0) : 0,
    ]),
  );
}
async function getView(user?: z.infer<typeof session>) {
  const { s, settings } = await store.current();
  const now = Date.now(),
    b = s && s.state !== "ended" ? s : null;
  const limits = live ? { ...settings, ...liveLimits(settings), maxChannels: 3 } : settings;
  const counts = b ? audience(b) : {};
  return view.parse({
    name: settings.name,
    joinUrl: joinUrl(),
    worker: workerReady(),
    provider: conf.provider,
    title: b?.title ?? settings.serviceTitle ?? "Sunday Service",
    state: s?.provider === conf.provider ? s.state : "idle",
    spoken: b?.spoken ?? settings.spoken ?? "en",
    languages: b?.languages ?? [settings.spoken ?? "en", ...outputOptions(limits, live)],
    englishExternal: b ? !!b.englishExternal : !!settings.englishExternal,
    generation: b?.generation ?? 0,
    versions: b?.versions,
    epoch: b?.room.slice(0, 12) ?? "",
    ready:
      b?.channels.filter((c) => c.state === "ready" || c.state === "degraded").map((c) => c.code) ?? [],
    staff: user
      ? {
          admin: user.role === "admin",
          selection: b?.selection,
          selections: b?.selections,
          uncertain: !!b && uncertain && Date.now() - lastCaptionAt < 7000,
          readingCode,
          reading: b && Date.now() - lastCaptionAt < 10000 ? reading : "",
          keyState,
          sourceLost: b?.sourceLost,
          trialReady: !!ticket && workerReady() && (!s || s.trialId !== ticket),
          settings: limits,
          id: b?.id ?? "",
          created: b?.created ?? 0,
          healthLimits: b?.performance?.healthLimits,
          channels: b?.channels ?? [],
          counts,
          listeners: Object.values(counts).reduce((n, k) => n + k, 0),
          elapsed: b ? elapsed(b, now) : 0,
          remainingMs: b ? Math.max(0, remaining(b, now) - 5000) : 0,
          estimated: b ? cost(b, now) : 0,
          reason: s?.provider === conf.provider ? s.reason : "",
          rate: b?.rate ?? 34000,
          input: b?.input ?? "",
          owner: b?.owner === user.id,
          budget: b?.budget ?? 0,
        }
      : undefined,
  });
}
for (const path of ["/public/config", "/public/active"]) app.get(root + path, () => getView());
const workerKeyStatus = keyStatus.extend({ ticket: z.uuid().optional() });
async function workerKey(change?: KeyUpdate) {
  if (!live) deny(409, "Key management is available only in live mode.");
  const r = await fetch("http://worker:4002/credential", {
    method: change ? "POST" : "GET",
    headers: {
      authorization: `Bearer ${conf.worker}`,
      ...(change ? { "content-type": "application/json" } : {}),
    },
    body: change ? JSON.stringify(change) : undefined,
    signal: AbortSignal.timeout(2300),
  });
  if (r.status === 409) deny(409, "The key status changed. Refresh Admin and try again.");
  if (r.status === 400) deny(400, "Unable to save that key. Refresh Admin and check your input.");
  if (!r.ok) deny(503, "Key storage is unavailable. Check the worker.");
  return workerKeyStatus.parse(await r.json());
}
const credentialPath = `${root}/admin/openai-key`;
app.get(credentialPath, async (req) => {
  staff(req, true);
  return keyStatus.parse(await workerKey());
});
app.post(credentialPath, { config: { rateLimit: { max: 15, timeWindow: 60000 } } }, async (req) => {
  const user = staff(req, true);
  const change = keyUpdate.parse(req.body);
  return store.transaction(async ({ s, audit }) => {
    if (s && s.state !== "ended") deny(409, "Stop the broadcast before changing the API key.");
    const updated = await workerKey(change);
    ticket = updated.ticket;
    keyState = updated.state;
    await audit(user.id, change.action === "save" ? "openai_key_saved" : "openai_key_removed");
    return keyStatus.parse(updated);
  });
});
preparation(app, store, staff, deny, conf.worker, live);
const route = `${root}/staff/broadcasts`;
app.get(`${route}/current`, async (req) => getView(staff(req)));
app.post(`${route}/title`, async (req) => {
  const user = staff(req);
  const { id, title } = z
    .object({ id: z.string(), title: z.string().trim().min(1).max(70) })
    .parse(req.body);
  return store.transaction(async ({ s, sql, church, settings, save, audit }) => {
    if (s && s.state !== "ended") {
      authorize(s, user, id);
      s.title = title;
      await save(s);
    } else if (id) deny(409, "Broadcast has ended.");
    await sql.query("UPDATE church SET settings=$1 WHERE id=$2", [
      { ...settings, serviceTitle: title },
      church,
    ]);
    await audit(user.id, "service_title");
    return { ok: true };
  });
});
app.post(route, async (req) => {
  const user = staff(req),
    body = start.parse(req.body),
    key = z.uuid().parse(req.headers["idempotency-key"]);
  return store.transaction(async ({ sql, s, settings, church, save, audit }) => {
    if (
      s?.key === key &&
      s.owner === user.id &&
      s.title === body.title &&
      (s.spoken ?? "en") === (body.spoken ?? "en") &&
      s.languages.join() === body.languages.join() &&
      s.input === body.input
    )
      return { id: s.id, state: s.state };
    if (
      (s && s.state !== "ended") ||
      (await sql.query("SELECT id FROM broadcast WHERE church_id=$1 AND request_key=$2", [church, key]))
        .rowCount
    )
      deny(409, "Another service or request already exists.");
    if (!workerReady()) deny(503, "Translation worker offline");
    const spoken = settings.spoken ?? "en";
    if ((body.spoken ?? "en") !== spoken)
      deny(409, "Spoken language changed. Review Studio before starting.");
    const targets = translations(body.languages, spoken);
    const options = outputOptions(settings, live);
    if (targets.some((c) => !options.includes(c)) || (!live && targets.length > settings.maxChannels))
      deny(400, "Language limit exceeded");
    const needsAI = live && targets.length > 0;
    const englishExternal = body.languages.includes(spoken) && !!settings.englishExternal;
    if (englishExternal !== !!body.englishExternal)
      deny(409, "Original audio access changed. Review who can hear the original audio.");
    if (!targets.length && (body.selection || Object.keys(body.selections ?? {}).length))
      deny(400, "Original audio has no translation settings.");
    const trialId = needsAI ? (await workerKey()).ticket : undefined;
    if (needsAI && !trialId)
      deny(409, "Ask an administrator to save the OpenAI API key in Admin first.");
    if (live && body.input === "test")
      deny(400, "Choose supported channels and an authorized recording or audio device.");
    if (!live && (body.selection || body.selections)) deny(409, "Live configuration unavailable.");
    if (live && !limitsMatch(settings, body.limits))
      deny(409, "Admin changed the service limits. Review the settings before starting.");
    const selections: Partial<Record<Lang, Selection>> = {};
    const recipes: Partial<Record<Lang, Recipe>> = {};
    if (live)
      for (const code of targets) {
        const pick = body.selections?.[code] ?? (code === "ru" ? body.selection : undefined);
        if (!pick) deny(400, "Choose settings for each enabled language.");
        selections[code] = pick;
        if (preparedPair(spoken, code)) {
          recipes[code] = await loadRecipe(sql, church, pick, target.parse(code), deny);
        } else {
          if (pick.sermonId || pick.sermonRevision || pick.revision !== 0)
            deny(409, "Review the language pair before starting.");
          recipes[code] = { models: await models(sql, church), profile: { terms: [] } };
        }
      }
    const selected = Object.values(selections)[0];
    const now = Date.now(),
      seconds = settings.minutes * 60;
    if (
      needsAI &&
      !(await sql.query("INSERT INTO smoke(ticket) VALUES($1) ON CONFLICT DO NOTHING", [trialId]))
        .rowCount
    )
      deny(409, "Session has already ended.");
    const broadcast: Service = {
      spoken,
      trialId,
      englishExternal,
      id: randomUUID(),
      owner: user.id,
      key,
      title: body.title,
      languages: body.languages,
      input: body.input,
      room: randomUUID(),
      generation: 1,
      versions: live ? Object.fromEntries(body.languages.map((code) => [code, 1])) : undefined,
      state: "starting",
      created: now,
      heartbeat: now,
      deadline: now + seconds * 1000,
      activeSince: now,
      used: 0,
      lastAudio: now,
      meterRate: 0,
      rate: !targets.length ? 0 : selected ? prices[selected.mode] : 34000,
      selection: selected,
      selections: needsAI ? selections : undefined,
      budget: live ? 0 : Math.round(settings.budget * 1e6),
      worker: "",
      lease: 0,
      sourceSid: "",
      channels: [],
      reason: "",
      provider: conf.provider,
    };
    const pinnedModels = Object.values(recipes)[0]?.models;
    const limits = live ? (pinnedModels ?? (await models(sql, church))).tuning : factory;
    broadcast.performance = {
      peak: 0,
      channels: {},
      models: pinnedModels,
      healthLimits: healthSettings(limits),
    };
    measure(broadcast, [], {}, now);
    await save(broadcast);
    await audit(user.id, "start", broadcast.id);
    pinned = needsAI ? { id: broadcast.id, recipes } : undefined;
    reading = "";
    uncertain = false;
    return { id: broadcast.id, state: broadcast.state };
  });
});
async function token(s: Service, identity: string) {
  const t = new AccessToken("crosslink", conf.rtc, { identity, ttl: 90 });
  const source = identity === "source",
    worker = identity === "interpreter";
  t.addGrant({
    room: s.room,
    roomJoin: true,
    canPublish: source || worker,
    canPublishData: false,
    canSubscribe: !source,
    canPublishSources: source ? [TrackSource.MICROPHONE] : undefined,
  });
  return t.toJwt();
}
function clear(room: string) {
  if (currentRoom === room) {
    reading = "";
    uncertain = false;
    hubGeneration = 0;
    for (const h of hubs.values()) h.end();
    closeLanStreams();
    hubs.clear();
    currentRoom = "";
  }
  void roomService.deleteRoom(room).catch(() => console.warn('{"code":"ROOM_REMOVAL_UNCONFIRMED"}'));
}
app.post(`${route}/:id/:action`, async (req) => {
  const user = staff(req),
    { id, action } = z
      .object({
        id: z.uuid(),
        action: z.enum(["pause", "stop", "resume", "heartbeat", "token", "mode"]),
      })
      .parse(req.params);
  const result = await store.transaction(async ({ s: maybe, save, audit, sql, church }) => {
    const s = authorize(maybe, user, id),
      now = Date.now();
    if (action === "stop" && s.state === "ended") return { ok: true };
    if (action === "mode") {
      const change = correction.parse(req.body);
      if (
        !live ||
        s.state !== "live" ||
        !s.selection ||
        !pinned ||
        pinned.id !== s.id ||
        s.generation !== change.generation ||
        guard(s, now) ||
        !workerReady()
      )
        deny(409, "Mode change unavailable. Check the studio.");
      const code = change.target ?? "ru";
      const pick = s.selections?.[code];
      if (!pick) deny(409, "Language not active.");
      if (change.interrupt && (change.mode !== "enhanced" || pick.mode !== "enhanced"))
        deny(409, "No active reading.");
      if (!change.interrupt && pick.mode === change.mode) return { ok: true };
      const accrued = cost(s, now);
      s.priorCost = accrued;
      s.changedAt = elapsed(s, now);
      pick.mode = change.mode;
      s.selection = pick;
      note(s, change.interrupt ? "reading_reset" : change.mode, now);
      s.rate = prices[change.mode];
      s.meterRate = 0;
      if (remaining(s, now) <= 6000) deny(409, "Not enough time remaining.");
      s.interrupted = change.interrupt ?? false;
      s.generation++;
      s.changedTarget = code;
      s.versions = { ...s.versions, [code]: s.generation };
      await save(s);
      if (preparedPair(s.spoken ?? "en", code))
        await sql.query("UPDATE language_preferences SET last_mode=$1 WHERE church_id=$2 AND code=$3", [
          change.mode,
          church,
          code,
        ]);
      await audit(user.id, change.interrupt ? "return_sermon" : `mode_${change.mode}`, id);
      reading = "";
      uncertain = false;
      hubs.get(code)?.end();
      hubs.set(code, new CaptionHub(code, s.generation));
      hubGeneration = s.generation;
      return { ok: true };
    }
    if (action === "token" || action === "heartbeat") {
      if (user.id !== s.owner) deny();
      if (!active(s) || guard(s, now)) deny(409, "Service inactive");
      if (action === "token")
        return {
          token: await token(s, "source"),
          url: conf.browserRTC,
          sid: "",
          epoch: s.room.slice(0, 12),
        };
      const body = heartbeat.parse(req.body);
      if (s.sourceSid !== body.sid) {
        const p = await roomService.getParticipant(s.room, "source");
        if (
          !p.tracks.some(
            (t) =>
              t.sid === body.sid &&
              t.name === "source.original" &&
              t.type === TrackType.AUDIO &&
              t.source === TrackSource.MICROPHONE,
          )
        )
          deny();
        if (s.sourceSid) {
          note(s, "source_replaced", now);
          // Wait for the worker to observe frames from the replacement track.
          s.state = "starting";
        }
        s.sourceSid = body.sid;
      }
      if (body.missed) note(s, `check_${body.missed}`, now, body.duration);
      else if (now - s.heartbeat > 7500) note(s, "check_late", now, now - s.heartbeat);
      if (body.media) note(s, "media_resumed", now);
      s.heartbeat = now;
    } else {
      if (action === "resume") {
        if (s.state !== "paused" || guard(s, now) || live || !workerReady())
          deny(409, "Resume unavailable");
        s.owner = user.id;
        s.room = randomUUID();
        s.generation++;
        s.state = "starting";
        s.reason = "";
        s.activeSince = s.heartbeat = s.lastAudio = now;
      } else {
        if (action === "pause" && !active(s)) deny(409, "Service is not broadcasting");
        close(
          s,
          action === "pause" && !live,
          action === "pause" && live ? "Broadcast ended on pause" : "",
          now,
        );
      }
      await audit(user.id, action, s.id);
    }
    await save(s);
    return { ok: true, remove: !active(s) ? s.room : undefined };
  });
  if ("remove" in result && result.remove) clear(result.remove);
  return "token" in result ? result : { ok: true };
});
app.post(
  `${root}/listener/session`,
  { config: { rateLimit: { max: 600, timeWindow: 60000 } } },
  async (req, res) => {
    const { code, audio } = z.object({ code: language, audio: z.boolean() }).parse(req.body);
    const { s } = await store.current();
    const channel = s?.channels.find((c) => c.code === code && c.state !== "failed");
    if (s?.state !== "live" || !channel?.sid || guard(s, Date.now())) deny(409, "Channel unavailable");
    res.setCookie("listen", JSON.stringify({ room: s.room, until: Date.now() + 600000 }), {
      ...options,
      maxAge: 600,
    });
    return {
      url: conf.browserRTC,
      token: audio ? await token(s, `guest-${randomUUID()}`) : "",
      sid: channel.sid,
      epoch: s.room.slice(0, 12),
    };
  },
);
app.get(`${root}/listener/captions/:code`, async (req, res) => {
  const { code } = z.object({ code: language }).parse(req.params),
    grant = listener.safeParse(read(req, "listen"));
  if (!grant.success || grant.data.until < Date.now() || grant.data.room !== currentRoom) deny();
  const h = hubs.get(code);
  if (!h) deny(404, "Channel unavailable");
  if (h.clients.size >= 200) deny(429, "Channel full");
  if (req.headers["last-event-id"] && !/^\d{1,12}$/.test(String(req.headers["last-event-id"])))
    deny(400, "Invalid cursor");
  res.hijack();
  res.raw.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-store",
    "x-accel-buffering": "no",
    "x-content-type-options": "nosniff",
  });
  res.raw.on("error", () => res.raw.destroy());
  h.clients.add(res.raw);
  res.raw.write(`event: snapshot\ndata: ${JSON.stringify(h.snapshot)}\n\n`);
  const expiry = setTimeout(() => res.raw.end(), grant.data.until - Date.now());
  res.raw.on("close", () => {
    clearTimeout(expiry);
    h.clients.delete(res.raw);
  });
});
app.get(`${root}/admin/settings`, async (req) => {
  staff(req, true);
  return (await store.current()).settings;
});
app.patch(`${root}/admin/network/english`, async (req) => {
  const user = staff(req, true);
  const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(req.body);
  return store.transaction(async ({ s, sql, church, audit, settings }) => {
    if (s && s.state !== "ended") deny(409, "Stop broadcasting before changing Original audio access.");
    await sql.query("UPDATE church SET settings=$1,updated=now() WHERE id=$2", [
      { ...settings, englishExternal: enabled || undefined },
      church,
    ]);
    await audit(user.id, enabled ? "english-public-on" : "english-public-off");
    return { enabled };
  });
});
app.patch(`${root}/admin/settings`, async (req) => {
  const user = staff(req, true),
    settings = prefs.parse(req.body);
  return store.transaction(async ({ s, sql, church, audit, settings: old }) => {
    settings.serviceTitle = old.serviceTitle;
    settings.englishExternal =
      (settings.spoken ?? "en") === (old.spoken ?? "en") ? old.englishExternal : undefined;
    if (s && s.state !== "ended") deny(409, "Stop broadcasting before changing settings.");
    await sql.query("UPDATE church SET settings=$1,updated=now() WHERE id=$2", [settings, church]);
    await audit(user.id, "settings");
    return settings;
  });
});
app.get(`${root}/admin/usage`, async (req) => {
  staff(req, true);
  return history(store, req.query);
});
app.get(`${root}/admin/logs`, async (req) => {
  staff(req, true);
  return history(store, req.query, true);
});
internal.post("/sync", async (req, res) => {
  if (req.headers.authorization !== `Bearer ${conf.worker}`) return res.code(403).send();
  const signal = report.parse(req.body),
    now = Date.now();
  const result = await store.transaction(async ({ s, save }) => {
    if (live && signal.ticket && s?.trialId === signal.ticket && s.state === "ended")
      return "clear" as const;
    if (!s || !active(s) || guard(s, now) || s.provider !== conf.provider || !s.sourceSid) return null;
    if (live && !originalOnly(s.languages, s.spoken) && (!s.trialId || s.trialId !== signal.ticket))
      return null;
    if (s.worker && s.worker !== signal.worker) return null;
    s.worker = signal.worker;
    s.lease = now + 6000;
    if (signal.room === s.room && signal.generation === s.generation) {
      const channels = signal.channels.filter((c) => s.languages.includes(c.code));
      const source = signal.source && signal.sourceSid === s.sourceSid;
      const counts = audience(s);
      measure(s, channels, counts, now);
      observe(s, now, source, signal.sourceAge, channels);
      if (originalOnly(s.languages, s.spoken)) {
        s.meterRate = 0;
        s.priorCost = 0;
      } else if (live && signal.usedMicros !== undefined) {
        // Use session-wide usage including all requested voices and channels.
        s.meterRate = 0;
        s.priorCost = signal.usedMicros;
      } else
        setDemandRate(
          s,
          now,
          translations(s.languages, s.spoken)
            .filter((c) => counts[c] && !channels.some((x) => x.code === c && x.state === "failed"))
            .reduce((sum, c) => sum + (live ? prices[s.selections?.[c]?.mode ?? "quick"] : s.rate), 0),
        );
      s.state =
        source && s.channels.some((c) => c.sid && (c.state === "ready" || c.state === "degraded"))
          ? "live"
          : "starting";
      if (s.channels.length === s.languages.length && s.channels.every((c) => c.state === "failed"))
        close(
          s,
          false,
          {
            access: "OpenAI declined access. Check the project key and translation model permissions.",
            limit: "OpenAI reported a quota or rate limit. Check the API project billing and limits.",
            connection: "Could not reach OpenAI. Check the connection and try again.",
            configuration:
              "OpenAI rejected the translation setup. Check model access and project settings.",
            protocol: "Unexpected translation response. The broadcast was stopped.",
            overflow: "The audio connection stalled. Check your network before restarting.",
            backlog: "Narration could not keep up. Try Quick.",
            media: "Audio publishing failed. Check the source and start a new broadcast.",
            transcription: "Source transcription failed. Check gpt-live-transcribe access.",
            narration:
              "Narration failed or differed from the selected words. Check voice access or try Quick.",
            translation: "Text translation failed. Check model access or try Quick.",
            budget: "The estimated processing limit was reached.",
          }[s.channels[0]?.failure ?? "media"],
          now,
        );
    }
    await save(s);
    return s;
  });
  if (lastProcess && lastProcess !== signal.worker) void journal.log("worker_restart");
  if (workerMissing) void journal.log("worker_back");
  workerMissing = false;
  lastProcess = signal.worker;
  lastWorker = now;
  ticket = signal.ticket;
  keyState = signal.keyState ?? "empty";
  if (result === "clear") {
    ticket = undefined;
    return { clear: true };
  }
  if (!result) return null;
  if (!active(result)) {
    clear(result.room);
    return null;
  }
  if (result.room !== currentRoom || result.generation !== hubGeneration) {
    hubGeneration = result.generation;
    reading = "";
    uncertain = false;
    for (const h of hubs.values()) h.end();
    closeLanStreams();
    hubs.clear();
    currentRoom = result.room;
    for (const code of result.languages) hubs.set(code, new CaptionHub(code, result.generation));
  }
  if (signal.room === currentRoom && signal.generation === hubGeneration)
    for (const d of signal.deltas) {
      if (d.code === (result.spoken ?? "en") || !hubs.get(d.code)?.clients.size) continue;
      hubs.get(d.code)?.add(d);
      readingCode = d.code;
      reading = d.reference ?? "";
      uncertain = !!d.uncertain;
      lastCaptionAt = Date.now();
    }
  if (result.selection && pinned?.id !== result.id) return null;
  return {
    healthLimits: result.performance?.healthLimits,
    mode: result.selection?.mode,
    voice: result.selection?.voice,
    interrupt: result.interrupted,
    changedTarget: result.changedTarget,
    versions: result.versions,
    selections: result.selections,
    recipes:
      result.selection && (signal.room !== result.room || signal.generation !== result.generation)
        ? pinned?.recipes
        : undefined,
    room: result.room,
    generation: result.generation,
    spoken: result.spoken,
    languages: result.languages,
    demand: translations(result.languages, result.spoken).filter((code) => hubs.get(code)?.demand),
    provider: conf.provider,
    sid: result.sourceSid,
    token: signal.room === result.room ? "" : await token(result, "interpreter"),
    remaining: remaining(result, now),
    budget: result.budget,
  };
});
let checking = false;
async function check(restart = false) {
  if (checking) return;
  checking = true;
  try {
    if (lastWorker && !workerReady() && !workerMissing) {
      workerMissing = true;
      void journal.log("worker_offline");
    }
    const last = await store.transaction(async ({ s, save }) => {
      if (!s || s.state === "ended") return;
      const reason = restart ? "Server restarted" : guard(s, Date.now());
      if (reason) {
        close(s, false, reason, Date.now());
        await save(s);
      }
      return s;
    });
    if (last?.state === "ended") clear(last.room);
    if (pinned && (!last || last.state === "ended") && (await store.current()).s?.state === "ended")
      pinned = undefined;
    for (const h of hubs.values()) h.tick();
  } catch {
    void journal.log("dependency_error");
    console.warn('{"code":"DEPENDENCY_UNAVAILABLE"}');
  } finally {
    checking = false;
  }
}
await store.migrate();
await journal.startup();
setInterval(
  () =>
    void store.db
      .query("DELETE FROM diagnostic WHERE created < now()-interval '14 days'")
      .catch(() => {}),
  3600000,
).unref();
const recovery = live ? await credentials.recovery() : undefined;
await check(true);
const stopNetwork = await setupNetwork({
  store,
  api: app,
  admin: (req) => staff(req, true).id,
  view: () => getView(),
  hubs,
  rtcURL: conf.rtcURL,
  token,
  current: (s) => s.room === currentRoom && s.generation === hubGeneration,
});
const watchdog = setInterval(() => void check(), 1500);
const beat = setInterval(() => {
  for (const h of hubs.values()) h.emit("heartbeat", {});
}, 10000);
await app.register(files, { root: resolve("apps/web/out"), index: ["index.html"], redirect: true });
await internal.listen({ host: "0.0.0.0", port: 4001 });
await app.listen({ host: "0.0.0.0", port: 3000 });
console.log(JSON.stringify({ event: "ready", provider: conf.provider }));
for (const sig of ["SIGTERM", "SIGINT"])
  process.once(sig, async () => {
    clearInterval(watchdog);
    clearInterval(beat);
    await recovery?.close();
    await stopNetwork();
    await internal.close();
    await check(true);
    for (const h of hubs.values()) h.end();
    closeLanStreams();
    await app.close();
    await journal.log("api_stop");
    await store.db.end();
  });
