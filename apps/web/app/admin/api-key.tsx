"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { LockKeyhole, CircleCheck, Trash2, RefreshCw, ArrowUpRight } from "lucide-react";
import { keyStatus, openAIKey, sealKey, type KeyStatus } from "../../../../packages/contracts/key";
import { api, message } from "../shared";

const endpoint = "/admin/openai-key";
const labels = {
  empty: "Setup required",
  saved: "Key saved",
  temporary: "One-time key",
  unreadable: "Key unavailable",
};

export function ApiKeyPanel({
  active,
  refresh,
  worker,
  kind,
}: {
  active: boolean;
  refresh: () => Promise<void>;
  worker: boolean;
  kind: KeyStatus["state"];
}) {
  const [status, setStatus] = useState<KeyStatus>();
  const [mode, edit] = useState<"view" | "replace" | "remove">("view");
  const [busy, setBusy] = useState(false);
  const [feedback, notify] = useState("");
  const [error, fail] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const load = useCallback(async () => {
    const id = ++request.current;
    try {
      const next = keyStatus.parse(await api(endpoint));
      if (id === request.current) {
        setStatus(next);
        fail("");
      }
    } catch {
      if (id === request.current) {
        setStatus(undefined);
        fail("Could not read the key status. Try again when the worker is online.");
      }
    }
  }, []);
  useEffect(() => {
    if (!active && worker) void load();
    if (active || !worker) {
      edit("view");
      notify("");
      fail("");
      setStatus(undefined);
    }
    return () => {
      ++request.current;
    };
  }, [worker, active, load, kind]);
  useEffect(() => {
    const reset = () => {
      if (input.current) input.current.value = "";
    };
    window.addEventListener("pagehide", reset);
    return () => window.removeEventListener("pagehide", reset);
  }, []);
  const existing = status && status.state !== "empty";
  const removing = mode === "remove";
  function select(next: typeof mode) {
    notify("");
    fail("");
    edit(next);
  }
  async function update() {
    if (!status || busy || active || !worker) return;
    fail("");
    notify("");
    const revision = status.revision;
    const value = input.current?.value.trim() ?? "";
    if (input.current) input.current.value = "";
    if (!removing && !openAIKey.safeParse(value).success) {
      fail("Enter a complete OpenAI project key starting with sk-.");
      input.current?.focus();
      return;
    }
    setBusy(true);
    ++request.current;
    try {
      const body = removing
        ? { action: "remove", revision }
        : {
            action: "save",
            revision,
            sealed: await sealKey(value, status.publicKey).catch(() => {
              throw Error(
                "Encryption failed. Open Admin at http://localhost:3000 in a current browser.",
              );
            }),
          };
      const result = keyStatus.parse(await api(endpoint, body));
      setStatus(result);
      edit("view");
      notify(
        removing ? "Key removed from this computer." : existing ? "API key replaced." : "API key saved.",
      );
      await refresh();
    } catch (e) {
      edit("view");
      fail(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel keyPanel">
      {status && (
        <span className={status.state === "saved" ? "keyBadge configured" : "keyBadge"}>
          {status.state === "saved" && <CircleCheck />}
          {labels[status.state]}
        </span>
      )}
      {active ? (
        <p>Stop the broadcast before changing the API key.</p>
      ) : !worker ? (
        <p>Waiting for the translation worker…</p>
      ) : !status ? (
        !error && <p>Checking key status…</p>
      ) : removing ? (
        <>
          <p>
            Remove this key from Crosslink Translator? Live translation will be unavailable until you add
            another key. The key will still work at OpenAI.
          </p>
          <div className="keyButtons">
            <button type="button" className="danger" disabled={busy} onClick={update}>
              Confirm removal
            </button>
            <button type="button" className="lightButton" disabled={busy} onClick={() => select("view")}>
              Cancel
            </button>
          </div>
        </>
      ) : !existing || mode === "replace" ? (
        <>
          <p>
            {existing
              ? "Enter a new key to replace the current one."
              : "Add a project key for live translation."}{" "}
            Saving a key will not start a paid session.
          </p>
          <div className="keyEntry">
            <label className="keyField">
              <LockKeyhole />
              <input
                key={mode}
                type="password"
                aria-label="OpenAI project key"
                placeholder="Paste project key"
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={1100}
                ref={input}
                disabled={busy}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.repeat) void update();
                }}
              />
            </label>
            <button type="button" className="primary" disabled={busy} onClick={update}>
              {busy ? "Saving…" : existing ? "Save replacement" : "Save API key"}
            </button>
            {existing && (
              <button
                type="button"
                className="lightButton"
                disabled={busy}
                onClick={() => select("view")}
              >
                Cancel
              </button>
            )}
          </div>
          <small>
            Encrypted on this computer and kept across Docker restarts. Enter the key again on a new Mac.
          </small>
        </>
      ) : (
        <>
          <div className="keyRow">
            <div>
              {status.state === "saved" ? (
                <>
                  <strong>Saved on this computer</strong>
                  {status.updated && (
                    <small>
                      Updated{" "}
                      {new Date(status.updated).toLocaleString("en-US", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </small>
                  )}
                </>
              ) : (
                <strong>
                  {status.state === "temporary"
                    ? "Loaded for one broadcast. Replace it to save a reusable key."
                    : "Cannot read the saved key. Replace it or remove it."}
                </strong>
              )}
            </div>
            <div className="keyButtons">
              <button type="button" className="lightButton" onClick={() => select("replace")}>
                <RefreshCw />
                Replace key
              </button>
              <button type="button" className="lightButton removeKey" onClick={() => select("remove")}>
                <Trash2 />
                Remove key
              </button>
            </div>
          </div>
          {status.state === "saved" && (
            <p>
              OpenAI checks access for broadcasts and voice samples.{" "}
              <a className="link" href="/broadcast/">
                Open studio <ArrowUpRight />
              </a>
            </p>
          )}
        </>
      )}
      {error && (
        <div role="alert" className="keyError">
          {error}{" "}
          <button type="button" className="link" onClick={load}>
            Refresh status
          </button>
        </div>
      )}
      {feedback && (
        <p role="status" className="success">
          <CircleCheck />
          {feedback}
        </p>
      )}
    </section>
  );
}
