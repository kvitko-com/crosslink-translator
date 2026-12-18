import { signIn } from "./staff.ts";
import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { tone } from "../tone.ts";
test("file playback seeks locally, never requests a microphone or uploads the file", async ({
  page,
}) => {
  const posts: string[] = [];
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => {
      sessionStorage.setItem("mic", "denied");
      throw Error("no microphone");
    };
  });
  const status = await (await page.request.get("/api/v1/public/active")).json();
  expect(["idle", "ended"]).toContain(status.state);
  await page.goto("/");
  if (status.provider !== "mock") await signIn(page);
  await expect(page.getByText("Broadcast studio")).toBeVisible();
  await expect(page.getByRole("button", { name: "Preflight checklist" })).toHaveCount(0);
  if (status.provider === "mock") await page.locator("#input").selectOption("file");
  await expect(page.getByRole("button", { name: "Start broadcast" })).toBeDisabled();
  page.on("request", (r) => {
    if (r.method() !== "GET") posts.push(r.url());
  });
  const picker = page.locator('input[type="file"]');
  await picker.setInputFiles({ name: "bad.mp4", mimeType: "video/mp4", buffer: Buffer.from("bad") });
  await expect(page.getByText(/No playable audio/)).toBeVisible();
  await picker.setInputFiles({ name: "cue.wav", mimeType: "audio/wav", buffer: tone() });
  const cue = page.getByLabel("Start at");
  await cue.fill("");
  await cue.blur();
  await expect(cue).toHaveValue("00:00");
  await cue.fill("05:01");
  await expect(page.getByText("Choose a point before the file ends.")).toBeVisible();
  await expect(page.getByText("Preview audio")).toBeDisabled();
  await cue.fill("00:02");
  await page.getByText("Preview audio").click();
  await expect(page.locator("progress")).toBeVisible();
  await expect
    .poll(async () => Number(await page.locator("progress").getAttribute("value")))
    .toBeGreaterThanOrEqual(2);
  await expect
    .poll(async () => Number(await page.locator("meter").getAttribute("value")))
    .toBeGreaterThan(-40);
  await expect(page.getByText("Preview audio")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("mic"))).toBeNull();
  expect(posts).toHaveLength(0);
  await page.getByLabel("Remove audio file").click();
  await expect(page.getByRole("button", { name: /Choose audio file/ })).toBeVisible();
});
test("live standby declines unarmed starts", async ({ page }) => {
  const before = await (await page.request.get("/api/v1/public/active")).json();
  test.skip(before.provider !== "openai", "Only runs on the live configuration");
  await page.goto("/");
  await signIn(page);
  const staff = await (await page.request.get("/api/v1/staff/broadcasts/current")).json();
  expect(staff.staff.trialReady).toBe(false);
  const r = await page.request.post("/api/v1/staff/broadcasts", {
    headers: { Origin: "http://localhost:3000", "X-Crosslink": "1", "Idempotency-Key": randomUUID() },
    data: { input: "file", languages: ["ru"], confirmed: true, title: "Guard check" },
  });
  expect(r.status()).toBe(409);
  expect((await r.json()).message).toContain("API key");
});
test("a listener can wait for their preferred language without opening a paid session", async ({
  page,
}) => {
  const before = await (await page.request.get("/api/v1/public/active")).json();
  test.skip(before.provider !== "openai", "Only runs on the live configuration");
  expect(["idle", "ended"]).toContain(before.state);
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() !== "GET") posts.push(r.url());
  });
  await page.addInitScript(() => localStorage.setItem("lang", "es"));
  await page.goto("/listen/");
  await page.getByRole("button", { name: "Listen when live" }).click();
  await expect(page.getByLabel("Listening language")).toHaveValue("es");
  await expect(page.getByText("Ready. Waiting for live translation.")).toBeVisible();
  await page.getByRole("button", { name: "Cancel waiting" }).click();
  await expect(page.getByRole("button", { name: "Listen when live" })).toBeVisible();
  expect(posts).toHaveLength(0);
});
