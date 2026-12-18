import { test, expect } from "@playwright/test";
test("local staff controls, denied microphone, limits and QR download", async ({ page }) => {
  await page.goto("/");
  const status = await (await page.request.get("/api/v1/public/active")).json();
  expect(status.provider).toBe("mock");
  expect(["idle", "ended"]).toContain(status.state);
  await page.context().grantPermissions([]);
  await page.getByLabel("Input device").selectOption("default");
  await expect(page.getByText(/Microphone access denied/)).toBeVisible();
  await page.getByLabel("Input device").selectOption("test");
  await page.getByRole("button", { name: "Edit service title" }).click();
  await page.getByRole("textbox").fill("<em>Safe</em>");
  await page.getByText("Save title").click();
  await expect(page.locator(".serviceName h2")).toHaveText("<em>Safe</em>");
  await expect(page.locator(".serviceName em")).toHaveCount(0);
  await page.goto("/admin");
  await page.getByRole("button", { name: "Studio settings" }).click();
  const channels = page.getByLabel("Channels", { exact: true });
  await expect(channels).toHaveValue("3");
  const original = await channels.inputValue();
  try {
    await channels.fill("1");
    await page.getByText("Save settings").click();
    await expect(page.getByText("Settings saved.")).toBeVisible();
    await page.goto("/");
    await expect(page.getByRole("switch", { name: "Russian" })).toBeChecked();
    await expect(page.getByRole("switch", { name: "Spanish" })).toBeDisabled();
  } finally {
    await page.goto("/admin");
    await page.getByRole("button", { name: "Studio settings" }).click();
    await channels.fill(original);
    await page.getByText("Save settings").click();
    await expect(page.getByText("Settings saved.")).toBeVisible();
  }
  await page.goto("/display/qr");
  await expect(page.locator(".address")).toHaveText(status.joinUrl || "http://localhost:3000/listen");
  const download = page.waitForEvent("download");
  await page.getByText("Save QR").click();
  expect((await download).suggestedFilename()).toBe("crosslink-translator-listen.png");
  await page.goto("/");
  await page.getByLabel("Local account").click();
  await page.getByText("Sign out").click();
  await page.getByText("Continue as broadcaster").click();
  await expect(page.getByText("Broadcast studio")).toBeVisible();
  await expect(page.getByRole("link", { name: "Admin" })).toHaveCount(0);
});
test("narrow listener and display do not request a microphone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => {
      sessionStorage.setItem("triedMicrophone", "yes");
      throw Error("Unexpected capture");
    };
  });
  for (const path of ["/listen", "/display/captions", "/display/qr", "/", "/admin"]) {
    await page.goto(path);
    await expect(page.locator(".mock")).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem("triedMicrophone"))).toBe(null);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
});
