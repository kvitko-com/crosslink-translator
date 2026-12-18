import { z } from "zod";

// Only share a listener origin and its fixed route. Never accept credentials or query tokens.
export const listenerLink = z
  .string()
  .trim()
  .max(300)
  .regex(/^https:\/\/[a-zA-Z0-9.-]+(?::\d{1,5})?(?:\/listen\/?|\/)?$/)
  .transform((raw, ctx) => {
    try {
      const url = new URL(raw);
      if (
        !z.hostname().safeParse(url.hostname).success ||
        url.port === "0" ||
        !url.hostname.includes(".") ||
        /(?:^|\.)sk-/i.test(url.hostname)
      )
        throw Error();
      return `${url.origin}/listen/`;
    } catch {
      ctx.addIssue({ code: "custom", message: "Invalid listener address." });
      return z.NEVER;
    }
  });
export const qrTarget = z.enum(["local", "tailscale"]);
export const qrChange = z.object({ target: qrTarget, url: listenerLink.nullable() }).strict();
export const qrSettings = z.object({
  local: z.string(),
  tailscale: z.string(),
  overrides: z.object({ local: listenerLink.optional(), tailscale: listenerLink.optional() }),
});
