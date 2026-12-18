import { useEffect, useEffectEvent, useRef, useState } from "react";
import { parseStart } from "./file-time";

const storage = "crosslink.studio.file";
const cueKey = "crosslink.studio.file.cue";
const script = "/studio-handoff/worker.js";
async function worker() {
  const registration = await navigator.serviceWorker.register(script);
  const sw = registration.active ?? registration.waiting ?? registration.installing;
  if (!sw) throw Error("File handoff unavailable");
  if (sw.state !== "activated")
    await new Promise<void>((resolve, reject) => {
      sw.addEventListener("statechange", () => {
        if (sw.state === "activated") resolve();
        if (sw.state === "redundant") reject();
      });
    });
  return sw;
}
async function recall(key: string) {
  const sw = (await navigator.serviceWorker.getRegistration(script))?.active;
  if (!sw) return;
  return new Promise<File | undefined>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    const finish = (file?: File) => {
      port1.close();
      clearTimeout(timer);
      resolve(file);
    };
    const timer = setTimeout(() => finish(), 1500);
    port1.onmessage = (e) => finish(e.data instanceof File ? e.data : undefined);
    sw.postMessage({ action: "read", key }, [port2]);
  });
}

// Keep only a random lookup ID and the editable cue in this tab. Browsers can
// evict workers, so the file picker must always remain a usable fallback.
export function useFileHandoff(
  file: File | undefined,
  cue: string,
  eligible: boolean,
  loggedOut: boolean,
  restore: (file: File, start: string) => void,
) {
  const [checking, setChecking] = useState(false);
  const checked = useRef(false);
  const onRestore = useEffectEvent(restore);
  const current = useRef<{ key: string; sw?: ServiceWorker } | undefined>(undefined);
  function forget() {
    checked.current = true;
    const item = current.current;
    current.current = undefined;
    if (item?.sw?.state === "activated") item.sw.postMessage({ action: "forget", key: item.key });
    sessionStorage.removeItem(storage);
    sessionStorage.removeItem(cueKey);
  }
  useEffect(() => {
    if (loggedOut) forget();
  }, [loggedOut]);
  useEffect(() => {
    if (!eligible || file || checked.current || loggedOut) return;
    const key = sessionStorage.getItem(storage);
    if (!key || performance.getEntriesByType("navigation")[0]?.toJSON().type !== "reload") return;
    let cancelled = false;
    setChecking(true);
    void recall(key)
      .then((found) => {
        if (cancelled || checked.current || !found) return;
        const start = sessionStorage.getItem(cueKey) ?? "";
        onRestore(found, parseStart(start) === null ? "00:00" : start);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          checked.current = true;
          setChecking(false);
        }
      });
    return () => {
      cancelled = true;
      setChecking(false);
    };
  }, [eligible, file, loggedOut]);
  useEffect(() => {
    if (!file || loggedOut || !("serviceWorker" in navigator)) return;
    const item: { key: string; sw?: ServiceWorker } = { key: crypto.randomUUID() };
    current.current = item;
    checked.current = true;
    let cancelled = false;
    const hold = () => {
      if (cancelled || current.current !== item || item.sw?.state !== "activated") return;
      item.sw.postMessage({ action: "hold", key: item.key, file });
      sessionStorage.setItem(storage, item.key);
    };
    void worker()
      .then((sw) => {
        item.sw = sw;
        hold();
      })
      .catch(() => {});
    const timer = setInterval(hold, 8000);
    window.addEventListener("pagehide", hold);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("pagehide", hold);
    };
  }, [file, loggedOut]);
  useEffect(() => {
    if (file && !loggedOut && current.current) sessionStorage.setItem(cueKey, cue);
  }, [file, cue, loggedOut]);
  return { checking, forget };
}
