import { signIn } from "./staff.ts";
import { test, expect } from "@playwright/test";

test("language controls collapse independently of enabled state", async ({ page }) => {
  const state = await (await page.request.get("/api/v1/public/active")).json();
  test.skip(
    state.provider !== "openai" || !["ended", "idle"].includes(state.state),
    "Live standby only",
  );
  await page.goto("/");
  await signIn(page);
  const header = (name: string) => page.getByRole("button", { name: `${name} settings`, exact: true });
  const spanish = header("Spanish");
  const toggle = page.getByRole("switch", { name: "Spanish" });
  await expect(spanish).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".translationOptions")).toHaveCount(0);
  await spanish.press("Enter");
  await page.getByRole("button", { name: "Enhanced", exact: true }).click();
  await page.getByLabel("Spanish voice").selectOption("marin");
  await header("Russian").click();
  await expect(spanish).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#planPick-ru")).toBeVisible();
  await spanish.click();
  await expect(header("Russian")).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByLabel("Spanish voice")).toHaveValue("marin");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await toggle.click();
  await expect(spanish).toHaveCount(0);
  await expect(page.locator("#settings-es")).toHaveCount(0);
  await expect(page.locator(".languageGroup").filter({ has: toggle })).toHaveText("Spanish");
  await toggle.click();
  await expect(spanish).toHaveAttribute("aria-expanded", "false");
  await spanish.click();
  await expect(page.getByLabel("Spanish voice")).toHaveValue("marin");
  await spanish.press("Space");
  await expect(page.locator(".translationOptions")).toHaveCount(0);
});
