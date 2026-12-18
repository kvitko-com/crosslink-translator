import { expect, it } from "vitest";
import { HealthWindow } from "../../apps/translation-worker/health.ts";
import type { Channel } from "../../packages/contracts/index.ts";
const ready: Channel = {
  code: "ru",
  state: "ready",
  firstAudioMs: 34,
  queueMs: 0,
  gaps: 0,
  samples: 20,
  timing: { wait: 0, played: 0, worst: 0, buffer: 0, translation: 0, voiceTime: 0 },
};
it("uses the mean of played phrases over the last minute and forgets expired delays", () => {
  const h = new HealthWindow();
  expect(h.assess(ready, true, 0).status).toBe("Waiting");
  h.played(14000, 100);
  expect(h.assess(ready, true, 100).status).toBe("Degraded");
  h.played(10000, 200);
  expect(h.assess(ready, true, 200)).toMatchObject({ average: 12000, status: "Elevated delay" });
  h.played(0, 300);
  expect(h.assess(ready, true, 300)).toMatchObject({ average: 8000, status: "Elevated delay" });
  expect(h.assess(ready, true, 60100)).toMatchObject({ average: 5000, played: 2, status: "Healthy" });
  expect(h.assess(ready, true, 60300).status).toBe("Waiting");
});
it("expires gaps without resetting service totals and handles reconnects, idle, and failure", () => {
  const h = new HealthWindow(),
    c = { ...ready, gaps: 2 };
  h.played(1200, 500);
  expect(h.assess(c, true, 500)).toMatchObject({ gaps: 2, status: "Degraded" });
  h.played(1000, 59800);
  expect(h.assess(c, true, 60499).status).toBe("Degraded");
  expect(h.assess(c, true, 60500)).toMatchObject({ gaps: 0, status: "Healthy" });
  expect(h.assess({ ...c, reconnecting: true }, true, 60700).status).toBe("Degraded");
  expect(h.assess(c, false, 60900).status).toBe("Idle");
  expect(h.assess({ ...c, state: "failed" }, false, 61000).status).toBe("Failed");
  expect(c.gaps).toBe(2);
});
it("assesses English drops without assigning AI latency", () => {
  const h = new HealthWindow(),
    c = { ...ready, code: "en" as const, gaps: 1 };
  expect(h.assess(c, false, 10).status).toBe("Degraded");
  expect(h.assess(c, false, 60010)).toMatchObject({ status: "Healthy", played: 0, average: undefined });
});
