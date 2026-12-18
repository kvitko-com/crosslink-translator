import { test, expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { signIn } from "./staff.ts";
test("standby protects staff actions, revokes sessions and separates broadcaster access", async ({
  page,
  baseURL,
}) => {
  const password = process.env.ISOLATED_TEST_PASSWORD;
  test.skip(!password, "Requires disposable accounts on isolated standby");
  if (!password) return;
  const headers = { Origin: String(baseURL), "X-Crosslink": "1" };
  const post = (path: string, data: object) => page.request.post(`/api/v1/${path}`, { headers, data });
  for (const role of ["admin", "broadcaster"])
    expect((await post("auth/local", { role })).status()).toBe(401);
  expect((await post("auth/local", { role: "admin", password: randomUUID() })).status()).toBe(401);
  expect((await post("admin/password", {})).status()).toBe(401);
  await page.goto("/admin/");
  await page.getByText("Forgot your password?").click();
  await expect(page.getByText("Admin Password.command")).toBeVisible();
  await signIn(page);
  const other = randomUUID();
  await page.getByRole("button", { name: "Admin password" }).click();
  await page.getByRole("button", { name: "Broadcaster", exact: true }).click();
  await page.getByLabel("Current Admin password").fill(password);
  await page.getByLabel("New password", { exact: true }).fill(other);
  await page.getByLabel("Confirm new password").fill(other);
  await page.getByText("Save password", { exact: true }).click();
  await expect(page.getByText(/Broadcaster password saved/)).toBeVisible();
  const old = await page.context().cookies();
  await page.getByLabel("Local account").click();
  await page.getByText("Sign out", { exact: true }).click();
  await page.getByRole("heading", { name: "Sign in" }).waitFor();
  await page.context().addCookies(old);
  expect((await page.request.get("/api/v1/admin/settings")).status()).toBe(401);
  await signIn(page, other, "broadcaster");
  expect((await page.request.get("/api/v1/admin/settings")).status()).toBe(403);
  expect((await page.request.get("/api/v1/admin/models")).status()).toBe(403);
  expect((await post("staff/preparation/versions", { add: "Example" })).status()).toBe(403);
  expect((await post("admin/password", {})).status()).toBe(403);
});

test("Admin navigation, private fields and listener contrast work on desktop and phones", async ({
  page,
}) => {
  test.skip(!process.env.ISOLATED_TEST_PASSWORD, "Requires isolated standby");
  await page.goto("/admin/#api-key");
  await signIn(page);
  await expect(page.getByLabel("OpenAI project key")).toHaveAttribute("type", "password");
  await page.getByRole("button", { name: "Admin password" }).click();
  await expect(page.getByRole("heading", { name: "Admin password" })).toBeVisible();
  const next = page.getByLabel("New password", { exact: true });
  await next.fill(randomUUID());
  await page.getByRole("button", { name: "Broadcaster", exact: true }).click();
  await expect(next).toHaveValue("");
  await page.getByRole("button", { name: "Recent services" }).click();
  await page.goBack();
  await expect(next).toBeVisible();
  await page.setViewportSize({ width: 320, height: 740 });
  const prep = page.getByRole("region", { name: "Service preparation" });
  await expect(prep.getByRole("link", { name: "Translation settings" })).toHaveAttribute(
    "href",
    "/prepare/?tab=russian",
  );
  await expect(prep.getByRole("link", { name: "Sermon preparation" })).toHaveAttribute(
    "href",
    "/prepare/",
  );
  await expect(page.locator(".adminLayout select")).toHaveCount(0);
  await page.getByRole("button", { name: "Admin password" }).press("Space");
  await expect(next).toHaveCount(0);
  for (const name of ["Studio settings", "OpenAI API key", "Admin password", "Listener access"]) {
    const toggle = page.getByRole("button", { name, exact: true });
    await toggle.press("Enter");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator('.adminToggle[aria-expanded="true"]')).toHaveCount(1);
    await expect(prep.getByRole("link")).toHaveCount(2);
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  }
  const local = page.getByRole("region", { name: "Local network", exact: true });
  const tail = page.getByRole("region", { name: "Tailscale", exact: true });
  await expect(local.getByRole("button", { name: "Save QR" })).toBeVisible();
  await expect(tail).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    const contrast = await page.locator(".lanBox").evaluate((box) => {
      const luminance = (css: string) => {
        const [r, g, b] = (css.match(/\d+/g) ?? []).map((channel) => {
          const c = Number(channel) / 255;
          return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const bg = luminance(getComputedStyle(box).backgroundColor);
      return Array.from(box.querySelectorAll("strong,p,summary"), (el) => {
        const fg = luminance(getComputedStyle(el).color);
        return (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
      });
    });
    expect(Math.min(...contrast)).toBeGreaterThanOrEqual(4.5);
  }
});

test("two detected listener QRs save, reload and restore independently", async ({ page }) => {
  test.skip(
    !process.env.ISOLATED_QR_FIXTURE || !process.env.ISOLATED_TEST_PASSWORD,
    "Requires disposable LAN and Tailscale fixtures",
  );
  await page.goto("/admin/#listener");
  await signIn(page);
  const local = page.getByRole("region", { name: "Local network", exact: true });
  const tail = page.getByRole("region", { name: "Tailscale", exact: true });
  const defaults = ["https://192.168.81.12:8443/listen/", "https://operator.example.ts.net/listen/"];
  const custom = ["https://192.168.81.13:8443/listen/", "https://alternate.example.ts.net/listen/"];
  const cards = [local, tail];
  for (const [i, card] of cards.entries()) {
    await expect(card.locator(".address")).toHaveAttribute("href", defaults[i]);
    await card.getByText("Edit link").click();
    await card.getByRole("textbox").fill("https://example.org/admin/");
    await card.getByText("Save link").click();
    await expect(card.getByRole("alert")).toBeVisible();
    await expect(card.locator(".address")).toHaveAttribute("href", defaults[i]);
    await card.getByRole("textbox").fill(custom[i]);
    await card.getByText("Save link").click();
    await expect(card.locator(".address")).toHaveAttribute("href", custom[i]);
    await expect(card.locator("canvas")).toHaveAttribute("aria-label", `QR code for ${custom[i]}`);
    const file = page.waitForEvent("download");
    await card.getByText("Save QR").click();
    expect((await file).suggestedFilename()).toBe(
      i ? "crosslink-translator-tailscale.png" : "crosslink-translator-local.png",
    );
  }
  await page.reload();
  for (const [i, card] of cards.entries()) {
    await expect(card.locator(".address")).toHaveAttribute("href", custom[i]);
    await card.getByRole("button", { name: "Restore" }).click();
    await expect(card.locator(".address")).toHaveAttribute("href", defaults[i]);
  }
  await expect(local.locator(".address")).toHaveAttribute("href", defaults[0]);
});
