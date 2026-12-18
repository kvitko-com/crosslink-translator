import { readFileSync } from "node:fs";
import { z } from "zod";
export function config(env: Record<string, string | undefined>) {
  if (env.NODE_ENV === "production" || env.APP_ENV !== "local")
    throw Error("This release is for local rehearsal only.");
  const provider = z.enum(["mock", "openai"]).parse(env.TRANSLATION_PROVIDER);
  if (provider === "openai" && env.ALLOW_LIVE_PROVIDER !== "LOCAL_TRIAL")
    throw Error("Paid testing is disabled.");
  return {
    provider,
    rtcURL: z
      .string()
      .regex(/^ws:\/\/(livekit|127\.0\.0\.1):7880$/)
      .parse(env.LIVEKIT_INTERNAL_URL),
  };
}
const secret = z.string().regex(/^[0-9a-f]{64}$/);
export function settings() {
  const credentials = z
    .object({ rtc: secret, worker: secret, session: secret, db: secret })
    .parse(JSON.parse(readFileSync("/settings/local.json", "utf8")));
  return {
    ...config(process.env),
    ...credentials,
    publicUrl: z.literal("http://localhost:3000").parse(process.env.PUBLIC_BASE_URL),
    browserRTC: z.literal("ws://127.0.0.1:7880").parse(process.env.LIVEKIT_PUBLIC_URL),
  };
}
export function workerToken() {
  return secret.parse(readFileSync("/worker/token", "utf8"));
}
