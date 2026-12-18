// Run against disposable mock data with synthetic audio only.
import { request } from "node:http";
import assert from "node:assert/strict";
import { chromium, webkit, devices, expect } from "@playwright/test";
import { tone } from "../tone.ts";
const base = `http://localhost:${Number(process.env.TEST_PORT ?? 3000)}`;
const phone = process.env.TEST_PHONE_ORIGIN;
assert(process.env.ISOLATED_PREP_FIXTURE && phone?.startsWith("https://"));
const b = await chromium.launch({ channel: process.platform === "darwin" ? "chrome" : undefined });
const w = await webkit.launch();
const studio = await (await b.newContext()).newPage();
const root = `${base}/api/v1`;
const btn = (p, name) => p.getByRole("button", { name, exact: true });
const current = async () => (await studio.request.get(`${root}/staff/broadcasts/current`)).json();
async function patch(endpoint, data) {
  const r = await studio.request.patch(`${root}/admin/${endpoint}`, {
    headers: { origin: base, "x-crosslink": "1" },
    data,
  });
  assert.equal(r.status(), 200);
}
async function checkTone(browser, device) {
  const p = await browser.newPage({ ...devices[device], ignoreHTTPSErrors: true });
  await p.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start;
    window.tones = [];
    AudioBufferSourceNode.prototype.start = function (...args) {
      const x = this.buffer.getChannelData(0);
      let cycles = 0,
        peak = 0;
      for (let i = 1; i < x.length; i++) {
        peak = Math.max(peak, Math.abs(x[i]));
        if (x[i - 1] < 0 && x[i] >= 0) cycles++;
      }
      if (peak > 0.05) window.tones.push([cycles, x.length / this.buffer.sampleRate]);
      return start.apply(this, args);
    };
  });
  await p.goto(`${phone}/listen/`);
  await p.getByLabel("Listening language").selectOption("en");
  const audio = p.waitForResponse((r) => r.url().endsWith("/listener/audio/en"));
  await btn(p, "Start listening").click();
  assert.equal((await audio).headers()["content-type"], "audio/x-crosslink-opus-v1");
  await p.waitForFunction(() => window.tones.length >= 25, undefined, { timeout: 12000 });
  const hz = await p.evaluate(
    () => window.tones.reduce((n, x) => n + x[0], 0) / window.tones.reduce((n, x) => n + x[1], 0),
  );
  assert(Math.abs(hz - 440) < 30, `Unexpected pitch ${hz}`);
  await expect(btn(p, "Text only")).toHaveCount(0);
  console.log(device, "English original", Math.round(hz), "Hz");
  // A valid room cookie alone cannot open the public route.
  assert.equal(
    await p.evaluate(async () => {
      const r = await fetch("/api/v1/listener/audio/en");
      await r.body?.cancel();
      return r.status;
    }),
    403,
  );
  return p;
}
async function publicRoute(expected) {
  // Simulate the fixed header allowlist used by the Tailscale listener.
  const client = await b.newContext({ ignoreHTTPSErrors: true });
  try {
    const active = await (await client.request.get(`${phone}/api/v1/public/active`)).json();
    assert.equal(active.languages.includes("en"), expected);
    const res = await client.request.post(`${phone}/api/v1/listener/session`, {
      headers: { origin: phone, "x-crosslink": "1" },
      data: { code: "en", audio: true },
    });
    assert.equal(res.status(), expected ? 200 : 403);
    if (expected) {
      const p = await client.newPage();
      await p.goto(`${phone}/listen/`);
      assert(
        await p.evaluate(async () => {
          const r = await fetch("/api/v1/listener/audio/en");
          const reader = r.body.getReader();
          const first = await reader.read();
          await reader.cancel();
          return r.ok && first.value?.length > 0;
        }),
      );
    }
  } finally {
    await client.close();
  }
}
// Use the disposable Docker loopback listener only. Exercise an existing stream,
// not just the next request, while a direct phone shares its English encoder.
async function checkRemoteCutoff() {
  const port = Number(process.env.TEST_RELAY_PORT);
  assert(port > 1024 && port < 65536 && port !== 18445);
  function remote(route, cookie, data) {
    return new Promise((resolve, reject) => {
      const headers = {
        host: "127.0.0.1:18445",
        origin: "http://127.0.0.1:18445",
        "x-crosslink": "1",
        "content-type": "application/json",
      };
      if (cookie) headers.cookie = cookie;
      const req = request(
        {
          hostname: "127.0.0.1",
          port,
          path: route,
          method: data ? "POST" : "GET",
          headers,
          signal: AbortSignal.timeout(15000),
        },
        resolve,
      );
      req.on("error", reject);
      req.end(data && JSON.stringify(data));
    });
  }
  const session = await remote("/api/v1/listener/session", null, { code: "en", audio: true });
  assert.equal(session.statusCode, 200);
  const cookie = session.headers["set-cookie"][0].split(";")[0];
  session.resume();
  const stream = await remote("/api/v1/listener/audio/en", cookie);
  assert.equal(stream.statusCode, 200);
  let heard = false,
    ended = false;
  stream.on("data", () => {
    heard = true;
  });
  stream.on("end", () => {
    ended = true;
  });
  await expect.poll(() => heard).toBe(true);
  await patch("network", { enabled: false });
  await expect.poll(() => ended).toBe(true);
  const denied = await remote("/listen/");
  denied.resume();
  assert.equal(denied.statusCode, 403);
  const local = await b.newContext({ ignoreHTTPSErrors: true });
  try {
    assert.equal((await local.request.get(`${phone}/listen/`)).status(), 200);
  } finally {
    await local.close();
  }
  console.log("Remote stream ended, local listener still available");
}
let prefs;
const stop = btn(studio, "Stop broadcast");
try {
  const initial = await (await studio.request.get(`${root}/public/active`)).json();
  assert(
    initial.provider === "mock" &&
      initial.joinUrl === `${phone}/listen/` &&
      ["ended", "idle"].includes(initial.state),
  );
  await studio.goto(`${base}/`);
  await studio.locator("#input").selectOption("file");
  prefs = await (await studio.request.get(`${root}/admin/settings`)).json();
  assert(!prefs.englishExternal);
  await patch("network", { enabled: true });
  await studio
    .locator('input[type="file"]')
    .setInputFiles({ name: "440.wav", mimeType: "audio/wav", buffer: tone(90) });
  await studio.getByRole("switch", { name: "English", exact: true }).click();
  for (const external of [false, true]) {
    if (external) {
      const admin = await studio.context().newPage();
      await admin.goto(`${base}/admin/#listener`);
      const toggle = admin.getByRole("switch", { name: "Allow English on public listener links" });
      await toggle.click();
      await expect(toggle).toBeChecked();
      await admin.close();
      await expect(studio.getByText(/Anyone with the public listener link/)).toBeVisible();
    }
    await btn(studio, "Start broadcast").click();
    await studio.getByRole("checkbox").check();
    await btn(studio, "Start mock broadcast").click();
    await expect(studio.locator(".pill")).toHaveText("Live", { timeout: 16000 });
    assert.equal(
      (
        await studio.request.patch(`${root}/admin/network/english`, {
          headers: { origin: base, "x-crosslink": "1" },
          data: { enabled: !external },
        })
      ).status(),
      409,
    );
    await publicRoute(external);
    console.log("External English", external ? "enabled" : "blocked");
    if (external && process.env.TEST_RELAY_PORT) await checkRemoteCutoff();
    if (!external) {
      const phones = await Promise.all([checkTone(b, "Pixel 7"), checkTone(w, "iPhone 15")]);
      await expect.poll(async () => (await current()).staff.counts).toEqual({ en: 2, ru: 0 });
      const info = await current();
      assert.equal(info.staff.estimated, 0);
      assert.equal(info.staff.channels.find((c) => c.code === "ru").samples, 0);
      await Promise.all(phones.map((p) => p.close()));
    }
    await stop.click();
    await expect(studio.locator(".pill")).toHaveText("Standby");
  }
} finally {
  try {
    if (prefs) {
      if (await stop.isVisible()) await stop.click();
      await patch("network", { enabled: false });
      await patch("network/english", { enabled: false });
    }
  } finally {
    await b.close();
    await w.close();
  }
}
