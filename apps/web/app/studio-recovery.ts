import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import type { View } from "../../../packages/contracts/index";

const key = "crosslink.studio.source";
const checkpoint = z.object({
  id: z.uuid(),
  epoch: z.string().min(1),
  device: z.string().min(1),
  recording: z
    .object({ name: z.string(), size: z.number(), duration: z.number(), at: z.number().nonnegative() })
    .optional(),
  time: z.number(),
});
type Checkpoint = z.infer<typeof checkpoint>;

function read() {
  try {
    const saved = checkpoint.parse(JSON.parse(sessionStorage.getItem(key) ?? "null"));
    if (Date.now() - saved.time < 60000) return saved;
  } catch {
    /* Unavailable or stale storage never authorizes a new start. */
  }
}
export function rememberSource(saved?: Checkpoint) {
  try {
    if (saved) sessionStorage.setItem(key, JSON.stringify(saved));
    else sessionStorage.removeItem(key);
  } catch {
    /* Storage is optional for a normal broadcast. */
  }
}

// A duplicate tab can inherit sessionStorage. Only the tab holding the room's
// browser lock may offer recovery. Server authentication and leases still apply.
export function useStudioRecovery(v: View | undefined, loggedOut: boolean, publishing: boolean) {
  const [saved, setSaved] = useState<Checkpoint>();
  const [held, setHeld] = useState("");
  const loaded = useRef(false);
  const staff = v?.staff;
  const running = v?.state === "starting" || v?.state === "live";
  const epoch = running && staff?.owner ? v.epoch : "";
  useEffect(() => {
    if (loggedOut) {
      rememberSource();
      setSaved(undefined);
      loaded.current = true;
      return;
    }
    if (!staff || loaded.current) return;
    loaded.current = true;
    const prior = read();
    if (
      prior &&
      prior.id === staff.id &&
      prior.epoch === epoch &&
      ((staff.input === "file" && prior.device === "file" && prior.recording) ||
        (staff.input === "test" && prior.device === "test" && v?.provider === "mock") ||
        (staff.input === "device" && !["file", "test"].includes(prior.device)))
    )
      setSaved(prior);
    else if (prior?.recording && v?.state === "ended" && staff.reason) setSaved(prior);
    else rememberSource();
  }, [staff, epoch, loggedOut, v?.provider, v?.state]);
  useEffect(() => {
    if (publishing || (v?.state === "ended" && !staff?.reason)) setSaved(undefined);
    if (v?.state === "ended" && !staff?.reason) rememberSource();
  }, [publishing, v?.state, staff?.reason]);
  const claim = epoch && (publishing || saved?.epoch === epoch) ? epoch : "";
  useEffect(() => {
    if (!claim || !navigator.locks) return;
    let cancelled = false;
    let release: () => void;
    const done = new Promise<void>((resolve) => {
      release = resolve;
    });
    void navigator.locks
      .request(`crosslink-source-${claim}`, { ifAvailable: true }, async (lock) => {
        if (!lock || cancelled) return;
        setHeld(claim);
        await done;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      release();
      setHeld("");
    };
  }, [claim]);
  return {
    active:
      !publishing && epoch && held === epoch && saved?.epoch === epoch && saved.id === staff?.id
        ? saved
        : undefined,
    expired: v?.state === "ended" && staff?.reason && !publishing ? saved?.recording : undefined,
    held: !!epoch && held === epoch,
    clear: () => {
      rememberSource();
      setSaved(undefined);
    },
  };
}
