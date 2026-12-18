// This scope contains no pages. No fetch handler, cache or database.
// A File is structured-cloned by the browser, never uploaded or read here.
const files = new Map();
self.addEventListener("message", (event) => {
  if (event.origin !== self.location.origin || !event.source?.url) return;
  const page = new URL(event.source.url);
  if (
    page.origin !== self.location.origin ||
    !["/", "/broadcast/", "/broadcast"].includes(page.pathname)
  )
    return;
  const { key, file, action } = event.data ?? {};
  if (typeof key !== "string" || key.length !== 36) return;
  const entry = files.get(key);
  if (action === "read") {
    event.ports[0]?.postMessage(entry && entry.until > Date.now() ? entry.file : null);
    return;
  }
  if (action === "forget") {
    entry?.release();
    return;
  }
  if (action !== "hold" || !(file instanceof File)) return;
  entry?.release();
  // Let a reload reconnect even when the old document was the last client.
  event.waitUntil(
    new Promise((resolve) => {
      const release = () => {
        clearTimeout(timer);
        files.delete(key);
        resolve();
      };
      const timer = setTimeout(release, 25000);
      files.set(key, { file, release, until: Date.now() + 25000 });
    }),
  );
});
