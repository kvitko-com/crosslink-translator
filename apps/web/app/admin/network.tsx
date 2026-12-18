"use client";
import { useCallback, useEffect, useState } from "react";
import { Download, Wifi, Pencil, RotateCcw, Globe } from "lucide-react";
import { z } from "zod";
import { api, apiRoot, message, Switch } from "../shared";
import { listenerLink, qrSettings, type qrTarget } from "../../../../packages/contracts/listener-links";
import { QR } from "../qr";

const network = z.object({
  links: qrSettings,
  available: z.boolean(),
  relayEnabled: z.boolean(),
  local: z
    .object({
      at: z.number(),
      code: z.string().optional(),
      request: z.string().optional(),
      updated: z.boolean(),
      preferred: z.string(),
      detected: z.string(),
      matches: z.boolean(),
      choices: z.array(z.object({ device: z.string(), ip: z.string() })),
    })
    .nullable(),
  funnel: z
    .object({
      at: z.number(),
      status: z.enum(["ready", "off", "blocked", "unknown", "unreachable"]),
    })
    .nullable(),
  url: z.string(),
  fingerprint: z.string(),
});

function stamp(ms?: number) {
  return ms
    ? new Date(ms).toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
        timeZoneName: "short",
      })
    : "No check yet";
}
export function NetworkAccess({
  link,
  refresh,
  children,
  locked,
}: {
  children: React.ReactNode;
  locked: boolean;
  link?: string;
  refresh: () => Promise<void>;
}) {
  const [data, set] = useState<z.infer<typeof network>>();
  const [busy, lock] = useState(false);
  const [issue, fail] = useState("");
  const load = useCallback(async () => {
    try {
      set(network.parse(await api("/admin/network")));
      fail("");
    } catch (e) {
      fail(message(e));
    }
  }, []);
  useEffect(() => {
    if (link !== undefined) void load();
  }, [link, load]);
  const [probe, setProbe] = useState("");
  const [checking, check] = useState(false);
  async function testLink() {
    check(true);
    setProbe("");
    try {
      await load();
      const result = await api("/admin/network/funnel");
      const time = new Date().toLocaleTimeString();
      setProbe(
        result.result === "ok"
          ? `Listener page loaded over HTTPS at ${time}.`
          : result.result === "unavailable"
            ? "Check the Funnel launcher and Tailscale access."
            : `Could not load the Tailscale page at ${time}.${result.code ? ` HTTP ${result.code}` : ""}`,
      );
    } catch (e) {
      setProbe(message(e));
    } finally {
      check(false);
    }
  }
  const [selection, select] = useState("");
  const [progress, notice] = useState("");
  const [updating, update] = useState(false);
  async function choose() {
    if (!data || busy || checking || locked) return;
    lock(true);
    update(true);
    fail("");
    notice("Checking the Mac’s network…");
    try {
      const device = selection || data.local?.preferred || "auto";
      const { request } = await api("/admin/network/interface", { device }, "PATCH");
      // Read only the result of this click. The API reconnects if Docker changes its binding.
      const until = Date.now() + 45000;
      while (Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 800));
        const raw = await api("/admin/network", undefined, "GET", undefined, 2500).catch(() => null);
        if (!raw) {
          notice("Waiting for Studio to reconnect…");
          continue;
        }
        const next = network.parse(raw);
        if (!next.local || next.local.request !== request) continue;
        set(next);
        select("");
        notice(
          !next.local.detected
            ? "No private address found. Check Wi-Fi or select another adapter."
            : next.local.updated
              ? "Address updated. Check the new certificate before connecting phones."
              : "Address checked. No update needed.",
        );
        await refresh();
        return;
      }
      throw new Error("No response from the Mac. Reopen Start Crosslink Translator and try again.");
    } catch (e) {
      notice("");
      fail(message(e));
    } finally {
      lock(false);
      update(false);
    }
  }
  async function toggle() {
    if (!data || busy || !data.available) return;
    setProbe("");
    lock(true);
    fail("");
    try {
      const next = network.parse(await api("/admin/network", { enabled: !data.relayEnabled }, "PATCH"));
      await refresh();
      set(next);
    } catch (e) {
      fail(message(e));
    } finally {
      lock(false);
    }
  }
  return (
    <>
      {data && (
        <>
          <div className="linkCards">
            {(["local", "tailscale"] as const).map((target) => (
              <ListenerCard
                key={target}
                target={target}
                links={data.links}
                busy={busy}
                save={async (url) => {
                  lock(true);
                  try {
                    const links = qrSettings.parse(
                      await api("/admin/network/qr", { target, url }, "PATCH"),
                    );
                    set((prev) => prev && { ...prev, links });
                  } finally {
                    lock(false);
                  }
                }}
              />
            ))}
          </div>
          <p className="qrHelp">
            Edit link changes the QR code only. Restore uses the configured listener address.
          </p>
        </>
      )}
      <div className="linkCards accessControls">
        <div className="lanBox">
          <div className="between">
            <strong>
              <Wifi size={18} />
              Local network access
            </strong>
            <span className="wifiState">{data?.available ? "On" : "Unavailable"}</span>
          </div>
          {data && (
            <>
              <dl className="routeFacts">
                <div>
                  <dt>Listener</dt>
                  <dd>{data.links.local || "No address assigned"}</dd>
                </div>
                <div>
                  <dt>Mac IP</dt>
                  <dd>{data.local?.detected || "Unavailable"}</dd>
                </div>
                <div>
                  <dt>Last check</dt>
                  <dd>{stamp(data.local?.at)}</dd>
                </div>
              </dl>
              <div className="routeChoice">
                <label>
                  Network adapter
                  <select
                    disabled={busy}
                    value={selection || data.local?.preferred || "auto"}
                    onChange={(e) => {
                      select(e.target.value);
                      notice("");
                    }}
                  >
                    <option value="auto">Automatic</option>
                    {data.local?.choices.map((c) => (
                      <option key={c.device} value={c.device}>
                        {c.device} · {c.ip}
                      </option>
                    ))}
                    {data.local &&
                      data.local.preferred !== "auto" &&
                      !data.local.choices.some((c) => c.device === data.local?.preferred) && (
                        <option disabled value={data.local.preferred}>
                          {data.local.preferred} · disconnected
                        </option>
                      )}
                  </select>
                </label>
              </div>
              <button
                type="button"
                className="lightButton"
                disabled={busy || checking || locked}
                onClick={() => void choose()}
              >
                <RotateCcw size={15} />
                {updating ? "Checking address…" : "Check and update address"}
              </button>
              <div>
                <small>
                  {locked
                    ? "Stop the broadcast to check the address."
                    : !data.available
                      ? "Connect to a private network and check the address."
                      : "Changing the address briefly reconnects Studio."}
                </small>
                {progress && <p role="status">{progress}</p>}
              </div>
            </>
          )}
          {issue && <p role="alert">{issue}</p>}
        </div>
        {data && (
          <div className="lanBox">
            <div className="between">
              <strong>
                <Globe size={18} /> Tailscale Funnel
              </strong>
              <Switch
                label="Tailscale access"
                checked={data.relayEnabled}
                disabled={busy || !data.available || checking}
                onChange={() => void toggle()}
              />
            </div>
            <dl className="routeFacts">
              <div>
                <dt>Listener</dt>
                <dd>{data.links.tailscale || "No address assigned"}</dd>
              </div>
              <div>
                <dt>Local relay</dt>
                <dd>
                  {data.funnel && ["ready", "blocked", "unreachable"].includes(data.funnel.status)
                    ? "127.0.0.1:18443"
                    : "Unconfirmed"}
                </dd>
              </div>
              <div>
                <dt>Last check</dt>
                <dd>{stamp(data.funnel?.at)}</dd>
              </div>
            </dl>
            <div className="routeChoice">
              <b>Connection</b>
              <p role="status">
                {!data.relayEnabled
                  ? "Off · Wi-Fi only"
                  : !data.funnel
                    ? "Access enabled. Open Enable Tailscale Funnel.command to set up public listening."
                    : {
                        ready: "Funnel configured · Relay responding",
                        off: "Funnel is off or points elsewhere. Check Enable Tailscale Funnel.command.",
                        blocked:
                          "Waiting for the next relay check. Refresh the connection to test it now.",
                        unreachable:
                          "Relay cannot reach the listener. Reopen Start Crosslink Translator.",
                        unknown: "Cannot read Funnel status. Check that Tailscale is connected.",
                      }[data.funnel.status]}
              </p>
            </div>
            <button
              type="button"
              className="lightButton"
              disabled={checking || busy || !data.relayEnabled}
              onClick={() => void testLink()}
            >
              <RotateCcw size={15} />
              {checking ? "Checking…" : "Refresh connection"}
            </button>
            <div>
              {probe && <p role="status">{probe}</p>}
              <small>Turning off Tailscale disconnects remote listeners. Local Wi-Fi stays on.</small>
              {children}
            </div>
          </div>
        )}
      </div>
      {data?.available && (
        <details className="lanBox phoneSetup">
          <summary>Set up iPhone or Android</summary>
          <p>
            Connect to the same network. For HTTPS, transfer this Mac’s public certificate directly to
            each phone using AirDrop or a trusted file transfer. Only install a certificate you have
            verified.
          </p>
          <a
            className="lightButton"
            href={`${apiRoot}/admin/network/certificate`}
            download="Crosslink-Translator-Local.cer"
          >
            <Download size={15} />
            Download certificate
          </a>
          <p>
            <b>iPhone</b> · Open the file, then go to Settings → Profile Downloaded → Install. In General
            → About → Certificate Trust Settings, enable the certificate you just verified.
          </p>
          <p>
            <b>Android</b> · In Settings search for “Install a certificate”. Choose CA certificate and
            select the file. Names vary by phone.
          </p>
          <p>
            Scan the listener QR in Safari or Chrome. Tap Listen when live or Start listening. Remove the
            certificate when finished testing.
          </p>
          <small>SHA-256 fingerprint</small>
          <code>{data.fingerprint}</code>
        </details>
      )}
    </>
  );
}

