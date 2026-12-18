import { z } from "zod";

// Only new input is available to the admin. Saved values never travel back.
export const openAIKey = z
  .string()
  .trim()
  .regex(/^sk-[a-zA-Z0-9_-]{16,1000}$/);
export const keyState = z.enum(["empty", "temporary", "saved", "unreadable"]);
export const keyStatus = z.object({
  state: keyState,
  revision: z.uuid(),
  publicKey: z.base64().max(1024),
  updated: z.int().nonnegative().nullable(),
});
export type KeyStatus = z.infer<typeof keyStatus>;
export const envelope = z
  .object({
    version: z.literal(1),
    wrapped: z.base64().length(512),
    iv: z.base64().length(16),
    data: z.base64().min(48).max(1400),
  })
  .strict();
export const keyUpdate = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), revision: z.uuid(), sealed: envelope }).strict(),
  z.object({ action: z.literal("remove"), revision: z.uuid() }).strict(),
]);
export type KeyUpdate = z.infer<typeof keyUpdate>;
export const keyContext = "Crosslink Translator / OpenAI key / v1";
function b64(buffer: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(buffer)));
}

// Use a fresh random AES key for every save, wrapped for this installation's worker.
export async function sealKey(value: string, publicKey: string) {
  const bytes = new TextEncoder().encode(openAIKey.parse(value));
  try {
    const recipient = await crypto.subtle.importKey(
      "spki",
      Uint8Array.from(atob(publicKey), (c) => c.charCodeAt(0)),
      { name: "RSA-OAEP", hash: "SHA-256" },
      false,
      ["wrapKey"],
    );
    const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(keyContext) },
      key,
      bytes,
    );
    const wrapped = await crypto.subtle.wrapKey("raw", key, recipient, "RSA-OAEP");
    return envelope.parse({ version: 1, wrapped: b64(wrapped), iv: b64(iv.buffer), data: b64(data) });
  } finally {
    bytes.fill(0);
  }
}
