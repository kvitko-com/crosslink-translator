import { test, expect, type Page } from "@playwright/test";
import { writeFile } from "node:fs/promises";
import { tone } from "../tone.ts";
const active = async (page: Page) => (await page.request.get("/api/v1/staff/broadcasts/current")).json();
const stop = (page: Page) => page.getByRole("button", { name: "Stop broadcast" });
const badge = (page: Page) => page.locator(".pill");
const recording = { name: "sample.wav", mimeType: "audio/wav", buffer: tone(90) };
const picker = (page: Page) => page.locator('input[type="file"]');
async function begin(page: Page) {
  await page.getByRole("button", { name: "Start broadcast" }).click();
  await page.getByRole("checkbox").check();
  await page.getByText("Start mock broadcast").click();
  await expect(badge(page)).toHaveText("Live", { timeout: 20000 });
  await page.waitForFunction(() => sessionStorage.getItem("crosslink.studio.source"));
  return active(page);
}
test.beforeEach(async ({ page }) => {
  test.skip(!process.env.ISOLATED_PREP_FIXTURE);
  expect((await (await page.request.get("/api/v1/public/active")).json()).provider).toBe("mock");
  await page.goto("/broadcast/");
  await expect(page.locator("#input")).toBeVisible();
});
test.afterEach(async ({ page }) => {
  if (process.env.ISOLATED_PREP_FIXTURE && (await stop(page).isVisible())) await stop(page).click();
});
test("refresh restores local file cue and republishes only the existing broadcast", async ({
  page,
}, info) => {
  const path = info.outputPath("synthetic.wav");
  await writeFile(path, recording.buffer);
  await page.locator("#input").selectOption("file");
  await picker(page).setInputFiles(path);
  await page.getByLabel("Start at").fill("00:12");
  const before = await begin(page);
  await expect
    .poll(async () => Number(await page.locator("progress").getAttribute("value")))
    .toBeGreaterThan(13);
  const posts: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST") posts.push(r.url());
  });
  await page.reload();
  await expect(badge(page)).toHaveText("Audio interrupted");
  await expect(page.getByText("synthetic.wav", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Start at")).toHaveValue(/00:1[3-9]/);
  await page.getByRole("button", { name: "Resume file" }).click();
  await expect(badge(page)).toHaveText("Live");
  await expect
    .poll(async () => Number(await page.locator("progress").getAttribute("value")))
    .toBeGreaterThan(14);
  const after = await active(page);
  expect(after.staff.id).toEqual(before.staff.id);
  expect(after.epoch).toEqual(before.epoch);
  expect(posts.some((x) => x.endsWith("/broadcasts") || x.endsWith("/resume"))).toBe(false);
  await stop(page).click();
  await expect(badge(page)).toHaveText("Standby");
  await page.reload();
  await expect(badge(page)).toHaveText("Standby");
  expect(await page.evaluate(() => sessionStorage.getItem("crosslink.studio.source"))).toBeNull();
});
test("a copied tab cannot steal the source and a reload can reconnect", async ({ page }) => {
  const before = await begin(page);
  const duplicatePromise = page.waitForEvent("popup");
  await page.evaluate(() => {
    window.open(location.href);
  });
  const duplicate = await duplicatePromise;
  await expect(stop(duplicate)).toBeVisible();
  await expect(duplicate.getByRole("button", { name: "Reconnect source" })).toHaveCount(0);
  await duplicate.close();
  await page.bringToFront();
  // Force the gesture-required path even when Chrome allows autoplay on reload.
  await page.addInitScript(() => {
    const state = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, "state")?.get;
    if (!state) throw Error("Missing audio state");
    let unlocked = false;
    window.addEventListener(
      "pointerdown",
      () => {
        unlocked = true;
      },
      { once: true },
    );
    Object.defineProperty(AudioContext.prototype, "state", {
      get() {
        return unlocked ? state.call(this) : "suspended";
      },
    });
  });
  const token = page.waitForRequest((r) => r.url().endsWith("/token"), { timeout: 9000 });
  await page.reload();
  await expect(badge(page)).toHaveText("Audio interrupted");
  await page.getByRole("button", { name: "Reconnect source" }).click();
  await token;
  await expect(badge(page)).toHaveText("Live");
  expect((await active(page)).epoch).toEqual(before.epoch);
});

test("expired source preserves only a cue and requires a new confirmed start", async ({ page }) => {
  await page.locator("#input").selectOption("file");
  await picker(page).setInputFiles(recording);
  await page.getByLabel("Start at").fill("00:22");
  await begin(page);
  await page.reload();
  await expect(badge(page)).toHaveText("Audio interrupted");
  await expect(badge(page)).toHaveText("Standby", { timeout: 24000 });
  await expect(page.getByText(recording.name, { exact: true })).toBeVisible();
  await expect(page.getByLabel("Start at")).toHaveValue(/00:2[2-9]/);
  await expect(page.getByRole("button", { name: "Start broadcast" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Resume file" })).toHaveCount(0);
  expect((await active(page)).state).toBe("ended");
});

test("missing file reference offers a working picker and rejects the wrong file", async ({ page }) => {
  await page.locator("#input").selectOption("file");
  await picker(page).setInputFiles(recording);
  await begin(page);
  await page.addInitScript(() => sessionStorage.removeItem("crosslink.studio.file"));
  await page.reload();
  const choose = page.getByRole("button", { name: "Choose file", exact: true });
  const upload = async (name: string) => {
    const waiting = page.waitForEvent("filechooser");
    await choose.click();
    await (await waiting).setFiles({ ...recording, name });
  };
  await upload("wrong.wav");
  await expect(page.getByText(/Choose the same recording/)).toBeVisible();
  await upload(recording.name);
  await page.getByRole("button", { name: "Resume file" }).click();
  await expect(badge(page)).toHaveText("Live");
});
test("standby reload retains the selected recording and start time without starting playback", async ({
  page,
}) => {
  await page.locator("#input").selectOption("file");
  await picker(page).setInputFiles(recording);
  await page.getByLabel("Start at").fill("00:19");
  await page.waitForFunction(() => sessionStorage.getItem("crosslink.studio.file"));
  await page.reload();
  await expect(page.getByLabel("Start at")).toHaveValue("00:19");
  await expect(badge(page)).toHaveText("Standby");
  await expect(page.locator("progress")).toHaveCount(0);
  await page.getByLabel("Remove audio file").click();
  await page.reload();
  await expect(page.getByRole("button", { name: /Choose audio file/ })).toBeVisible();
});
