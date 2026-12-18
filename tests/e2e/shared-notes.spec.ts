import { test, expect } from "@playwright/test";
import { signIn } from "./staff.ts";

test("shared sermon workflow with a synthetic English edition on isolated standby", async ({
  page,
  baseURL,
}) => {
  test.skip(
    process.env.ISOLATED_PREP_FIXTURE !== "1" || !process.env.ISOLATED_TEST_PASSWORD,
    "Disposable isolated fixture only",
  );
  const base = "/api/v1/staff/preparation";
  const headers = { Origin: String(baseURL), "X-Crosslink": "1" };
  expect(
    (
      await page.request.post(`${base}/analyze`, { headers, data: { text: "Example", edition: "Auto" } })
    ).status(),
  ).toBe(401);
  await page.goto("/prepare/");
  await signIn(page);
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/review")) requests.push("review");
  });
  await page.locator("summary").filter({ hasText: "Service details" }).click();
  await page.getByLabel("English Bible", { exact: true }).selectOption("Auto");
  await page.locator("summary").filter({ hasText: "Service details" }).click();
  await page.getByText("Paste text instead").click();
  await page
    .getByPlaceholder("Paste the sermon or just the main points…")
    .fill(
      "In a nutshell, the example is simple. “A small silver compass points north across the synthetic valley.”",
    );
  await page.getByLabel("Sermon title (optional)").fill("Synthetic preparation");
  await page.getByRole("button", { name: "Analyze sermon" }).click();
  await page.getByText(/Suggested review/).click();
  const article = page.locator(".finding").filter({ hasText: "Idiom" }).first();
  await article.getByLabel("Russian wording").fill("вкратце");
  await article.getByRole("button", { name: "Accept", exact: true }).click();
  await page.locator(".reviewPanel").getByRole("button", { name: "Spanish" }).click();
  await article.getByRole("button", { name: "Ignore", exact: true }).click();
  await page.getByRole("button", { name: "Analyze sermon" }).click();
  await expect(article.getByText(/Ignored/)).toBeVisible();
  await expect(page.getByLabel("Edition 1")).toHaveValue("Fixture English");
  await page.locator("summary").filter({ hasText: "Service details" }).click();
  await page.getByLabel("Add Bible version").fill("Sample edition");
  await page.getByRole("button", { name: "Add version" }).click();
  await expect(page.getByLabel("English Bible", { exact: true })).toHaveValue("Sample edition");
  await page.getByRole("button", { name: "Use Sample edition for new sermons" }).click();
  await expect(page.getByText("Church default · Sample edition")).toBeVisible();
  await page.getByRole("button", { name: "Save and prepare for broadcast" }).click();
  await expect(page.getByText("Prepared · Synthetic preparation")).toBeVisible();
  let id = "";
  for (const code of ["ru", "es", "uk"]) {
    const data = await (await page.request.get(`${base}?target=${code}`)).json();
    expect(data.preferred).toBe("Sample edition");
    id ||= data.preparedId;
    expect(data.preparedId).toBe(id);
    const saved = data.sermons.find((s: { id: string }) => s.id === id);
    expect(saved.review.findings[0].decision).toEqual({ ru: "accepted", es: "ignored" });
    expect(saved.passages[0].edition).toBe("Fixture English");
  }
  expect(requests).toHaveLength(0);
  await page.setViewportSize({ width: 320, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(page.locator(".reviewPanel .reviewLanguages button").first()).toHaveCSS(
    "white-space",
    "nowrap",
  );
  await page.getByText("Open studio").click();
  await expect(page.getByText("Prepared sermon · Synthetic preparation")).toBeVisible();
  await page.getByText("Clear prepared sermon").click();
  await expect(page.locator(".preparedService")).toHaveCount(0);
  expect((await page.request.post(`${base}/delete`, { headers, data: { id, revision: 1 } })).ok()).toBe(
    true,
  );
});

test("one click fills every language and ranks all references without live AI", async ({ page }) => {
  test.skip(
    process.env.ISOLATED_PREP_FIXTURE !== "1" || !process.env.ISOLATED_TEST_PASSWORD,
    "Isolated fixture only",
  );
  let calls = 0;
  await page.route("**/staff/broadcasts/current", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (json.staff) json.staff.keyState = "saved";
    await route.fulfill({ response, json });
  });
  await page.route("**/staff/preparation/review", async (route) => {
    calls++;
    const { sources } = route.request().postDataJSON();
    await route.fulfill({
      json: {
        title: "Alternate title",
        summary: "Synthetic review",
        outline: [],
        findings: [],
        translations: sources.map((_: string, i: number) => ({
          ru: `пример ${i}`,
          uk: `приклад ${i}`,
          es: `ejemplo ${i}`,
        })),
      },
    });
  });
  await page.goto("/prepare/");
  await signIn(page);
  await page.getByText("Paste text instead").click();
  await page
    .getByPlaceholder("Paste the sermon or just the main points…")
    .fill(
      "Series: Example\n“Example Title”\nIn a nutshell, consider the law and grace.\n" +
        Array.from({ length: 32 }, (_, i) => `Psalm ${i + 1}:1.`).join(" ") +
        "\nMain reading: Isaiah 9:6",
    );
  expect(calls).toBe(0);
  await page.getByRole("button", { name: "Analyze sermon" }).click();
  await expect(page.getByLabel("Sermon title (optional)")).toHaveValue("Example Title");
  await page.getByText(/Suggested review/).click();
  for (const lang of ["Russian", "Spanish", "Ukrainian"]) {
    await page.locator(".reviewPanel").getByRole("button", { name: lang }).click();
    const fields = page.locator(".finding input");
    expect(await fields.count()).toBeGreaterThan(1);
    expect(
      await fields.evaluateAll((nodes) =>
        nodes.every((n) => n instanceof HTMLInputElement && !!n.value.trim()),
      ),
    ).toBe(true);
  }
  expect(calls).toBe(1);
  await page.locator("summary").filter({ hasText: "Scripture readings" }).click();
  await expect(page.getByLabel("Reference 1", { exact: true })).toHaveValue("Isaiah 9:6");
  await expect(page.locator(".readingIndex button")).toHaveCount(33);
  await page.locator(".readingIndex button").last().click();
  await expect(page.getByLabel("Reference 33")).toHaveValue("Psalm 32:1");
});
