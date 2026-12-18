import { test, expect } from "@playwright/test";

test("mobile captions glide through a full history and respect manual reading and reduced motion", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.route("**/public/active", (route) =>
    route.fulfill({
      json: {
        provider: "mock",
        name: "Test",
        worker: true,
        title: "Test",
        state: "live",
        languages: ["ru"],
        ready: ["ru"],
        generation: 1,
        epoch: "test",
      },
    }),
  );
  await page.route("**/listener/session", (route) =>
    route.fulfill({ json: { token: "", url: "", sid: "test", epoch: "test" } }),
  );
  await page.addInitScript(() => {
    class Feed extends EventTarget {
      constructor() {
        super();
        const row = (id: number) => ({
          segmentId: id,
          sequence: id,
          generation: 1,
          version: 1,
          serverTimeMs: Date.now(),
          language: "ru",
          status: "final",
          text: `Sentence ${id}. A short line of synthetic test captions.`,
        });
        const send = (type: string, value: unknown) =>
          this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(value) }));
        window.addEventListener("next-caption", (e) => send("caption", row((e as CustomEvent).detail)));
        queueMicrotask(() =>
          send("snapshot", { generation: 1, rows: Array.from({ length: 30 }, (_, i) => row(i + 1)) }),
        );
      }
      close() {}
    }
    Object.defineProperty(window, "EventSource", { value: Feed });
  });
  await page.goto("/listen/");
  await page.getByText("Text only", { exact: true }).click();
  await page.getByText("Start captions", { exact: true }).click();
  const box = page.locator(".textBox");
  await expect(box.locator("p")).toHaveCount(30);
  const add = async (id: number) => {
    await page.evaluate(
      (detail) => window.dispatchEvent(new CustomEvent("next-caption", { detail })),
      id,
    );
    await expect(box.locator("p").last()).toContainText(`Sentence ${id}.`);
  };
  const gap = () => box.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
  await expect.poll(gap).toBeLessThanOrEqual(1);
  await add(31);
  const travel = await box.evaluate(async (el) => {
    const row = el.querySelector("p:last-child") as HTMLElement;
    const y = row.getBoundingClientRect().top;
    await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished));
    return y - row.getBoundingClientRect().top;
  });
  expect(travel).toBeGreaterThan(5);
  await box.evaluate((el) => {
    el.scrollTop -= 140;
  });
  const jump = page.getByText("Jump to live");
  await expect(jump).toBeVisible();
  await add(32);
  expect(await gap()).toBeGreaterThan(30);
  await jump.click();
  await expect.poll(gap).toBeLessThanOrEqual(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await add(33);
  expect(await box.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  expect(await gap()).toBeLessThanOrEqual(1);
});
