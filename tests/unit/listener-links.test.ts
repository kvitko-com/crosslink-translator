import { it, expect } from "vitest";
import { listenerLink } from "../../packages/contracts/listener-links.ts";
it("canonicalizes HTTPS listener links and excludes unsafe QR destinations", () => {
  expect(listenerLink.parse("https://192.168.1.100:8443")).toBe("https://192.168.1.100:8443/listen/");
  expect(listenerLink.parse(" https://Mac.Example.ts.net/listen ")).toBe(
    "https://mac.example.ts.net/listen/",
  );
  for (const value of [
    "http://example.org",
    "javascript:alert(1)",
    "https://name:pass@example.org",
    "https://example.org/admin/",
    "https://example.org/listen/?token=x",
    "https://example.org/#private",
    "https://example.org:99999",
    "https://example.org/../listen/",
    "https://localhost",
    "https://sk-example.example.org",
  ])
    expect(listenerLink.safeParse(value).success).toBe(false);
});
