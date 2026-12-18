import { test, expect, type Page } from "@playwright/test";
import { tone } from "../tone.ts";
import { signIn } from "./staff.ts";

const btn = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
const toggle = (p: Page, name: string) => p.getByRole("switch", { name, exact: true });
const state = async (p: Page) => (await p.request.get("/api/v1/staff/broadcasts/current")).json();
async function start(page: Page, only: boolean) {
  const status = await (await page.request.get("/api/v1/public/active")).json();
  expect(["idle", "ended"]).toContain(status.state);
  const live = status.provider === "openai";
  expect(live).toBe(!!process.env.ISOLATED_KEYLESS);
  await page.goto("/");
  if (live) {
    await signIn(page);
    const staff = (await state(page)).staff;
    expect(staff.keyState).toBe("empty");
    expect(staff.trialReady).toBe(false);
  }
  await page.locator("#input").selectOption("file");
  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: tone(80) });
  await expect(toggle(page, "English")).not.toBeChecked();
  await toggle(page, "English").click();
  for (const lang of ["Russian", "Spanish", "Ukrainian"]) {
    const choice = toggle(page, lang);
    if ((await choice.count()) && (only || lang !== "Russian") && (await choice.isChecked()))
      await choice.click();
  }
  if (only) await expect(page.getByText(/No API key or AI charges/)).toBeVisible();
  await btn(page, "Start broadcast").click();
  await page.getByRole("checkbox").check();
  await btn(page, live ? "Go live" : "Start mock broadcast").click();
  await expect(page.locator(".pill")).toHaveText("Live", { timeout: 17000 });
}
async function joinEnglish(guest: Page) {
  await guest.goto("/listen/");
  const picker = guest.getByLabel("Listening language");
  await expect(picker.locator("option").first()).toHaveText("English · Original audio");
  await picker.selectOption("en");
  await expect(btn(guest, "Text only")).toHaveCount(0);
  await btn(guest, "Start listening").click();
  await expect(guest.getByText("Listening live", { exact: true })).toBeVisible();
  await expect(guest.locator(".textBox")).toHaveCount(0);
  await expect
    .poll(() =>
      guest.locator("audio").evaluate((el) => el instanceof HTMLAudioElement && el.currentTime > 0.2),
    )
    .toBe(true);
}
test.beforeEach(() => test.skip(!process.env.ISOLATED_PREP_FIXTURE));
test("English only plays original audio with no translation demand or spend", async ({
  page,
  context,
}) => {
  const guest = await context.newPage();
  try {
    await start(page, true);
    await joinEnglish(guest);
    await expect.poll(async () => (await state(page)).staff.counts.en).toBe(1);
    const v = await state(page);
    expect(v.languages).toEqual(["en"]);
    expect(v.staff.estimated).toBe(0);
    expect(v.staff.channels[0].samples).toBeGreaterThan(0);
    const display = await context.newPage();
    await display.goto("/display/captions/");
    await expect(display.getByText(/No caption channels/)).toBeVisible();
    await expect.poll(async () => (await state(page)).staff.listeners).toBe(1);
    await btn(page, "Stop broadcast").click();
    await expect(guest.locator(".pill")).toHaveText("Ended");
  } finally {
    if (await btn(page, "Stop broadcast").isVisible()) await btn(page, "Stop broadcast").click();
  }
});
test("English and Russian switch independently and English does not wake translation", async ({
  page,
  context,
}) => {
  test.skip(!!process.env.ISOLATED_KEYLESS);
  const guest = await context.newPage();
  try {
    await start(page, false);
    await joinEnglish(guest);
    const before = await state(page);
    expect(before.staff.channels.find((c: { code: string }) => c.code === "ru").samples).toBe(0);
    expect(before.staff.estimated).toBe(0);
    await guest.getByLabel("Listening language").selectOption("ru");
    await expect(guest.locator(".textBox")).toContainText(/[а-я]/i);
    await guest.getByLabel("Listening language").selectOption("en");
    await expect(guest.getByText("Listening live", { exact: true })).toBeVisible();
    await expect.poll(async () => (await state(page)).staff.counts).toEqual({ en: 1, ru: 0 });
    await guest.reload();
    await expect(guest.getByLabel("Listening language")).toHaveValue("en");
  } finally {
    if (await btn(page, "Stop broadcast").isVisible()) await btn(page, "Stop broadcast").click();
  }
});
