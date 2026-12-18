"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Radio,
  Headphones,
  Monitor,
  Settings2,
  ChevronDown,
  FlaskConical,
  UserRound,
  X,
  QrCode,
  Captions,
  LogOut,
  ShieldCheck,
  Check,
  RefreshCw,
} from "lucide-react";
import { view, type Lang, type View, languages } from "../../../packages/contracts/index";
export const apiRoot = "/api/v1";
export const service = "/staff/broadcasts";
export function message(e: unknown) {
  return e instanceof Error ? e.message : "Connection interrupted";
}
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api(
  path: string,
  body?: object,
  method = body ? "POST" : "GET",
  key?: string,
  timeout = 8000,
) {
  const res = await fetch(apiRoot + path, {
    method,
    cache: "no-store",
    signal: AbortSignal.timeout(timeout),
    headers: {
      "X-Crosslink": "1",
      ...(path === "/public/active" || path === "/listener/session"
        ? { "X-Crosslink-Direct": "1" }
        : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new ApiError(res.status, data.message || "Service unavailable");
  return data;
}
export function useStatus(staff = false) {
  const [data, set] = useState<View>(),
    [error, fail] = useState(""),
    [loggedOut, logout] = useState(false);
  const seq = useRef(0);
  const refresh = useCallback(async () => {
    const n = ++seq.current;
    try {
      const payload = staff
        ? await api(`${service}/current`).catch(async (e) => {
            if (
              message(e).includes("Sign in") &&
              !sessionStorage.getItem("signedOut") &&
              (await api("/public/config")).provider === "mock"
            ) {
              await api("/auth/local", { role: "admin" });
              return api(`${service}/current`);
            }
            throw e;
          })
        : await api("/public/active");
      const value = view.parse(payload);
      if (n === seq.current) {
        set(value);
        fail("");
      }
    } catch (e) {
      if (n === seq.current) {
        if (staff && message(e).includes("Sign in")) {
          set(undefined);
          logout(true);
        }
        fail(
          e instanceof ApiError && e.status === 403
            ? "Listener access is off or unavailable."
            : "Connection interrupted. Reconnecting…",
        );
      }
    }
  }, [staff]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>,
      cancel = false;
    async function poll() {
      if (staff && sessionStorage.getItem("signedOut")) {
        logout(true);
        return;
      }
      await refresh();
      if (!cancel) timer = setTimeout(poll, error ? 1800 + Math.random() * 1000 : 1200);
    }
    if (!loggedOut) void poll();
    return () => {
      clearTimeout(timer);
      cancel = true;
    };
  }, [refresh, error, staff, loggedOut]);
  async function login(role: string, password?: string) {
    await api("/auth/local", { role, password });
    sessionStorage.removeItem("signedOut");
    logout(false);
    await refresh();
  }
  return { data, error, refresh, login, loggedOut };
}
export type Status = ReturnType<typeof useStatus>;
export function money(micro: number) {
  return `$${(micro / 1e6).toFixed(2)}`;
}
export function duration(ms: number) {
  return [3600000, 60000, 1000]
    .map((d, i) => String(Math.floor(ms / d) % (i ? 60 : 1000)).padStart(2, "0"))
    .join(":");
}
export function Flag({ code }: { code: Lang | "en" }) {
  const name = code === "en" ? "us" : languages[code][2];
  return <span className="flag" style={{ backgroundImage: `url(/${name}.svg)` }} aria-hidden="true" />;
}
export function Brand({ name }: { name?: string }) {
  return (
    <span className="brand">
      <span className="logo" aria-hidden="true" />
      <span>{name || "Crosslink Translator"}</span>
    </span>
  );
}
export function Mode({
  v,
  original = v.languages.length === 1 && v.languages[0] === "en",
}: {
  v: View;
  original?: boolean;
}) {
  return (
    <span className={v.provider === "mock" ? "mock" : "trial"}>
      {v.provider === "mock" ? (
        <>
          <FlaskConical size={15} /> Mock mode
        </>
      ) : original ? (
        "Original audio"
      ) : (
        "AI translation"
      )}
    </span>
  );
}
export function Modal({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dlg = ref.current;
    dlg?.showModal();
    return () => dlg?.close();
  }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={close}>
      <div className="between mb-5">
        <h2>{title}</h2>
        <button className="icon" type="button" aria-label="Close" onClick={close}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Nav({ v, admin = false }: { v: View; admin?: boolean }) {
  const [menu, show] = useState("");
  useEffect(() => {
    function dismiss(e: Event) {
      if (e.target instanceof Element && !e.target.closest(".dropdown")) show("");
    }
    function dismissOnEscape(e: KeyboardEvent) {
      if (e.key === "Escape") show("");
    }
    document.addEventListener("click", dismiss);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("click", dismiss);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, []);
  const toggle = (id: string) => show(menu === id ? "" : id);
  return (
    <header>
      <div className="navBar">
        <a className="home" href="/">
          <Brand name={v.name} />
        </a>
        <nav>
          <a className={!admin ? "here" : ""} href="/broadcast/">
            <Radio />
            Broadcast
          </a>
          <a href="/listen/" target="_blank" rel="noreferrer">
            <Headphones />
            Listen
          </a>
          <div className="dropdown">
            <button type="button" aria-expanded={menu === "display"} onClick={() => toggle("display")}>
              <Monitor />
              Displays <ChevronDown size={15} />
            </button>
            {menu === "display" && (
              <div className="pop">
                <a href="/display/qr/" target="_blank" rel="noreferrer">
                  <QrCode />
                  Join QR code
                </a>
                <a href="/display/captions/" target="_blank" rel="noreferrer">
                  <Captions />
                  Live captions
                </a>
              </div>
            )}
          </div>
          {v.staff?.admin && (
            <a
              className={admin ? "here" : ""}
              href="/admin/"
              target={v.state === "live" || v.state === "starting" ? "_blank" : undefined}
              rel="noreferrer"
            >
              <Settings2 />
              Admin
            </a>
          )}
        </nav>
        <div className="account">
          <Mode v={v} />
          <div className="dropdown">
            <button
              className="user"
              type="button"
              aria-label="Local account"
              onClick={() => toggle("user")}
              aria-expanded={menu === "user"}
            >
              <span>
                <UserRound size={18} />
              </span>
              <ChevronDown size={14} />
            </button>
            {menu === "user" && (
              <div className="pop">
                <strong>Local {v.staff?.admin ? "admin" : "broadcaster"}</strong>
                <button
                  type="button"
                  onClick={async () => {
                    await api("/auth/logout", {});
                    sessionStorage.setItem("signedOut", "yes");
                    location.reload();
                  }}
                >
                  <LogOut /> Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
export function StaffGate({ state }: { state: Status }) {
  const [error, set] = useState("");
  const [access, show] = useState<{ mock?: boolean; admin?: boolean; broadcaster?: boolean }>(),
    [busy, wait] = useState(false);
  useEffect(() => {
    if (state.loggedOut)
      void api("/auth/status")
        .then(show)
        .catch((e) => set(message(e)));
  }, [state.loggedOut]);
  async function enter(role: string, password?: string) {
    wait(true);
    set("");
    try {
      await state.login(role, password);
    } catch (e) {
      set(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <main className="gate">
      <Brand />
      <section className="panel">
        {!state.loggedOut ? (
          <p role="status">{state.error || "Connecting to the studio…"}</p>
        ) : (
          <>
            <div className="scene" />
            {!access ? (
              <p role="status">{error ? "Reload to reconnect." : "Checking staff access…"}</p>
            ) : access.mock ? (
              <>
                <h1>Test studio</h1>
                <button className="primary" type="button" onClick={() => enter("admin")}>
                  <ShieldCheck />
                  Continue as admin
                </button>
                <button className="lightButton" type="button" onClick={() => enter("broadcaster")}>
                  <Radio />
                  Continue as broadcaster
                </button>
              </>
            ) : (
              <>
                <h1>
                  {access.admin ? (access.broadcaster ? "Sign in" : "Admin sign in") : "Set up Admin"}
                </h1>
                {access.admin && (
                  <form
                    className="staffForm"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const data = new FormData(e.currentTarget);
                      void enter(String(data.get("role") || "admin"), String(data.get("password")));
                    }}
                  >
                    {access.broadcaster ? (
                      <label>
                        Account
                        <select name="role" autoComplete="username">
                          <option value="admin">Admin</option>
                          <option value="broadcaster">Broadcaster</option>
                        </select>
                      </label>
                    ) : (
                      <strong>Admin</strong>
                    )}
                    <label>
                      Password
                      <input name="password" required type="password" autoComplete="current-password" />
                    </label>
                    <button disabled={busy} type="submit" className="primary">
                      <ShieldCheck />
                      {busy ? "Signing in…" : "Sign in"}
                    </button>
                  </form>
                )}
                <details open={!access.admin}>
                  <summary>
                    {access.admin ? "Forgot your password?" : "Create your Admin password"}
                  </summary>
                  <p>
                    On the operator Mac, open <strong>Admin Password.command</strong> in the Crosslink
                    Translator folder while the broadcast is stopped. Enter the new Admin password twice.
                    This signs out all staff.
                  </p>
                  {access.broadcaster && (
                    <p>
                      For a Broadcaster password, ask the Admin to set a new one under Admin password.
                    </p>
                  )}
                </details>
              </>
            )}
            <a href="/listen/" className="link">
              Open listener
            </a>
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </section>
    </main>
  );
}
export function StatusBadge({ v }: { v: View }) {
  return (
    <span role="status" className={`pill ${v.state}`}>
      <i />
      {
        { idle: "Standby", starting: "Connecting", live: "Live", paused: "Paused", ended: "Ended" }[
          v.state
        ]
      }
    </span>
  );
}
export function Info({ v }: { v: View }) {
  return (
    <p className="notice">
      {v.provider === "mock" ? (
        <>
          <FlaskConical /> Mock mode uses sample speech and captions. No AI calls or charges.
        </>
      ) : (
        <>
          OpenAI generates the translated voice and captions from live speech. Translations can contain
          errors.
        </>
      )}
    </p>
  );
}
export function Loading({ state }: { state: Status }) {
  return (
    <main className="gate">
      <Brand />
      <p role="status">{state.error || "Connecting…"}</p>
      {state.error && (
        <button type="button" className="lightButton" onClick={state.refresh}>
          <RefreshCw />
          Reconnect
        </button>
      )}
    </main>
  );
}
export function Switch({
  checked,
  label,
  onChange,
  disabled = false,
}: {
  checked: boolean;
  label: string;
  onChange: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="switch"
      disabled={disabled}
      onClick={onChange}
    >
      <span>{checked && <Check size={12} />}</span>
    </button>
  );
}
