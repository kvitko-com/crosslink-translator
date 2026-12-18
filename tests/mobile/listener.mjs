import { chromium, webkit, devices, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { request } from "node:https";
import { X509Certificate } from "node:crypto";
import { tone } from "../tone.ts";
import assert from "node:assert/strict";
// Run only against an isolated, synthetic stack with a private listener overlay.
import { isIPv4 } from "node:net";
const host = process.env.LAN_HOST ?? "";
assert(isIPv4(host) && /^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(host));
const port = Number(process.env.TEST_PORT ?? 3000);
assert(Number.isSafeInteger(port) && port > 0 && port <= 65535);
const base = `http://localhost:${port}`,
  address = `https://${host}:8443`;
const ca = new X509Certificate(readFileSync(`.local/phones-${host}/root.cer`)).toString();
function https(path, method = "GET", headers = {}) {
  return new Promise((resolve, reject) => {
    const r = request(address + path, { ca, method, headers }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    r.on("error", reject);
    r.end();
  });
}
const b = await chromium.launch({
  channel: process.platform === "darwin" ? "chrome" : undefined,
  args: ["--use-fake-device-for-media-stream"],
});
const w = await webkit.launch();
const ctx = await b.newContext({ permissions: ["microphone"], viewport: { width: 1366, height: 1000 } });
const page = await ctx.newPage();
const admin = await ctx.newPage();
const btn = (p, name) => p.getByRole("button", { name, exact: true });
const toggle = admin.getByRole("switch", { name: "Tailscale access", exact: true });
const status = async () => await (await page.request.get(`${base}/api/v1/public/active`)).json();
const data = async () =>
  await (await page.request.get(`${base}/api/v1/staff/broadcasts/current`)).json();
const origins = { origin: base, "x-crosslink": "1" };
async function mobile(browser, device) {
  // Verify the certificate separately via Node. Never install test roots on the host.
  const p = await browser.newPage({ ...devices[device], ignoreHTTPSErrors: true });
  p.on("pageerror", (e) => console.log("page error", device, e.message.slice(0, 100)));
  p.on("response", (r) => {
    if (r.status() >= 400) console.log("HTTP", device, r.status(), new URL(r.url()).pathname);
  });
  await p.addInitScript(() => {
    window.EventSource = class extends EventSource {
      constructor(url, options) {
        super(url, options);
        if (String(url).includes("/listener/captions/")) window.captions = this;
      }
    };
    const originalFetch = window.fetch;
    window.fetch = async (...args) => {
      const response = await originalFetch(...args);
      if (String(args[0]).includes("/listener/audio/")) {
        window.audioUrl = String(args[0]);
        window.wireFormat = response.headers.get("content-type");
      }
      return response;
    };
    window.level = { scheduled: 0, sounding: 0, running: 0, peak: 0 };
    const original = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      window.outputContext = this.context;
      const wave = this.buffer.getChannelData(0);
      let peak = 0;
      for (let i = 0; i < wave.length; i++) peak = Math.max(peak, Math.abs(wave[i]));
      window.level.scheduled++;
      if (peak > 0.001) window.level.sounding++;
      if (this.context.state === "running") window.level.running++;
      window.level.peak = Math.max(peak, window.level.peak);
      return original.apply(this, args);
    };
  });
  await p.goto(`${address}/listen/`);
  await btn(p, "Start listening").click({ timeout: 12000 });
  return p;
}
try {
  const pre = await status();
  assert.equal(pre.provider, "mock");
  assert.equal(pre.joinUrl, `${address}/listen/`);
  assert(["idle", "ended"].includes(pre.state));
  assert.equal(
    (
      await page.request.post(`${base}/api/v1/auth/local`, { headers: origins, data: { role: "admin" } })
    ).status(),
    200,
  );
  await admin.goto(`${base}/admin/#listener`);
  await toggle.waitFor();
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  assert.equal(await https("/listen/"), 200);
  await toggle.click();
  await expect(toggle).toBeChecked();
  const qr = await ctx.newPage();
  await qr.goto(`${base}/display/qr/`);
  await expect(qr.locator(".address")).toHaveText(`${address}/listen/`);
  await expect(admin.locator(".linkCard .address").first()).toHaveText(`${address}/listen/`);
  const cert = new X509Certificate(
    await (await page.request.get(`${base}/api/v1/admin/network/certificate`)).body(),
  );
  assert.equal(cert.fingerprint256, new X509Certificate(ca).fingerprint256);
  assert.equal(await https("/listen/"), 200);
  for (const path of ["/", "/listen", "/api/v1/public/active"]) assert.equal(await https(path), 200);
  for (const path of [
    "/admin/",
    "/api/v1/admin/settings",
    "/api/v1/staff/broadcasts/current",
    "/api/v1/admin/network/certificate",
    "/broadcast/",
    "/prepare/",
    "/api/v1/listener/audio/ru",
    "/api/v1/listener/captions/ru",
    "/api/v1/auth/local",
    "/api/v1/auth/status",
    "/api/v1/admin/password",
    "/api/v1/health/ready",
  ])
    assert([403, 404].includes(await https(path)), path);
  for (const path of ["/api/v1/auth/local", "/api/v1/admin/password", "/api/v1/staff/broadcasts"])
    assert([403, 404].includes(await https(path, "POST")), path);
  assert.equal(await https("/api/v1/listener/session", "POST", { Origin: "https://invalid.test" }), 403);
  console.log("TLS trust, allowlist, QR, certificate, origin and default local access passed");
  await page.addInitScript(() => {
    const create = AudioContext.prototype.createMediaElementSource;
    AudioContext.prototype.createMediaElementSource = function (el) {
      window.fileAudio = el;
      window.fileContext = this;
      return create.call(this, el);
    };
  });
  await page.goto(`${base}/`);
  await page.locator("#input").selectOption("file");
  await page.locator('input[type="file"]').setInputFiles({
    name: "route.wav",
    mimeType: "audio/wav",
    buffer: tone(120),
  });
  await page.getByLabel("Start at").fill("00:15");
  await btn(page, "Start broadcast").click();
  await page.getByRole("checkbox").check();
  await btn(page, "Start mock broadcast").click();
  await expect(page.locator(".pill")).toHaveText("Live", { timeout: 20000 });
  const desktop = await ctx.newPage();
  await desktop.goto(`${base}/listen/`);
  await btn(desktop, "Start listening").click();
  await expect(desktop.locator(".textBox")).toContainText(/[а-я]/i, { timeout: 13000 });
  const phones = await Promise.all([mobile(b, "Pixel 7"), mobile(w, "iPhone 15")]);
  for (const [i, p] of phones.entries()) {
    await expect(p.locator(".textBox")).toContainText(/[а-я]/i, { timeout: 13000 });
    await expect
      .poll(async () => await p.evaluate(() => window.level.sounding), { timeout: 15000 })
      .toBeGreaterThan(3);
    assert.equal(await p.evaluate(() => window.wireFormat), "audio/x-crosslink-opus-v1");
    console.log("Mobile", i, await p.evaluate(() => window.level));
    assert((await p.evaluate(() => window.level.running)) > 0);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  }
  await expect.poll(async () => (await data()).staff.listeners).toBeGreaterThanOrEqual(3);
  const legacy = await phones[0].evaluate(async () => {
    const controller = new AbortController();
    try {
      const response = await fetch(window.audioUrl, { signal: controller.signal });
      const first = await response.body.getReader().read();
      return [response.headers.get("content-type"), first.value.length > 0];
    } finally {
      controller.abort();
    }
  });
  assert.deepEqual(legacy, ["application/octet-stream", true]);
  console.log("Concurrent Opus and legacy PCM passed");
  const epoch = (await status()).epoch;
  const position = () => page.evaluate(() => window.fileAudio.currentTime);
  const before = await position();
  assert(before > 15);
  const phone = phones[1];
  const count = await phone.evaluate(() => window.level.sounding);
  await phone.evaluate(() => window.outputContext.suspend());
  await expect
    .poll(() => phone.evaluate(() => window.level.sounding), { timeout: 10000 })
    .toBeGreaterThan(count + 2);
  await expect.poll(position).toBeGreaterThan(before + 0.5);
  const pausedAt = await page.evaluate(() => {
    window.fileAudio.pause();
    return window.fileAudio.currentTime;
  });
  await expect.poll(position).toBeGreaterThan(pausedAt + 0.5);
  // Simulate a frozen decoder that still reports playing while Web Audio runs.
  const frozenAt = await page.evaluate(() => {
    window.fileAudio.playbackRate = 0;
    return window.fileAudio.currentTime;
  });
  await expect.poll(position, { timeout: 8000 }).toBeGreaterThan(frozenAt + 0.5);
  assert.equal(await page.evaluate(() => window.fileAudio.playbackRate), 1);
  assert.equal((await status()).epoch, epoch);
  await page.evaluate(() => window.fileContext.suspend());
  await expect.poll(() => page.evaluate(() => window.fileContext.state)).toBe("running");
  await page.evaluate(() => {
    const el = window.fileAudio;
    el.play = () => Promise.reject(new Error("gesture required"));
    el.pause();
  });
  await expect(btn(page, "Resume file")).toBeVisible();
  const blockedAt = await position();
  await page.evaluate(() => {
    delete window.fileAudio.play;
  });
  await btn(page, "Resume file").click();
  await expect.poll(position).toBeGreaterThan(blockedAt + 0.5);
  await expect.poll(() => page.locator("meter").evaluate((m) => m.value)).toBeGreaterThan(-40);
  assert.equal((await status()).epoch, epoch);
  assert(await desktop.evaluate(() => !document.querySelector("audio").paused));
  console.log("Concurrent desktop and phone playback, automatic and manual recovery passed");
  await btn(phones[0], "Mute").click();
  await btn(phones[0], "Reconnect now").click();
  await expect(btn(phones[0], "Unmute")).toBeVisible();
  await expect(phones[0].getByText("Listening live", { exact: true })).toBeVisible();
  await btn(phones[1], "Text only").click();
  await expect(phones[1].getByText("Following live captions", { exact: true })).toBeVisible();
  await btn(phones[1], "Audio + text").click();
  await expect(phones[1].getByText("Listening live", { exact: true })).toBeVisible({ timeout: 12000 });
  console.log("Muted reconnect and WebKit text-only switch passed");
  await btn(phones[0], "Text only").click();
  await expect(phones[0].getByText("Following live captions", { exact: true })).toBeVisible();
  const start = await position();
  for (let i = 0; i < 3; i++) {
    await btn(phone, "Text only").click();
    await expect(phone.getByText("Following live captions", { exact: true })).toBeVisible();
    const prior = await phone.evaluate(() => window.level.sounding);
    await btn(phone, "Audio + text").click();
    await expect
      .poll(() => phone.evaluate(() => window.level.sounding), { timeout: 12000 })
      .toBeGreaterThan(prior + 3);
    assert.equal((await status()).epoch, epoch);
    assert.equal((await status()).state, "live");
  }
  await expect.poll(position).toBeGreaterThan(start + 1);
  assert(await desktop.evaluate(() => !document.querySelector("audio").paused));
  console.log("Last phone leaving and returning to audio three times passed");
  const feed = (p, from, count) =>
    p.evaluate(
      async ({ generation, from, count }) => {
        for (let i = from; i < from + count; i++) {
          const row = {
            version: 1,
            generation,
            language: "ru",
            sequence: i,
            segmentId: i,
            text: `Строка ${i}. ${"Проверка автоматической прокрутки. ".repeat(2)}`,
            serverTimeMs: Date.now(),
            status: "final",
          };
          window.captions.dispatchEvent(new MessageEvent("caption", { data: JSON.stringify(row) }));
          await new Promise(requestAnimationFrame);
        }
      },
      { generation, from, count },
    );
  const generation = (await status()).generation;
  for (const p of phones) {
    const box = p.locator(".textBox");
    const gap = () => box.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
    await feed(p, 10000, 45);
    await expect(box.locator("p")).toHaveCount(30);
    await expect.poll(gap).toBeLessThan(3);
    await btn(p, "Increase text size").click();
    await expect.poll(gap).toBeLessThan(3);
    await box.evaluate((el) => el.scrollBy(0, -400));
    await expect(btn(p, "Jump to live")).toBeVisible();
    await feed(p, 10045, 2);
    assert((await gap()) > 30);
    await btn(p, "Jump to live").click();
    await expect.poll(gap).toBeLessThan(3);
  }
  console.log("Rolling captions, text resizing, manual review and jump to live passed");
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  assert.equal(await https("/listen/"), 200);
  // The first phone is intentionally in text-only mode. The second still plays audio.
  const cut = await phone.evaluate(() => window.level.scheduled);
  await expect
    .poll(() => phone.evaluate(() => window.level.scheduled), { timeout: 8000 })
    .toBeGreaterThan(cut + 4);
  await expect(phones[0].getByText("Following live captions", { exact: true })).toBeVisible();
  assert.equal((await status()).state, "live");
  console.log("Turning off Tailscale preserved local phone playback");
  await toggle.click();
  await expect(toggle).toBeChecked();
  const rejoined = await mobile(w, "iPhone 15");
  await expect(rejoined.locator(".textBox")).toContainText(/[а-я]/i, { timeout: 13000 });
  await expect.poll(() => rejoined.evaluate(() => window.level.sounding)).toBeGreaterThan(0);
  const stalled = await page.evaluate(() => {
    const el = window.fileAudio;
    el.play = () => Promise.reject(new Error("blocked"));
    el.pause();
    return Math.floor(el.currentTime);
  });
  await expect.poll(async () => (await status()).state, { timeout: 15000 }).toBe("ended");
  await expect(page.getByLabel("Start at")).toBeVisible();
  assert.equal((await status()).state, "ended");
  const cue = await page.getByLabel("Start at").inputValue();
  assert.equal(
    cue.split(":").reduce((total, n) => total * 60 + Number(n), 0),
    stalled,
  );
  console.log("Persistent interruption stopped the broadcast and preserved the cue");
} finally {
  if (await btn(page, "Stop broadcast").isVisible()) await btn(page, "Stop broadcast").click();
  if ((await toggle.isVisible()) && (await toggle.isChecked())) await toggle.click();
  await b.close();
  await w.close();
}
