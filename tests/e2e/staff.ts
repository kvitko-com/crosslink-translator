import { expect, type Page } from "@playwright/test";
export async function signIn(page: Page, password = process.env.ISOLATED_TEST_PASSWORD, role = "admin") {
  if (!password) throw Error("Use an isolated standby stack and a disposable test password.");
  if (role !== "admin") await page.getByRole("combobox", { name: "Account" }).selectOption(role);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".navBar")).toBeVisible();
}
