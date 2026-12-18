"use client";
import "./admin.css";
import "./diagnostics.css";
import { type ReactNode, useEffect, useState } from "react";
import {
  BookOpen,
  Clock3,
  Mic,
  CheckCircle2,
  Circle,
  RotateCcw,
  Save,
  Languages,
  ArrowRight,
  ChevronDown,
  Settings2,
  QrCode,
  History,
  KeyRound,
  LockKeyhole,
} from "lucide-react";

import {
  language,
  outputOptions,
  languages,
  type Settings,
  prefs,
} from "../../../../packages/contracts/index";
import { StaffGate, useStatus, Nav, Flag, Switch, api, message } from "../shared";
import { Cpu, ScrollText } from "lucide-react";
import { ModelPanel } from "./models";
import { ApiKeyPanel } from "./api-key";
import { NetworkAccess } from "./network";
import { Records } from "./records";
const sections = [
  { id: "studio", name: "Studio settings", icon: Settings2 },
  { id: "listener", name: "Listener access", icon: QrCode },

  { id: "models", name: "AI model settings", icon: Cpu, liveOnly: true },
  { id: "api-key", name: "OpenAI API key", icon: KeyRound, liveOnly: true },
  { id: "password", name: "Admin password", icon: LockKeyhole, liveOnly: true },
  { id: "services", name: "Recent services", icon: History },
  { id: "logs", name: "Logs", icon: ScrollText },
];
const tools = [
  {
    href: "/prepare/?tab=russian",
    name: "Translation settings",
    icon: Languages,
    description: "Languages, voices, Bible editions and vocabulary",
  },
  {
    href: "/prepare/",
    name: "Sermon preparation",
    icon: BookOpen,
    description: "Sermon notes and Scripture readings",
  },
];

function AdminSections({
  menu,
  section,
  children,
}: {
  menu: typeof sections;
  section?: string;
  children: ReactNode;
}) {
  return (
    <div className="adminSections">
      {menu.map(({ id, name, icon: Icon }) => {
        const expanded = section === id;
        return (
          <div key={id} className="adminSection">
            <h3>
              <button
                type="button"
                id={`toggle-${id}`}
                className="adminToggle"
                aria-expanded={expanded}
                aria-controls={`panel-${id}`}
                onClick={() => {
                  location.hash = expanded ? "settings" : id;
                }}
              >
                <Icon aria-hidden="true" />
                {name}
                <ChevronDown aria-hidden="true" />
              </button>
            </h3>
            <section hidden={!expanded} id={`panel-${id}`} aria-labelledby={`toggle-${id}`}>
              {expanded && children}
            </section>
          </div>
        );
      })}
    </div>
  );
}

