import { test, expect, type Page } from "@playwright/test";
async function picture(page: Page, name: string) {
  if (process.env.PREVIEW) await page.screenshot({ path: `.local/${name}.png`, fullPage: true });
}
test("studio to mobile listener and display over real WebRTC in mock mode", async ({
  page,
  browser,
}) => {
  const base = "http://localhost:3000";
  const r = await page.request.get("/api/v1/public/active");
  const state = await r.json();
  expect(state.provider).toBe("mock");
  expect(["idle", "ended"]).toContain(state.state);
  page.on("pageerror", (e) => console.log("studio", e.name, e.message.slice(0, 100)));
  await page.goto("/");
  await expect(page.getByText("Broadcast studio")).toBeVisible();
  await picture(page, "desktop");
  await page.setViewportSize({ width: 375, height: 850 });
  await picture(page, "small");
  await page.setViewportSize({ width: 1440, height: 960 });
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 }, baseURL: base });
  guest.on("pageerror", (e) => console.log("guest", e.name, e.message.slice(0, 100)));
  await guest.goto("/listen");
  await expect(guest.getByText("Check again")).toBeVisible();
  await picture(guest, "waiting");
  const stop = page.getByRole("button", { name: "Stop broadcast" });
  try {
    await page.getByRole("switch", { name: "Spanish" }).click();
    await page.getByRole("button", { name: "Test input" }).click();
    await page.getByRole("button", { name: "Start broadcast" }).click();
    await page.getByRole("checkbox").check();
    await page.getByText("Start mock broadcast").click();
    await expect(page.locator(".pill")).toHaveText("Live", { timeout: 24000 });
    await expect(guest.getByLabel("Listening language")).toHaveValue("ru");
    const readStaff = async () =>
      (await (await page.request.get("/api/v1/staff/broadcasts/current")).json()).staff;
    await page.getByLabel("Edit service title").click();
    await page.getByRole("textbox", { name: "Service title" }).fill("Evening Service");
    await page.getByText("Save title").click();
    await expect(guest.getByRole("heading", { name: "Evening Service" })).toBeVisible();
    expect((await readStaff()).channels.every((x: { samples: number }) => !x.samples)).toBe(true);
    await guest.getByText("Start listening").click();
    await expect(guest.locator(".textBox")).toContainText(/[а-я]/i);
    await expect(page.locator(".healthLine").filter({ hasText: "Russian" })).toContainText("Healthy");
    await expect(guest.getByText(/Use headphones/)).toHaveCount(0);
    await expect(guest.locator(".textBox")).toHaveCSS("font-size", "18px");
    await guest.getByLabel("Increase text size").click();
    await expect(guest.locator(".textBox")).toHaveCSS("font-size", "20px");
    await guest.getByLabel("Decrease text size").click();
    for (const [width, height] of [
      [440, 810],
      [390, 665],
      [320, 550],
      [390, 844],
    ]) {
      await guest.setViewportSize({ width, height });
      await expect
        .poll(() => guest.locator(".player").evaluate((el) => el.getBoundingClientRect().bottom))
        .toBeLessThanOrEqual(height - 10);
      await expect
        .poll(() =>
          guest.locator(".textBox").evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop),
        )
        .toBeLessThanOrEqual(1);
    }
    await expect
      .poll(() =>
        guest.evaluate(async () => {
          const el = document.querySelector("audio");
          if (!(el?.srcObject instanceof MediaStream) || el.paused) return false;
          const ctx = new AudioContext(),
            analyser = ctx.createAnalyser();
          ctx.createMediaStreamSource(el.srcObject).connect(analyser);
          const buf = new Float32Array(2048);
          let peak = 0;
          for (let n = 0; n < 20; n++) {
            await new Promise((ok) => setTimeout(ok, 30));
            analyser.getFloatTimeDomainData(buf);
            for (const value of buf) peak = Math.max(peak, Math.abs(value));
          }
          await ctx.close();
          return peak > 0.005;
        }),
      )
      .toBe(true);
    await expect.poll(async () => (await readStaff()).counts).toEqual({ ru: 1, es: 0 });
    expect((await readStaff()).channels.find((x: { code: string }) => x.code === "es").samples).toBe(0);
    const ticket = await guest.request.post("/api/v1/listener/session", {
      data: { code: "ru", audio: true },
      headers: { Origin: base, "X-Crosslink": "1" },
    });
    const { token } = await ticket.json();
    const grants = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()).video;
    expect(grants.canPublish).toBe(false);
    expect(grants.canPublishData).toBe(false);
    expect(grants.canSubscribe).toBe(true);
    await picture(page, "onair");
    await picture(guest, "listening");
    await guest.getByLabel("Mute", { exact: true }).click();
    await page.route("**/heartbeat", (r) => r.abort("connectionfailed"), { times: 2 });
    await expect(page.getByText(/Studio check-in missed/)).toBeVisible();
    await expect(page.getByText(/Studio check-in missed/)).toHaveCount(0);
    const beforeRepair = await (await page.request.get("/api/v1/public/active")).json();
    const beat = page.waitForResponse(
      (r) => r.url().endsWith("/heartbeat") && r.status() === 200 && r.request().postDataJSON().media,
    );
    await page.getByRole("button", { name: "Reconnect source" }).click();
    await beat;
    await guest.getByRole("button", { name: "Reconnect now" }).click();
    await expect(guest.getByText("Listening live", { exact: true })).toBeVisible();
    const afterRepair = await (await page.request.get("/api/v1/public/active")).json();
    expect(afterRepair.epoch).toBe(beforeRepair.epoch);
    await expect(guest.getByLabel("Unmute")).toBeVisible();
    await guest.getByLabel("Listening language").selectOption("es");
    await expect(guest.locator(".textBox")).toContainText(/[a-z]/i);
    await expect(guest.getByLabel("Unmute")).toBeVisible();
    await guest.getByText("Text only", { exact: true }).click();
    await expect(guest.locator(".textBox")).toContainText(/[a-z]/i);
    await expect.poll(() => guest.evaluate(() => document.querySelector("audio")?.srcObject)).toBe(null);
    await guest.context().setOffline(true);
    await expect(guest.getByText(/Checking service connection/)).toBeVisible();
    await guest.context().setOffline(false);
    await expect(guest.locator(".textBox")).toContainText(/[a-z]/i);
    await page.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(guest.locator(".pill")).toHaveText("Paused");
    await page.getByText("Resume broadcast", { exact: true }).click();
    await page.getByRole("checkbox").check();
    await page.getByText("Resume mock broadcast").click();
    await expect(guest.locator(".pill")).toHaveText("Live", { timeout: 25000 });
    await expect(guest.locator(".textBox")).toContainText(/[a-z]/i);
    await stop.click();
    await expect(guest.locator(".pill")).toHaveText("Ended");
    await page.goto("/admin/#services");
    const report = page.locator(".serviceReport").first();
    await report.getByText("Performance by language").click();
    await expect(report.locator(".eventList")).toHaveCount(0);
    await expect(report.getByText("Worst health", { exact: true }).first()).toBeVisible();
    await report.getByRole("button", { name: "About Avg. delay", exact: true }).first().click();
    await expect(report.getByText(/Total delay divided/)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(report.locator(".metricNote:visible")).toHaveCount(0);
  } finally {
    if (await stop.isVisible()) await stop.click();
    await guest.close();
  }
});
