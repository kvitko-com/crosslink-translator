import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { expect, it } from "vitest";
import { view, grant } from "../../packages/contracts/index.ts";
const origin = "http://localhost:3000",
  root = `${origin}/api/v1`,
  route = "/staff/broadcasts";
const headers = { "x-crosslink": "1", "content-type": "application/json", origin };
const get = (path: string, cookie = "") => fetch(root + path, { headers: { cookie } });
function post(path: string, body: object = {}, cookie = "", extra: Record<string, string> = {}) {
  return fetch(root + path, {
    method: "POST",
    headers: { ...headers, cookie, ...extra },
    body: JSON.stringify(body),
  });
}
async function login(role: string) {
  const response = await post("/auth/local", { role });
  expect(response.status).toBe(200);
  return response.headers.get("set-cookie")?.split(";")[0] ?? "";
}
it("requires staff identity, CSRF and admin permissions, isolates the worker and public metadata", async () => {
  const status = view.parse(await (await get("/public/active")).json());
  expect(status.provider).toBe("mock");
  expect(status.staff).toBeUndefined();
  expect((await post(route)).status).toBe(401);
  expect((await get("/listener/captions/ru")).status).toBe(403);
  const caller = await login("broadcaster");
  expect((await get("/admin/settings", caller)).status).toBe(403);
  expect((await post(route, {}, caller, { origin: "https://invalid.example" })).status).toBe(403);
  expect((await post(route, {}, caller, { "x-crosslink": "" })).status).toBe(403);
  expect((await fetch(`${origin}/sync`, { method: "POST", headers, body: "{}" })).status).toBe(404);
});
it("serializes duplicate requests and prevents other broadcasters from controlling the source", async () => {
  const before = view.parse(await (await get("/public/active")).json());
  expect(before.provider).toBe("mock");
  expect(["idle", "ended"]).toContain(before.state);
  const owner = await login("broadcaster"),
    other = await login("broadcaster"),
    admin = await login("admin");
  const key = { "idempotency-key": randomUUID() };
  const payload = { title: "Test service", confirmed: true, languages: ["ru"], input: "test" };
  const start = () => post(route, payload, owner, key);
  const [a, b] = await Promise.all([start(), start()]);
  const id = (await a.json()).id;
  expect(id).toBeTruthy();
  const path = `${route}/${id}`;
  try {
    expect((await b.json()).id).toBe(id);
    const update = await fetch(`${root}/admin/network/interface`, {
      method: "PATCH",
      headers: { ...headers, cookie: admin },
      body: JSON.stringify({ device: "auto" }),
    });
    expect(update.status).toBe(409);
    expect((await update.json()).message).toContain("Stop broadcasting");
    expect((await post(route, payload, other, { "idempotency-key": randomUUID() })).status).toBe(409);
    expect((await post(`${path}/stop`, {}, other)).status).toBe(403);
    expect((await post(`${path}/token`, {}, other)).status).toBe(403);
    expect((await post(`${path}/resume`, {}, owner)).status).toBe(409);
    const ticket = grant.parse(await (await post(`${path}/token`, {}, owner)).json());
    const { video } = JSON.parse(Buffer.from(ticket.token.split(".")[1], "base64url").toString());
    expect(video.canSubscribe).toBe(false);
    expect(video.canPublishData).toBe(false);
    expect(video.canPublishSources).toEqual(["microphone"]);
    expect((await post("/listener/session", { code: "ru", audio: true })).status).toBe(409);
    expect((await post(`${path}/stop`, {}, admin)).status).toBe(200);
    expect((await post(`${path}/token`, {}, owner)).status).toBe(409);
    expect((await post(`${path}/stop`, {}, owner)).status).toBe(200);
  } finally {
    await post(`${path}/stop`, {}, owner);
  }
});
it("automatically ends a source that never arrives", async () => {
  const before = view.parse(await (await get("/public/active")).json());
  expect(before.provider).toBe("mock");
  expect(["idle", "ended"]).toContain(before.state);
  const caller = await login("broadcaster");
  const created = await post(
    route,
    { title: "Source timeout check", confirmed: true, languages: ["ru"], input: "test" },
    caller,
    { "idempotency-key": randomUUID() },
  );
  expect(created.status).toBe(200);
  const { id } = await created.json();
  try {
    await sleep(17500);
    const v = view.parse(await (await get(`${route}/current`, caller)).json());
    expect(v.state).toBe("ended");
    expect(v.staff?.reason).toMatch(/input/);
  } finally {
    await post(`${route}/${id}/stop`, {}, caller);
  }
}, 25000);