export default function Admin() {
  const state = useStatus(true),
    v = state.data;
  const [edit, set] = useState<Settings>(),
    [info, show] = useState("");
  const [hash, setHash] = useState("");
  useEffect(() => {
    const read = () => setHash(location.hash.slice(1));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const live = v?.provider === "openai";
  const menu = sections.filter((item) => live || !item.liveOnly);
  const section = menu.find((item) => item.id === hash)?.id;
  useEffect(() => {
    if (!section || !v?.staff?.admin) return;
    const header = document.getElementById(`toggle-${section}`);
    if (
      header &&
      (header.getBoundingClientRect().top < 0 ||
        header.getBoundingClientRect().bottom > innerHeight - 160)
    ) {
      header.scrollIntoView({ block: "start" });
    }
  }, [section, v?.staff?.admin]);

  const allowed = v?.staff?.admin;
  useEffect(() => {
    if (allowed) {
      void api("/admin/settings")
        .then((x) => set({ ...prefs.parse(x), shortTrial: false }))
        .catch((e) => show(message(e)));
    }
  }, [allowed]);
  const spoken = edit?.spoken ?? "en";
  const outputs = edit ? outputOptions(edit, live) : [];
  const ordered = language.options
    .slice()
    .sort((a, b) => languages[a][1].localeCompare(languages[b][1]));
  const phase = v?.state;
  const [accessError, setAccessError] = useState("");
  const [saving, saveBusy] = useState(false);
  const locked = saving || (phase !== "idle" && phase !== "ended");
  if (!v || state.loggedOut) return <StaffGate state={state} />;
  return (
    <>
      <Nav v={v} admin />
      <main className="studio">
        <h1 className="titleRow">Administration</h1>
        {!allowed ? (
          <p>Sign in as a local admin to manage settings.</p>
        ) : (
          <div className="adminLayout">
            {live && (
              <section className="servicePrep" aria-labelledby="prepTitle">
                <h2 id="prepTitle">Service preparation</h2>
                <div>
                  {tools.map(({ href, name, icon: Icon, description }) => (
                    <a key={href} href={href} aria-label={name}>
                      <Icon aria-hidden="true" />
                      <span>
                        <strong>{name}</strong>
                        <small>{description}</small>
                      </span>
                      <ArrowRight aria-hidden="true" />
                    </a>
                  ))}
                </div>
              </section>
            )}
            <section aria-labelledby="settingsTitle">
              <h2 id="settingsTitle">Administration settings</h2>
              <AdminSections menu={menu} section={section}>
                {section === "models" && (
                  <ModelPanel locked={locked} ready={v.worker && v.staff?.keyState === "saved"} />
                )}
                {section === "password" && <Passwords locked={locked} />}
                {section === "api-key" && (
                  <ApiKeyPanel
                    active={v.state !== "idle" && v.state !== "ended"}
                    worker={v.worker}
                    kind={v.staff?.keyState ?? "empty"}
                    refresh={state.refresh}
                  />
                )}
                {section === "studio" && (
                  <section className="panel modelPanel studioAdmin">
                    {edit && (
                      <form
                        onChange={() => show("")}
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (locked) return;
                          saveBusy(true);
                          try {
                            const saved = prefs.parse(
                              await api("/admin/settings", { ...edit, spoken, outputs }, "PATCH"),
                            );
                            set(saved);
                            show("Settings saved. Studio is ready for the next service.");
                            await state.refresh();
                          } catch (e) {
                            show(message(e));
                          } finally {
                            saveBusy(false);
                          }
                        }}
                      >
                        <fieldset disabled={locked}>
                          <div className="tuneGrid">
                            <section className="tuneCard">
                              <h4>
                                <Clock3 size={17} />
                                Service defaults
                              </h4>
                              <label>
                                Display name
                                <input
                                  required
                                  maxLength={55}
                                  value={edit.name}
                                  onChange={(e) => {
                                    set({ ...edit, name: e.target.value });
                                    show("");
                                  }}
                                />
                              </label>
                              <label>
                                Broadcast duration (minutes)
                                <input
                                  required
                                  type="number"
                                  min="1"
                                  max="120"
                                  value={edit.minutes || ""}
                                  onChange={(e) => {
                                    set({ ...edit, minutes: Number(e.target.value) });
                                    show("");
                                  }}
                                />
                              </label>
                              {live ? (
                                <p>
                                  Up to 120 minutes, including time waiting for listeners. OpenAI bills
                                  usage separately.
                                </p>
                              ) : (
                                <div className="inputs">
                                  {(["maxChannels", "budget"] as const).map((k, i) => (
                                    <label key={k}>
                                      {i ? "Limit ($)" : "Channels"}
                                      <input
                                        type="number"
                                        required
                                        min={i ? 0.05 : 1}
                                        step={i ? 0.01 : 1}
                                        max={i ? 15 : 3}
                                        value={edit[k] || ""}
                                        onChange={(e) => {
                                          set({ ...edit, [k]: Number(e.target.value) });
                                          show("");
                                        }}
                                      />
                                    </label>
                                  ))}
                                </div>
                              )}
                            </section>
                            <section className="tuneCard">
                              <h4>
                                <Mic size={17} />
                                Source audio
                              </h4>
                              <label>
                                Spoken language
                                <select
                                  aria-label="Spoken language"
                                  value={spoken}
                                  onChange={(e) => {
                                    const next = language.parse(e.target.value);
                                    set({
                                      ...edit,
                                      spoken: next,
                                      outputs: outputs.map((c) => (c === next ? spoken : c)),
                                    });
                                    show("");
                                  }}
                                >
                                  {ordered.map((c) => (
                                    <option key={c} value={c}>
                                      {languages[c][1]}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <p>
                                Choose the language of the speaker or recording. Studio can also send
                                this audio directly to listeners without AI.
                              </p>
                              {spoken !== (v.spoken ?? "en") && v.englishExternal && (
                                <p role="status">
                                  Saving this change turns off public sharing of the original audio.
                                  Re-enable it under Listener access if needed.
                                </p>
                              )}
                            </section>
                          </div>
                          <div>
                            <div className="tuneToolbar">
                              <h3>
                                <Languages size={18} />
                                Translated languages
                              </h3>
                              <span className="wifiState">{outputs.length} selected</span>
                            </div>
                            <p>
                              Select the channels to offer in Studio. Translation runs only when someone
                              joins a channel.
                            </p>
                          </div>
                          <div className="languageChoices">
                            <div className="sourceChoice">
                              <Flag code={spoken} />
                              <span>
                                <strong>{languages[spoken][1]}</strong>
                                <small>Original audio</small>
                              </span>
                              <Mic size={17} aria-hidden />
                            </div>
                            {ordered
                              .filter((c) => c !== spoken)
                              .map((c) => {
                                const active = outputs.includes(c),
                                  Icon = active ? CheckCircle2 : Circle;
                                return (
                                  <button
                                    type="button"
                                    key={c}
                                    aria-label={languages[c][1]}
                                    aria-pressed={active}
                                    onClick={() => {
                                      set({
                                        ...edit,
                                        outputs: active
                                          ? outputs.filter((x) => x !== c)
                                          : [...outputs, c],
                                      });
                                      show("");
                                    }}
                                  >
                                    <Flag code={c} />
                                    <span>
                                      <strong>{languages[c][1]}</strong>
                                      <small lang={c}>{languages[c][0]}</small>
                                    </span>
                                    <Icon size={17} />
                                  </button>
                                );
                              })}
                          </div>
                          <p>
                            {outputs.length === 0
                              ? "Original audio only. Enable it in Studio to broadcast."
                              : "Quick and Enhanced are available for all pairs. Sermon notes, church vocabulary and verified readings apply to English into Russian, Spanish or Ukrainian."}
                          </p>
                          <div className="modelActions">
                            <button type="submit" className="primary">
                              <Save size={16} />
                              {saving ? "Saving…" : "Save settings"}
                            </button>
                            <button
                              type="button"
                              className="lightButton"
                              onClick={() => {
                                set({
                                  ...edit,
                                  spoken: "en",
                                  outputs: live ? ["ru", "es", "uk"] : edit.enabled,
                                });
                                show("Save settings to apply the language defaults.");
                              }}
                            >
                              <RotateCcw size={16} />
                              Reset languages
                            </button>
                          </div>
                        </fieldset>
                      </form>
                    )}
                    {locked && !saving && <p>Stop the broadcast to change these settings.</p>}
                    {info && <p role="status">{info}</p>}
                  </section>
                )}
                {section === "listener" && (
                  <section className="panel">
                    <NetworkAccess link={v.joinUrl} refresh={state.refresh} locked={locked}>
                      <div className="englishSharing">
                        <div className="langRow">
                          <strong>
                            Allow {languages[v.spoken ?? "en"][1]} on public listener links
                          </strong>
                          <Switch
                            label={`Allow ${languages[v.spoken ?? "en"][1]} on public listener links`}
                            checked={!!v.englishExternal}
                            disabled={locked}
                            onChange={async () => {
                              if (locked) return;
                              saveBusy(true);
                              setAccessError("");
                              try {
                                await api(
                                  "/admin/network/english",
                                  { enabled: !v.englishExternal },
                                  "PATCH",
                                );
                                await state.refresh();
                              } catch (e) {
                                setAccessError(message(e));
                              } finally {
                                saveBusy(false);
                              }
                            }}
                          />
                        </div>
                        <p>
                          Shares original audio through the public link when{" "}
                          {languages[v.spoken ?? "en"][1]} is selected in Studio.
                        </p>
                        {accessError && <p role="alert">{accessError}</p>}
                        {locked && !saving && <p>Stop the broadcast to change original audio access.</p>}
                      </div>
                    </NetworkAccess>
                  </section>
                )}
                {(section === "services" || section === "logs") && (
                  <Records key={section} logs={section === "logs"} />
                )}
              </AdminSections>
            </section>
          </div>
        )}
      </main>
    </>
  );
}

function Passwords({ locked }: { locked: boolean }) {
  const [role, setRole] = useState("admin");
  const [busy, wait] = useState(false),
    [notice, show] = useState("");
  return (
    <section className="panel passwords">
      <p>Change your Admin password or set a separate password for a Broadcaster.</p>
      {locked ? (
        <p>End the broadcast before changing passwords.</p>
      ) : (
        <form
          className="staffForm"
          onChange={() => show("")}
          onSubmit={async (e) => {
            e.preventDefault();
            const form = e.currentTarget,
              data = new FormData(form);
            if (data.get("password") !== data.get("confirm")) return show("New passwords do not match.");
            wait(true);
            show("");
            try {
              await api("/admin/password", {
                role,
                current: data.get("current"),
                password: data.get("password"),
              });
              form.reset();
              if (role === "admin") location.reload();
              else show("Broadcaster password saved. Sign out to switch accounts.");
            } catch (e) {
              show(message(e));
            } finally {
              wait(false);
            }
          }}
        >
          <fieldset disabled={busy}>
            <fieldset className="accountChoice">
              <legend>Account to update</legend>
              {(["admin", "broadcaster"] as const).map((value) => (
                <button
                  type="button"
                  key={value}
                  aria-pressed={role === value}
                  onClick={() => {
                    setRole(value);
                    show("");
                  }}
                >
                  {value === "admin" ? "Admin" : "Broadcaster"}
                </button>
              ))}
            </fieldset>
            <label>
              Current Admin password
              <input
                type="password"
                required
                name="current"
                key={role}
                autoComplete="current-password"
              />
            </label>
            <label>
              New password
              <input
                type="password"
                required
                minLength={15}
                maxLength={128}
                name="password"
                key={role}
                aria-describedby="lengthHelp"
                autoComplete="new-password"
              />
            </label>
            <label>
              Confirm new password
              <input
                type="password"
                required
                minLength={15}
                maxLength={128}
                name="confirm"
                key={role}
                autoComplete="new-password"
              />
            </label>
          </fieldset>
          <p id="lengthHelp">
            Use 15–128 characters.{" "}
            {role === "admin"
              ? "Changing the Admin password signs everyone out, including you."
              : "Changing this password signs out broadcasters only."}
          </p>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? "Saving…" : "Save password"}
          </button>
          {notice && <p role="status">{notice}</p>}
        </form>
      )}
    </section>
  );
}