function ListenerCard({
  target,
  links,
  busy,
  save,
}: {
  target: z.infer<typeof qrTarget>;
  links: z.infer<typeof qrSettings>;
  busy: boolean;
  save: (url: string | null) => Promise<void>;
}) {
  const [draft, edit] = useState<string | null>(null);
  const [error, fail] = useState("");
  const [notice, notify] = useState("");
  const local = target === "local";
  const label = local ? "Local network" : "Tailscale";
  const detected = links[target];
  const custom = links.overrides[target];
  const url = custom ?? detected;
  async function update(next: string | null) {
    if (busy) return;
    fail("");
    notify("");
    const parsed = listenerLink.nullable().safeParse(next);
    if (!parsed.success) {
      fail(
        "Enter an HTTPS address with a host and optional port. Only /listen/ is supported. Leave out passwords, query strings and fragments.",
      );
      return;
    }
    try {
      await save(parsed.data);
      edit(null);
      notify(next === null ? "Automatic address restored." : "Link saved.");
    } catch (e) {
      fail(message(e));
    }
  }
  return (
    <section className="linkCard" aria-label={label}>
      <h3>
        {local ? <Wifi /> : <Globe />}
        {label}
        <span>{custom ? "Custom" : detected ? "Automatic" : "No address"}</span>
      </h3>
      <p>
        {local
          ? "For devices on the same Wi-Fi as this Mac."
          : "Use Tailscale to connect privately. With Funnel on, anyone with the link can listen."}
      </p>
      {url || local ? (
        <QR key={url} link={url} filename={`crosslink-translator-${target}.png`} />
      ) : (
        <p className="noLink">
          Sign in to Tailscale and reopen Start Crosslink Translator, or enter a listener link below.
        </p>
      )}
      {draft !== null ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void update(draft);
          }}
        >
          <label>
            {label} link
            <input
              type="url"
              required
              maxLength={300}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="https://…/listen/"
              value={draft}
              onChange={(e) => {
                edit(e.target.value);
                fail("");
              }}
              disabled={busy}
            />
          </label>
          <div className="actions">
            <button type="submit" className="primary" disabled={busy}>
              Save link
            </button>
            <button
              type="button"
              className="lightButton"
              disabled={busy}
              onClick={() => {
                edit(null);
                fail("");
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="actions linkControls">
          <button
            type="button"
            className="lightButton"
            disabled={busy}
            onClick={() => {
              edit(url);
              fail("");
              notify("");
            }}
          >
            <Pencil />
            {url ? "Edit link" : "Add link"}
          </button>
          <button
            type="button"
            className="lightButton"
            disabled={busy}
            onClick={() => void update(null)}
          >
            <RotateCcw />
            Restore
          </button>
        </div>
      )}
      {custom && (
        <p className="restoreHint">
          {detected
            ? `Restore to ${detected}`
            : "Restore clears this custom link. No automatic address detected."}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
