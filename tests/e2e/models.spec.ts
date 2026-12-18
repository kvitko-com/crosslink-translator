import { test, expect } from "@playwright/test";
import { signIn } from "./staff.ts";
test("admin saves independent AI settings without sending an AI request", async ({ page, baseURL }) => {
  test.skip(!process.env.ISOLATED_PREP_FIXTURE || !process.env.ISOLATED_TEST_PASSWORD);
  const url = "/api/v1/admin/models";
  expect((await page.request.get(url)).status()).toBe(401);
  await page.goto("/admin/#models");
  await signIn(page);
  const live = page.getByLabel("Enhanced translation model");
  await expect(live).toHaveValue("gpt-6-luna");
  const speech = page.getByLabel("Speech model");
  await expect(speech).toHaveValue("gpt-realtime-2.1-mini");
  await speech.selectOption("gpt-realtime-2.1");
  const old = await (await page.request.get(url)).json();
  await live.selectOption("gpt-6.2-sol");
  await expect(page.getByLabel("Enhanced translation reasoning effort")).toHaveValue("low");
  await page.getByLabel("Sermon analysis reasoning effort").selectOption("high");
  await page.getByLabel("Enhanced wording").selectOption("exact");
  await expect(page.getByRole("button", { name: "Test translation" })).toBeDisabled();
  await page.getByText("Save settings", { exact: true }).click();
  await expect(page.getByText(/Settings saved/)).toBeVisible();
  await page.reload();
  await expect(speech).toHaveValue("gpt-realtime-2.1");
  await expect(live).toHaveValue("gpt-6.2-sol");
  await expect(page.getByLabel("Enhanced wording")).toHaveValue("exact");
  expect((await (await page.request.get("/api/v1/staff/preparation")).json()).reviewModel.effort).toBe(
    "high",
  );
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
  await page.getByText("Restore defaults").click();
  await expect(speech).toHaveValue("gpt-realtime-2.1-mini");
  await expect(live).toHaveValue("gpt-6-luna");
  await page.getByText("Save settings", { exact: true }).click();
  await expect(page.getByText(/Settings saved/)).toBeVisible();
});
