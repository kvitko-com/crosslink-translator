import { test, expect } from "@playwright/test";
import { signIn } from "./staff.ts";
import { tone } from "../tone.ts";

test("Studio routes the spoken track independently from English translation", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!process.env.ISOLATED_PREP_FIXTURE);
  const live = (await (await page.request.get("/api/v1/public/active")).json()).provider === "openai";
  test.skip(live && !process.env.ISOLATED_TEST_PASSWORD);
  const admin = "/admin/#studio";
  const api = "/api/v1/admin/settings";
  await page.goto(admin);
  if (live) await signIn(page);
  const source = page.getByRole("combobox", { name: "Spoken language", exact: true });
  await expect(source).toBeVisible();
  const old = await (await page.request.get(api)).json();
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const toggle = (name: string) => page.getByRole("switch", { name, exact: true });
  const headers = { Origin: String(baseURL), "X-Crosslink": "1" };
  try {
    await source.selectOption("ru");
    await expect(button("Russian")).toHaveCount(0);
    await expect(button("English")).toHaveAttribute("aria-pressed", "true");
    await button("German").click();
    await button("Mandarin Chinese").click();
    await expect(button("German")).toHaveAttribute("aria-pressed", "true");
    await page.setViewportSize({ width: 320, height: 850 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    await page.setViewportSize({ width: 1440, height: 960 });
    await button("Save settings").click();
    await expect(page.getByText(/Settings saved/)).toBeVisible();
    await page.reload();
    await expect(source).toHaveValue("ru");
    await expect(button("Mandarin Chinese")).toHaveAttribute("aria-pressed", "true");
    await page.goto("/");
    await expect(toggle("Russian")).not.toBeChecked();
    await expect(toggle("English")).toBeChecked();
    await toggle("Russian").click();
    if (live) {
      await button("English settings").click();
      await button("Enhanced").click();
      await expect(page.getByRole("combobox", { name: "English voice" })).toBeVisible();
      await expect(page.getByText(/without prepared notes/)).toBeVisible();
      for (const sw of await page.locator(".languageGroup [role=switch]").all()) {
        if ((await sw.getAttribute("aria-label")) !== "Russian" && (await sw.isChecked()))
          await sw.click();
      }
      await page.locator("#input").selectOption("file");
      await page
        .locator('input[type="file"]')
        .setInputFiles({ name: "tone.wav", mimeType: "audio/wav", buffer: tone(60) });
      await expect(page.getByText(/No API key or AI charges/)).toBeVisible();
    } else await button("Test input").click();
    await button("Start broadcast").click();
    await page.getByRole("checkbox").check();
    await button(live ? "Go live" : "Start mock broadcast").click();
    await expect(page.locator(".pill")).toHaveText("Live", { timeout: 20000 });
    const guest = await context.newPage();
    await guest.goto("/listen/");
    const picker = guest.getByLabel("Listening language");
    await expect(picker.locator("option").first()).toHaveText("Russian · Original audio");
    await picker.selectOption("ru");
    await guest.getByText("Start listening").click();
    await expect
      .poll(() => guest.locator("audio").evaluate((el: HTMLAudioElement) => el.currentTime))
      .toBeGreaterThan(0.15);
    await expect(guest.locator(".textBox")).toHaveCount(0);
    const state = await (await page.request.get("/api/v1/staff/broadcasts/current")).json();
    expect(state.spoken).toBe("ru");
    expect(state.staff.estimated).toBe(0);
    if (!live) {
      await picker.selectOption("en");
      await expect(guest.locator(".textBox")).toContainText(/Welcome/);
    }
    await guest.close();
  } finally {
    if (await button("Stop broadcast").isVisible()) {
      await button("Stop broadcast").click();
      await expect(button("Start broadcast")).toBeVisible();
    }
    expect((await page.request.patch(api, { headers, data: old })).ok()).toBe(true);
  }
});
