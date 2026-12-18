import { test, expect } from "@playwright/test";
import { signIn } from "./staff.ts";
test("admin saves independent AI settings without sending an AI request", async ({ page, baseURL }) => {
  test.skip(!process.env.ISOLATED_PREP_FIXTURE || !process.env.ISOLATED_TEST_PASSWORD);
  const url = "/api/v1/admin/models";
  expect((await page.request.get(url)).status()).toBe(401);
  await page.goto("/admin/#models");
  await signIn(page);
  const live = page.getByLabel("Enhanced translation model", { exact: true });
  await expect(live).toHaveValue("gpt-6-luna");
  const speech = page.getByLabel("Speech model", { exact: true });
  await expect(speech).toHaveValue("gpt-realtime-2.1-mini");
  const presets = page.getByRole("group", { name: "Speech presets" });
  const natural = presets.getByRole("button", { name: /Natural cadence/ });
  const measured = presets.getByRole("button", { name: /Measured delivery/ });
  await expect(presets.getByRole("button")).toHaveCount(3);
  await natural.click();
  await expect(natural).toHaveAttribute("aria-pressed", "true");
  await speech.selectOption("gpt-realtime-2.1");
  await expect(natural).toHaveCount(0);
  await expect(presets.getByRole("button")).toHaveCount(2);
  await expect(measured).toHaveAttribute("aria-pressed", "false");
  const old = await (await page.request.get(url)).json();
  const field = (name: string) => page.getByRole("combobox", { name, exact: true });
  const info = page.getByRole("button", { name: "About Late phrase limit" });
  await info.click();
  await expect(page.getByText(/Sentence buffering happens before/)).toBeVisible();
  await info.press("Escape");
  await field("Elevated delay").selectOption("12500");
  await expect(page.getByText("Save settings", { exact: true })).toBeDisabled();
  await field("Degraded delay").selectOption("15500");
  await field("Gaps in 60 seconds").selectOption("3");
  await measured.click();
  await expect(field("Gaps in 60 seconds")).toHaveValue("3");
  await expect(field("Sentence pause")).toHaveValue("180");
  await page.getByText("Save settings", { exact: true }).click();
  await expect(page.getByText(/Settings saved/)).toBeVisible();
  await page.reload();
  await expect(measured).toHaveAttribute("aria-pressed", "true");
  await field("Voice speed").selectOption("130");
  await expect(measured).toHaveAttribute("aria-pressed", "false");
  await field("Clause search").selectOption("4500");
  await live.selectOption("gpt-6.2-sol");
  await expect(page.getByLabel("Enhanced translation reasoning effort", { exact: true })).toHaveValue(
    "low",
  );
  await page.getByLabel("Sermon analysis reasoning effort", { exact: true }).selectOption("high");
  await page.getByLabel("Enhanced wording", { exact: true }).selectOption("exact");
  await expect(page.getByRole("button", { name: "Test translation" })).toBeDisabled();
  await page.getByText("Save settings", { exact: true }).click();
  await expect(page.getByText(/Settings saved/)).toBeVisible();
  await page.reload();
  await expect(speech).toHaveValue("gpt-realtime-2.1");
  await expect(live).toHaveValue("gpt-6.2-sol");
  await expect(page.getByLabel("Enhanced wording", { exact: true })).toHaveValue("exact");
  expect((await (await page.request.get("/api/v1/staff/preparation")).json()).reviewModel.effort).toBe(
    "high",
  );
  await expect(field("Voice speed")).toHaveValue("130");
  await expect(field("Clause search")).toHaveValue("4500");
  expect((await (await page.request.get(url)).json()).tuning).toMatchObject({
    gapCount: 3,
    elevatedMs: 12500,
    degradedMs: 15500,
  });
  const headers = { Origin: String(baseURL), "X-Crosslink": "1" };
  expect((await page.request.patch(url, { headers, data: old })).status()).toBe(409);
  expect(
    (
      await page.request.patch(url, {
        headers,
        data: { ...old, live: { model: "custom", effort: "none" } },
      })
    ).status(),
  ).toBe(400);
  await page.setViewportSize({ width: 320, height: 840 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByText("Reset tuning").click();
  await expect(field("Voice speed")).toHaveValue("122");
  await expect(field("Sentence pause")).toHaveValue("0");
  await expect(speech).toHaveValue("gpt-realtime-2.1");
  await page.getByText("Restore defaults").click();
  await expect(speech).toHaveValue("gpt-realtime-2.1-mini");
  await expect(live).toHaveValue("gpt-6-luna");
  await page.getByText("Save settings", { exact: true }).click();
  await expect(page.getByText(/Settings saved/)).toBeVisible();
});
