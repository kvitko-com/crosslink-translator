import { test, expect } from "@playwright/test";

// The synthetic mixer itself uses an oscillator, so permit it to run on reload.
// recovery.spec exercises the separate user-gesture fallback.
test.use({
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  },
});
test("USB mixer discovery, meter, exact selection and broadcast with synthetic audio", async ({
  page,
}) => {
  test.skip(!process.env.ISOLATED_PREP_FIXTURE);
  expect((await (await page.request.get("/api/v1/public/active")).json()).provider).toBe("mock");
  await page.addInitScript(() => {
    const media = navigator.mediaDevices;
    let first: MediaStreamTrack | undefined, track: MediaStreamTrack | undefined;
    media.enumerateDevices = async () => [
      {
        kind: "audioinput",
        deviceId: first || sessionStorage.getItem("discovered") ? "usb-1" : "",
        label: first || sessionStorage.getItem("discovered") ? "USB mixer" : "",
      } as MediaDeviceInfo,
    ];
    media.getUserMedia = async (constraints) => {
      const audio = constraints?.audio;
      const id = typeof audio === "object" && audio.deviceId;
      if (first && (!id || typeof id !== "object" || !("exact" in id) || id.exact !== "usb-1"))
        throw Error("Unexpected microphone fallback");
      if (
        sessionStorage.getItem("recovering") &&
        (!id || typeof id !== "object" || !("exact" in id) || id.exact !== "usb-1")
      )
        throw Error("Recovery switched audio devices");
      sessionStorage.setItem("discovered", "yes");
      const ctx = new AudioContext(),
        osc = ctx.createOscillator(),
        dest = ctx.createMediaStreamDestination();
      osc.connect(dest);
      osc.start();
      await ctx.resume();
      track = dest.stream.getAudioTracks()[0];
      if (first) document.body.dataset.released = first.readyState;
      first ??= track;
      return dest.stream;
    };
    window.addEventListener("unplug", () => {
      track?.stop();
      track?.dispatchEvent(new Event("ended"));
    });
  });
  await page.goto("/broadcast/");
  const source = page.locator("#input");
  await expect(source).not.toContainText("USB mixer");
  await page.getByText("Find microphones", { exact: true }).click();
  await source.selectOption("usb-1");
  await expect(page.locator("body")).toHaveAttribute("data-released", "ended");
  await expect
    .poll(async () => Number(await page.locator("meter").getAttribute("value")))
    .toBeGreaterThan(-50);
  await page.evaluate(() => window.dispatchEvent(new Event("unplug")));
  await expect(page.getByText(/Audio input disconnected/)).toBeVisible();
  await page.reload();
  await expect(source).toHaveValue("usb-1");
  await page.getByText("Find microphones", { exact: true }).click();
  await expect(source).toContainText("USB mixer");
  await page.getByText("Test input", { exact: true }).click();
  await expect(page.getByText("End test")).toBeVisible();
  await page.getByRole("button", { name: "Start broadcast" }).click();
  await page.getByRole("checkbox").check();
  await page.getByText("Start mock broadcast").click();
  const stop = page.getByRole("button", { name: "Stop broadcast" });
  try {
    await expect(page.locator(".pill")).toHaveText("Live", { timeout: 24000 });
    const current = async () =>
      (await (await page.request.get("/api/v1/staff/broadcasts/current")).json()).epoch;
    const epoch = await current();
    await page.evaluate(() => sessionStorage.setItem("recovering", "yes"));
    const replacement = page.waitForRequest((r) => r.url().endsWith("/token"), { timeout: 9000 });
    await page.reload();
    await replacement;
    await expect(page.locator(".pill")).toHaveText("Live");
    await expect(source).toHaveValue("usb-1");
    expect(await current()).toEqual(epoch);
  } finally {
    if (await stop.isVisible()) await stop.click();
  }
});