it("keeps QR changes admin-only, validates URLs and restores without changing public routing", async () => {
  const path = "/admin/network/qr";
  const admin = await login("admin"),
    broadcaster = await login("broadcaster");
  const patch = (cookie: string, url: string | null) =>
    fetch(root + path, {
      method: "PATCH",
      headers: { ...headers, cookie },
      body: JSON.stringify({ target: "tailscale", url }),
    });
  const before = await (await get("/public/active")).json();
  expect((await patch("", null)).status).toBe(401);
  expect((await patch(broadcaster, null)).status).toBe(403);
  expect((await get("/admin/network", broadcaster)).status).toBe(403);
  expect((await get("/admin/network/funnel", broadcaster)).status).toBe(403);
  const choose = (cookie: string, device: string) =>
    fetch(`${root}/admin/network/interface`, {
      method: "PATCH",
      headers: { ...headers, cookie },
      body: JSON.stringify({ device }),
    });
  expect((await choose(broadcaster, "auto")).status).toBe(403);
  expect((await choose(admin, "https://example.test")).status).toBe(400);
  expect((await choose(admin, "en999")).status).toBe(409);
  expect((await patch(admin, "https://example.test/admin/")).status).toBe(400);
  const url = "https://other.example.ts.net/listen/";
  try {
    expect((await patch(admin, url)).status).toBe(200);
    expect((await (await get("/admin/network", admin)).json()).links.overrides.tailscale).toBe(url);
    const after = await (await get("/public/active")).json();
    expect(after.joinUrl).toBe(before.joinUrl);
    expect(JSON.stringify(after)).not.toContain(url);
  } finally {
    const restored = await patch(admin, null);
    expect(restored.status).toBe(200);
    expect((await restored.json()).overrides.tailscale).toBeUndefined();
  }
});
it("requires Admin opt-in and fresh Studio consent before sharing English publicly", async () => {
  const before = view.parse(await (await get("/public/active")).json());
  expect(before.provider).toBe("mock");
  expect(["idle", "ended"]).toContain(before.state);
  if (before.joinUrl) expect(new URL(before.joinUrl).hostname).toBe("127.0.0.1");
  expect(before.englishExternal).toBe(false);
  const admin = await login("admin"),
    owner = await login("broadcaster");
  const patch = (cookie: string, enabled: boolean) =>
    fetch(`${root}/admin/network/english`, {
      method: "PATCH",
      headers: { ...headers, cookie },
      body: JSON.stringify({ enabled }),
    });
  expect((await patch("", true)).status).toBe(401);
  expect((await patch(owner, true)).status).toBe(403);
  let id: string | undefined;
  try {
    expect((await patch(admin, true)).status).toBe(200);
    const stale = await post(
      route,
      {
        title: "Local English",
        confirmed: true,
        languages: ["en"],
        input: "test",
        englishExternal: false,
      },
      owner,
      { "idempotency-key": randomUUID() },
    );
    const result = await stale.json();
    id = result.id;
    expect(stale.status).toBe(409);
    expect(result.message).toContain("Original audio access changed");
  } finally {
    if (id) await post(`${route}/${id}/stop`, {}, owner);
    expect((await patch(admin, false)).status).toBe(200);
  }
});
it("restricts logs and reports to admins and returns at most ten sanitized rows", async () => {
  const user = await login("broadcaster"),
    admin = await login("admin");
  for (const path of ["/admin/logs", "/admin/usage"]) {
    expect((await get(path)).status).toBe(401);
    expect((await get(path, user)).status).toBe(403);
    expect((await get(`${path}?page=0`, admin)).status).toBe(400);
    const result = await (await get(`${path}?page=1`, admin)).json();
    expect(result.rows.length).toBeGreaterThan(0);
    expect(result.rows.length).toBeLessThanOrEqual(10);
    expect(JSON.stringify(result)).not.toMatch(
      /sourceSid|trialId|room|owner|transcript"|request_key|password/,
    );
  }
});

it("requires fresh source consent and clears original audio sharing when changing speakers", async () => {
  const admin = await login("admin");
  const previous = await (await get("/admin/settings", admin)).json();
  const update = (path: string, data: object) =>
    fetch(root + path, {
      method: "PATCH",
      headers: { ...headers, cookie: admin },
      body: JSON.stringify(data),
    });
  try {
    expect((await update("/admin/network/english", { enabled: true })).status).toBe(200);
    const change = await update("/admin/settings", {
      ...previous,
      spoken: "ru",
      outputs: ["en", "es", "de", "fr"],
    });
    expect(change.status).toBe(200);
    const status = view.parse(await (await get("/public/active")).json());
    expect(status.englishExternal).toBe(false);
    expect(status.spoken).toBe("ru");
    expect(status.languages).toEqual(["ru", "en", "es", "de", "fr"]);
    const start = (spoken: string, languages: string[]) =>
      post(route, { title: "Test", confirmed: true, spoken, languages, input: "test" }, admin, {
        "idempotency-key": randomUUID(),
      });
    expect((await start("en", ["ru"])).status).toBe(409);
    expect((await start("ru", ["uk"])).status).toBe(400);
  } finally {
    expect((await update("/admin/settings", previous)).status).toBe(200);
  }
});
