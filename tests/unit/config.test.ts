import { expect, it } from "vitest";
import { config } from "../../packages/config/index.ts";
import { usage } from "../../packages/contracts/index.ts";
it("locks down the local environment", () => {
  const opts = {
    APP_ENV: "local",
    TRANSLATION_PROVIDER: "mock",
    LIVEKIT_INTERNAL_URL: "ws://livekit:7880",
  };
  expect(config(opts).provider).toBe("mock");
  expect(() => config({ ...opts, NODE_ENV: "production" })).toThrow();
  expect(() => config({ ...opts, TRANSLATION_PROVIDER: "openai" })).toThrow();
});
it("rounds cumulative cost once", () => {
  expect(usage(90 * 60000, 3, 34000)).toBe(9180000);
});
