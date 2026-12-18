"use client";
import { useRef, useState, useEffect, useCallback, useEffectEvent } from "react";
import type { LiveSource } from "./live-source";
import {
  Clock3,
  RefreshCw,
  UsersRound,
  Pencil,
  Play,
  Pause,
  Square,
  Mic,
  AudioLines,
  Languages,
  QrCode,
  ChevronDown,
  ArrowRight,
  Activity,
  Headphones,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Radio,
  KeyRound,
  FileAudio2,
} from "lucide-react";
import {
  type Lang,
  languages,
  liveLimits,
  translations,
  originalOnly,
  outputOptions,
  preparedPair,
} from "../../../packages/contracts/index";
import {
  StaffGate,
  Nav,
  StatusBadge,
  Modal,
  Info,
  Switch,
  Flag,
  useStatus,
  duration,
  service,
  api,
  message,
} from "./shared";
import { FilePanel } from "./file-source";
import { useFileHandoff } from "./file-handoff";
import { clock } from "./file-time";
import { rememberSource, useStudioRecovery } from "./studio-recovery";
import { useInput } from "./input";
import { ModePicker, useInterpretation, Interpretation, title as modeTitle } from "./interpretation";

import { target, type Selection, type Mode, editions } from "../../../packages/contracts/worship";
const ticks = Array.from({ length: 48 }, (_, i) => i);
export default function Studio() {
  const state = useStatus(true),
    { data: v, refresh } = state,
    staff = v?.staff;
  const input = useInput(v?.provider);
  const isFile = input.device === "file";
  const file = input.file;
  const [resumeAt, setResume] = useState<number>();
  const [selection, choose] = useState<Lang[]>(),
    [modal, show] = useState(""),
    [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [checked, mark] = useState(false);
  const live = v?.provider === "openai",
    running = v?.state === "live" || v?.state === "starting",
    inUse = running || v?.state === "paused";
  const [expanded, expand] = useState<Lang>();
  const spoken = v?.spoken ?? "en",
    sourceName = languages[spoken][1];
  const [focused, focus] = useState<Lang>("ru");
  const [plain, configure] = useState<Partial<Record<Lang, Selection>>>({});
  const choices = {
    ru: useInterpretation(live, inUse, staff?.selections?.ru, "ru"),
    es: useInterpretation(live, inUse, staff?.selections?.es, "es"),
    uk: useInterpretation(live, inUse, staff?.selections?.uk, "uk"),
  };
  function configuration(code: Lang) {
    if (preparedPair(spoken, code)) return choices[target.parse(code)];
    const selection: Selection = (inUse && staff?.selections?.[code]) ||
      plain[code] || { revision: 0, voice: "cedar", mode: "quick" };
    function change(patch: Partial<Selection>) {
      configure((old) => ({ ...old, [code]: { ...selection, ...patch } }));
    }
    return {
      basic: true as const,
      code,
      selection,
      selected: selection.mode,
      narrator: selection.voice,
      set: (mode: Mode) => change({ mode }),
      change: (voice: Selection["voice"]) => change({ voice }),
      error: "",
      missing: false,
      data: true,
      sermon: undefined,
    };
  }
  const choice = configuration(focused);
  const prepared = choices.ru.data?.sermons.find((s) => s.id === choices.ru.data?.preparedId);
  const nextMode = choice.selected === "quick" ? "enhanced" : "quick";
  const session = useRef<LiveSource | null>(null);
  const [link, report] = useState("");
  const [cue, setCue] = useState("");
  const [finishing, finish] = useState(false);
  const drain = useRef<
    | { timer: ReturnType<typeof setTimeout>; start: number; quietSince: number; stop: () => void }
    | undefined
  >(undefined);
  useEffect(() => {
    const tail = drain.current;
    if (!tail || !finishing || !staff || state.error) return;
    const now = performance.now();
    if (
      !staff.channels.length ||
      staff.channels.some((c) => c.pendingPhrases || c.speechMs || c.queueMs || c.reconnecting)
    ) {
      tail.quietSince = 0;
      return;
    }
    // Allow a final transcription update, then stop as soon as speech has drained.
    if (!tail.quietSince) tail.quietSince = now;
    if (now - tail.start >= 5000 && now - tail.quietSince >= 1800) tail.stop();
  }, [staff, finishing, state.error]);
  const activeMode = useRef(false);
  useEffect(() => {
    activeMode.current = Object.values(staff?.selections ?? {}).some((s) => s.mode === "enhanced");
  }, [staff?.selections]);
  const [publishing, publish] = useState(false);
  const recovery = useStudioRecovery(v, state.loggedOut, publishing);
  const pending = recovery.active;
  const recording = pending?.recording;
  const handoff = useFileHandoff(
    file.selected?.file,
    file.startText,
    !!staff && isFile && !busy && (!inUse || !!recording),
    state.loggedOut,
    (restored, startText) => {
      if (file.loading || file.selected || busy || !isFile) return;
      chooseRecording(restored);
      if (!recording && !recovery.expired) file.setStart(startText);
    },
  );
  const attempt = useRef(0);
  const automatic = useRef(false);
  const restoreDevice = input.restoreDevice;
  useEffect(() => {
    const device = pending?.device ?? (recovery.expired ? "file" : undefined);
    if (device) restoreDevice(device);
  }, [pending?.device, recovery.expired, restoreDevice]);
  useEffect(() => {
    if (!recovery.held || !publishing || !staff?.id || !v?.epoch || finishing) return;
    const id = staff.id,
      epoch = v.epoch,
      selected = file.selected;
    const save = () => {
      if (session.current?.id !== id) return;
      const at = file.current();
      if (isFile && (!selected || at === undefined)) return;
      rememberSource({
        id,
        epoch,
        device: input.device,
        time: Date.now(),
        recording:
          isFile && selected && at !== undefined
            ? {
                name: selected.file.name,
                size: selected.file.size,
                duration: selected.duration,
                at,
              }
            : undefined,
      });
    };
    save();
    const timer = setInterval(save, isFile ? 500 : 5000);
    window.addEventListener("pagehide", save);
    return () => {
      clearInterval(timer);
      window.removeEventListener("pagehide", save);
    };
  }, [
    recovery.held,
    publishing,
    staff?.id,
    v?.epoch,
    finishing,
    file.selected,
    file.current,
    isFile,
    input.device,
  ]);
  const tryAutomatic = useEffectEvent(() => {
    void start(true, true);
  });
  useEffect(() => {
    if (
      !pending ||
      pending.recording ||
      busy ||
      state.error ||
      automatic.current ||
      input.device !== pending.device ||
      pending.device === "default" ||
      document.visibilityState !== "visible" ||
      performance.getEntriesByType("navigation").at(0)?.toJSON().type !== "reload"
    )
      return;
    if (
      pending.device !== "test" &&
      !input.devices.some((d) => d.deviceId === pending.device && d.label)
    )
      return;
    automatic.current = true;
    tryAutomatic();
  }, [pending, busy, input.device, input.devices, state.error]);
  const release = useCallback(() => {
    ++attempt.current;
    const current = session.current;
    clearTimeout(drain.current?.timer);
    drain.current = undefined;
    finish(false);
    session.current = null;
    publish(false);
    current?.stop();
    report("");
    input.stop();
  }, [input.stop]);
  useEffect(() => () => release(), [release]);
  useEffect(() => {
    if (busy || !publishing || (state.error && !state.loggedOut)) return;
    if (!running || staff?.id !== session.current?.id || !staff?.owner || state.loggedOut) {
      const at = file.current();
      if (v?.state === "ended" && staff?.reason && isFile && at && at < (file.selected?.duration ?? 0)) {
        const saved = clock(at);
        file.setStart(saved);
        setCue(saved);
      }
      release();
    }
  }, [
    publishing,
    busy,
    running,
    staff?.id,
    staff?.owner,
    staff?.reason,
    release,
    state.error,
    state.loggedOut,
    isFile,
    file.current,
    file.setStart,
    file.selected,
    v?.state,
  ]);
  useEffect(() => {
    if (!publishing || !staff?.sourceLost) return;
    const timer = setTimeout(() => session.current?.repairIfMissing(), 1200);
    return () => clearTimeout(timer);
  }, [publishing, staff?.sourceLost]);
  useEffect(() => {
    if (
      !busy &&
      publishing &&
      isFile &&
      v?.state === "live" &&
      session.current?.id === staff?.id &&
      staff?.owner
    )
      file.play();
  }, [busy, file.play, isFile, publishing, staff?.id, staff?.owner, v?.state]);
  const acceptedLimits = useRef("");
  const currentLimits = staff
    ? JSON.stringify([
        liveLimits(staff.settings),
        !!staff.settings.englishExternal,
        spoken,
        staff.settings.outputs,
      ])
    : "";
  useEffect(() => {
    if (modal === "confirm" && currentLimits !== acceptedLimits.current && !busy) {
      mark(false);
      show("");
      fail("Service limits changed in Admin. Review the settings and start again.");
    }
  }, [currentLimits, modal, busy]);
  const languageKey = JSON.stringify([spoken, staff?.settings.outputs, staff?.settings.enabled]);
  useEffect(() => {
    choose(undefined);
    expand(undefined);
  }, [languageKey]);
  if (!staff || !v || state.loggedOut) return <StaffGate state={state} />;
  const limits = staff.settings,
    enabled = outputOptions(limits, live),
    options: Lang[] = [spoken, ...enabled],
    selected = inUse
      ? v.languages
      : (selection ?? (live ? enabled : enabled.slice(0, 1))).filter((c) => options.includes(c));
  const targets = translations(selected, spoken);
  const original = selected.includes(spoken);
  const onlyOriginal = originalOnly(selected, spoken);
  const external = original && !!limits.englishExternal;
  const access = external
    ? `Anyone with the public listener link can hear the original ${sourceName} audio.`
    : `Original ${sourceName} audio is limited to this Mac and local listeners.`;
  const picks = live ? targets.map(configuration) : [];
  const offset = inUse && resumeAt !== undefined ? resumeAt : (file.start ?? 0);
  const canControl = staff.owner || staff.admin;
  const langs = targets.map((c) => languages[c][1]).join(", ");
  const canStart =
    selected.length > 0 &&
    v.worker &&
    !busy &&
    (!live ||
      (input.device !== "test" &&
        (onlyOriginal || staff.trialReady) &&
        picks.every((p) => !!p.data && !p.missing))) &&
    !input.discovering &&
    (!isFile || file.valid) &&
    (!inUse || staff.input !== "file" || (isFile && resumeAt !== undefined));
  const wrongDuration =
    !!recording && !!file.selected && Math.abs(file.selected.duration - recording.duration) >= 0.1;
  const picking = !!recording && (!file.selected || wrongDuration);
  const checkingFile = !!recording && (handoff.checking || file.loading);
  const canRecover =
    !!pending &&
    !busy &&
    !state.error &&
    v.worker &&
    pending.device === input.device &&
    (!recording || (file.valid && !wrongDuration));
  async function start(repair = false, auto = false) {
    if (!staff || !v || (repair ? !canRecover : !canStart)) return;
    const request = ++attempt.current;
    if (!repair) recovery.clear();
    else automatic.current = true;
    lock(true);
    fail("");
    setCue("");
    let id = "";
    try {
      let finished = false;
      const track = await input.broadcast(
        repair && recording && file.start === Math.floor(recording.at) ? recording.at : offset,
        (reason) => {
          finished = true;
          if (reason) {
            fail(reason);
            const at = file.current();
            if (at && at < (file.selected?.duration ?? 0)) {
              file.setStart(clock(at));
              setCue(clock(at));
            }
          }
          if (id && session.current?.id === id) {
            rememberSource();
            const stop = () => {
              if (session.current?.id !== id) return;
              release();
              void api(`${service}/${id}/stop`, {})
                .catch(() => fail("File ended. Check that the broadcast stopped."))
                .finally(refresh);
            };
            if (!reason && isFile && live && activeMode.current) {
              finish(true);
              drain.current = {
                timer: setTimeout(stop, 20000),
                start: performance.now(),
                quietSince: 0,
                stop,
              };
            } else stop();
          }
        },
        auto,
      );
      if (request !== attempt.current) return;
      if (!track && repair) return; // useInput reports permission and device errors.
      if (!track) throw Error("Choose an available audio input first.");
      const { LiveSource } = await import("./live-source");
      if (finished) throw Error("This recording cannot be played.");
      if (request !== attempt.current) return;
      if (repair) {
        id = staff.id;
      } else if (inUse) {
        id = staff.id;
        await api(`${service}/${id}/resume`, {});
      } else {
        const created = await api(
          service,
          {
            title: v?.title,
            spoken,
            languages: selected,
            englishExternal: external,
            input: isFile ? "file" : input.device === "test" ? "test" : "device",
            confirmed: true,
            limits: live ? liveLimits(limits) : undefined,
            selections:
              live && !onlyOriginal
                ? Object.fromEntries(picks.map((p) => [p.code, p.selection]))
                : undefined,
          },
          "POST",
          crypto.randomUUID(),
        );
        id = created.id;
      }
      if (finished) throw Error("File unavailable.");
      const source = new LiveSource(id, track, report, refresh, repair ? v.epoch : undefined);
      session.current = source;
      await source.start();
      if (session.current !== source) return;
      await refresh();
      if (session.current === source) publish(true);
    } catch (e) {
      if (request !== attempt.current) return;
      release();
      fail(message(e));
      if (!repair && id) await api(`${service}/${id}/stop`, {}).catch(() => {});
    } finally {
      show("");
      lock(false);
      await refresh();
    }
  }
  async function action(name: string) {
    recovery.clear();
    lock(true);
    show("");
    fail("");
    setResume(name === "pause" && isFile ? file.current() : undefined);
    release();
    try {
      await api(`${service}/${staff?.id}/${name}`, {});
    } catch (e) {
      fail(message(e));
    } finally {
      await refresh();
      lock(false);
    }
  }
  async function switchMode(interrupt = false, code = focused) {
    if (!staff || !v || !inUse || busy) return;
    lock(true);
    fail("");
    show("");
    try {
      await api(`${service}/${staff.id}/mode`, {
        target: code,
        generation: v.generation,
        mode: interrupt ? "enhanced" : nextMode,
        interrupt,
        confirmed: true,
      });
      if (!interrupt) choice.set(nextMode);
    } catch (e) {
      fail(message(e));
    } finally {
      await refresh();
      lock(false);
    }
  }
  function confirm() {
    acceptedLimits.current = currentLimits;
    fail("");
    if (isFile) input.stop();
    mark(false);
    show("confirm");
  }
  function chooseRecording(next?: File) {
    handoff.forget();
    const saved = recording ?? recovery.expired;
    fail("");
    if (next && saved && (next.name !== saved.name || next.size !== saved.size)) {
      if (recording) {
        fail("Choose the same recording to reconnect this broadcast.");
        return;
      }
      recovery.clear();
    } else if (next && saved && !recording) {
      setCue(clock(saved.at));
      recovery.clear();
    }
    input.chooseFile(next);
    if (next && saved && next.name === saved.name && next.size === saved.size)
      file.setStart(clock(saved.at));
  }
  const interrupted =
    running &&
    (state.error ||
      !v.worker ||
      staff.sourceLost ||
      file.interrupted ||
      (publishing && (!input.format || link)));
  function toggle(c: Lang) {
    if (expanded === c) expand(undefined);
    if (selected.includes(c)) choose(selected.filter((x) => x !== c));
    else if (c === spoken || live || targets.length < limits.maxChannels)
      choose(c === spoken ? [c, ...selected] : [...selected, c]);
  }
  return (
    <>
      <Nav v={v} />
      <main className="studio">
        <div className="between titleRow">
          <h1>Broadcast studio</h1>
          <a href="/display/qr/" target="_blank" rel="noreferrer" className="lightButton">
            <QrCode />
            Join QR code
          </a>
        </div>
        <section className="hero">
          {running && (!publishing || interrupted) ? (
            <span role="status" className="pill starting">
              <i />
              {state.error
                ? "Status unknown"
                : busy
                  ? "Reconnecting"
                  : pending || staff.sourceLost || file.interrupted || (publishing && !input.format)
                    ? "Audio interrupted"
                    : publishing || !v.worker
                      ? "Checking connection"
                      : "Checking source"}
            </span>
          ) : (
            <StatusBadge v={v.state === "ended" ? { ...v, state: "idle" } : v} />
          )}
          <div className="serviceName">
            <h2>{v.title}</h2>
            {(!inUse || canControl) && (
              <button
                className="icon"
                type="button"
                aria-label="Edit service title"
                onClick={() => show("title")}
              >
                <Pencil size={17} />
              </button>
            )}
          </div>
          <div className="stats">
            <Clock3 />
            {duration(staff.elapsed)} <b /> <UsersRound />
            {staff.listeners} {staff.listeners === 1 ? "listener" : "listeners"}
          </div>
          <div className="actions">
            {!running && (!inUse || canControl) && (
              <button type="button" className="mint" onClick={confirm} disabled={!canStart}>
                <Play fill="currentColor" size={17} />
                {inUse ? "Resume broadcast" : "Start broadcast"}
              </button>
            )}
            {pending && (
              <button
                type="button"
                className="mint"
                disabled={busy || checkingFile || (picking ? !isFile : !canRecover)}
                onClick={() => {
                  if (picking) document.getElementById("studioFile")?.click();
                  else void start(true);
                }}
              >
                <RefreshCw size={16} />{" "}
                {busy
                  ? "Reconnecting…"
                  : checkingFile
                    ? "Checking file…"
                    : picking
                      ? "Choose file"
                      : recording
                        ? "Resume file"
                        : "Reconnect source"}
              </button>
            )}
            {running && publishing && staff.owner && !finishing && (
              <button
                type="button"
                className="glass"
                onClick={() => {
                  if (isFile) file.play();
                  if (!file.interrupted) void session.current?.reconnect();
                }}
                disabled={busy}
              >
                <RefreshCw size={16} /> {file.interrupted ? "Resume file" : "Reconnect source"}
              </button>
            )}
            {running && canControl && !live && (
              <button type="button" className="mint" onClick={() => action("pause")}>
                <Pause fill="currentColor" />
                Pause
              </button>
            )}
            {inUse && canControl && (
              <button type="button" className="danger" onClick={() => action("stop")}>
                <Square size={15} fill="currentColor" />
                Stop broadcast
              </button>
            )}
          </div>
        </section>
        {pending && (
          <p role="status" className="notice">
            {busy
              ? "Restoring the original audio source…"
              : checkingFile
                ? "Restoring the selected recording…"
                : wrongDuration
                  ? "This recording has a different duration. Remove it and choose the original file."
                  : recording && file.selected
                    ? `Select Resume file to continue at ${file.startText}.`
                    : recording
                      ? `Select Choose file and open ${recording.name}, then select Resume file to continue at ${clock(recording.at)}.`
                      : "Reconnect the original input to continue this broadcast."}{" "}
            The broadcast ends after 15 seconds without audio.
          </p>
        )}
        {recovery.expired && isFile && !file.selected && (
          <p className="notice" role="status">
            The previous broadcast ended. Choose {recovery.expired.name} to restore the cue at{" "}
            {clock(recovery.expired.at)}, then review and start a new broadcast.
          </p>
        )}
        {running && publishing && file.interrupted && (
          <p role="alert" className="notice">
            File playback interrupted. Select Resume file. The broadcast stops after 10 seconds without
            playback.
          </p>
        )}
        {running && publishing && (link || staff.sourceLost) && (
          <p role="status" className="notice">
            {link || "Waiting for source audio. Reconnecting the source…"}
          </p>
        )}
        {!inUse && isFile && cue && file.startText === cue && file.valid && (
          <p role="status" className="notice">
            Recording cued to {cue}. Check the start time, then select Start broadcast to resume.
          </p>
        )}
        {running && live && staff.remainingMs <= 30000 && !finishing && (
          <p className="notice" role="status">
            Broadcast ends in about {Math.ceil(staff.remainingMs / 1000)} seconds. A new broadcast needs
            confirmation.
          </p>
        )}
        {finishing && (
          <p role="status" className="notice">
            Finishing the last phrases. The broadcast will stop within twenty seconds.
          </p>
        )}
        {(error ||
          input.error ||
          state.error ||
          !v.worker ||
          (!inUse && staff.reason) ||
          !selected.length ||
          (live && input.device === "test") ||
          (running && !publishing && !pending && !busy)) && (
          <p role="alert" className="warning">
            <AlertCircle />
            {error ||
              input.error ||
              state.error ||
              (!v.worker
                ? "Worker offline. Waiting for a connection…"
                : !selected.length
                  ? "Select at least one translation language."
                  : live && input.device === "test"
                    ? "Choose a local file or an authorized mixer input."
                    : staff.reason || "Audio source is controlled from another tab or disconnected.")}
          </p>
        )}
        <div className="grid2">
          <section className="panel">
            <div className="panelHead">
              <span className="tile">{isFile ? <FileAudio2 /> : <Mic />}</span>
              <h2>Audio input</h2>
            </div>
            <label className="label" htmlFor="input">
              {live ? "Source" : "Input device"}
            </label>
            <div className="picker">
              <AudioLines />
              <select
                id="input"
                disabled={inUse || busy || input.discovering}
                onChange={(e) => {
                  fail("");
                  recovery.clear();
                  handoff.forget();
                  input.select(e.target.value);
                }}
                value={input.device}
              >
                <option value="file">Audio file</option>
                {!live && <option value="test">Test signal (synthetic)</option>}
                <option value="default">Default microphone</option>
                {input.devices
                  .filter((d) => d.deviceId !== "default")
                  .map((d, i) => (
                    <option value={d.deviceId} key={d.deviceId}>
                      {d.label || `Audio input ${i + 1}`}
                    </option>
                  ))}
                {!isFile &&
                  input.device !== "test" &&
                  input.device !== "default" &&
                  !input.devices.some((d) => d.deviceId === input.device) && (
                    <option value={input.device}>Saved input · check connection</option>
                  )}
              </select>
              <ChevronDown />
            </div>
            {!inUse && (
              <div className="inputDiscovery">
                <button
                  type="button"
                  className="link"
                  disabled={busy || input.discovering}
                  onClick={() => {
                    fail("");
                    void input.discover();
                  }}
                >
                  <Mic size={16} />
                  {input.discovering ? "Waiting for permission…" : "Find microphones"}
                </button>
                <span role="status">
                  {input.hint ||
                    "Allow microphone access to list USB mixers and other inputs. Discovery briefly opens the mic locally."}
                </span>
              </div>
            )}
            {isFile && (
              <FilePanel
                source={file}
                locked={(inUse && !recording) || busy}
                playing={!!input.format}
                onChoose={chooseRecording}
              />
            )}
            <div className="between meter-label">
              <span>Input level</span>
              <strong>
                {input.format ? `${input.level <= -60 ? "< −60" : input.level} dBFS` : "— dBFS"}
              </strong>
            </div>
            <meter className="sr-only" aria-label="Peak input" value={input.level} min={-60} max={0} />
            <div className="meter" aria-hidden="true">
              {ticks.map((i) => (
                <i
                  className={
                    i < (60 + input.level) * 0.8 ? (i < 39 ? "good" : i < 46 ? "high" : "clip") : ""
                  }
                  key={i}
                />
              ))}
            </div>
            <div className="scale">
              <span>−60</span>
              <span>−48</span>
              <span>−36</span>
              <span>−24</span>
              <span>−12</span>
              <span>0</span>
            </div>
            <div className="between testRow">
              <span>
                {input.format
                  ? input.level >= -1
                    ? "Clipping · lower gain"
                    : input.level <= -55
                      ? "Silent input"
                      : input.format
                  : isFile
                    ? "Preview with headphones"
                    : "Aim for −12 to −6 dBFS"}
              </span>
              {!inUse && (
                <button
                  type="button"
                  className="link"
                  disabled={busy || input.discovering || (isFile && !file.valid)}
                  onClick={() => (input.format ? input.stop() : void input.preview())}
                >
                  {input.format ? (
                    <Square size={14} />
                  ) : isFile ? (
                    <Headphones />
                  ) : (
                    <Activity size={16} />
                  )}
                  {input.format
                    ? isFile
                      ? "Stop preview"
                      : "End test"
                    : isFile
                      ? "Preview audio"
                      : "Test input"}
                </button>
              )}
            </div>
            <div className="baseline">
              <span>Spoken language</span>
              <strong>
                <Flag code={spoken} />
                {sourceName}
              </strong>
            </div>
          </section>
          <section className="panel">
            <div className="panelHead">
              <span className="tile">
                <Languages />
              </span>
              <h2>Broadcast languages</h2>
              <span className="count">
                {onlyOriginal
                  ? `${sourceName} only`
                  : `${targets.length} of ${live ? enabled.length : limits.maxChannels} translations`}
              </span>
            </div>
            {live && !onlyOriginal && !inUse && picks.some((p) => !("basic" in p)) && prepared && (
              <div className="preparedService">
                <strong>Prepared sermon · {prepared.title}</strong>
                <span>{prepared.date} · Enhanced only. You can change notes for each language.</span>
                <button
                  type="button"
                  className="link"
                  onClick={async () => {
                    try {
                      await api("/staff/preparation/clear", {});
                      await Promise.all(Object.values(choices).map((c) => c.load()));
                    } catch (e) {
                      fail(message(e));
                    }
                  }}
                >
                  Clear prepared sermon
                </button>
              </div>
            )}
            <div className="rows">
              {options.map((c) => {
                const on = selected.includes(c);
                if (inUse && !on) return null;
                const channel = staff.channels.find((x) => x.code === c);
                const pick = picks.find((p) => p.code === c);
                const open = expanded === c;
                const name = languages[c][1];
                const id = `settings-${c}`;
                return (
                  <div className="languageGroup" key={c}>
                    <div className="langRow">
                      {pick ? (
                        <button
                          type="button"
                          className="languageToggle"
                          aria-label={`${name} settings`}
                          aria-expanded={open}
                          aria-controls={id}
                          onClick={() => expand(open ? undefined : c)}
                        >
                          <Flag code={c} />
                          <span className="languageSummary">
                            <strong>{name}</strong>
                            <small>
                              {!inUse && (pick.error || pick.missing)
                                ? "Review settings"
                                : !inUse && !pick.data
                                  ? "Loading…"
                                  : `${modeTitle(pick.selected)} · ${pick.selected === "enhanced" && pick.narrator === "marin" ? "Female" : "Male"}`}
                            </small>
                          </span>
                          <ChevronDown className="languageChevron" aria-hidden="true" />
                        </button>
                      ) : (
                        <>
                          <Flag code={c} />
                          <strong>{name}</strong>
                          {c === spoken ? (
                            <span>Original audio</span>
                          ) : (
                            on && <span lang={c}>{languages[c][0]}</span>
                          )}
                        </>
                      )}
                      {inUse ? (
                        <span className="channelState">
                          {staff.counts?.[c] ?? 0} listening ·{" "}
                          {v.state === "paused"
                            ? "Paused"
                            : channel?.state === "failed"
                              ? "Failed"
                              : !staff.counts?.[c]
                                ? "Waiting"
                                : (channel?.state ?? "Starting")}
                        </span>
                      ) : (
                        <Switch
                          label={name}
                          checked={on}
                          disabled={
                            busy ||
                            (!live && !on && c !== spoken && targets.length >= limits.maxChannels)
                          }
                          onChange={() => toggle(c)}
                        />
                      )}
                    </div>
                    {pick && (
                      <section id={id} hidden={!open} aria-label={`${name} settings`}>
                        {open &&
                          ("basic" in pick ? (
                            <div className="translationOptions">
                              {inUse ? (
                                <button
                                  type="button"
                                  className="lightButton"
                                  disabled={!canControl || busy || finishing}
                                  onClick={() => {
                                    focus(c);
                                    show("switch");
                                  }}
                                >
                                  Switch to {pick.selected === "quick" ? "Enhanced" : "Quick"}
                                </button>
                              ) : (
                                <>
                                  <ModePicker value={pick.selected} change={pick.set} />
                                  {pick.selected === "enhanced" && (
                                    <label>
                                      {name} voice
                                      <select
                                        value={pick.narrator}
                                        onChange={(e) =>
                                          pick.change(e.target.value === "marin" ? "marin" : "cedar")
                                        }
                                      >
                                        <option value="cedar">Male</option>
                                        <option value="marin">Female</option>
                                      </select>
                                    </label>
                                  )}
                                </>
                              )}
                              <p>
                                Live interpretation without prepared notes, church vocabulary or verified
                                readings for this language pair.
                              </p>
                            </div>
                          ) : (
                            <Interpretation
                              v={v}
                              choice={pick}
                              active={inUse}
                              canControl={canControl}
                              locked={busy || finishing}
                              switchTo={() => {
                                focus(pick.code);
                                show("switch");
                              }}
                              correct={() => void switchMode(true, pick.code)}
                            />
                          ))}
                      </section>
                    )}
                  </div>
                );
              })}
            </div>
            {original && (
              <p className="englishAccess" role="status">
                {access} {onlyOriginal ? "No API key or AI charges." : "Original audio uses no AI."}
              </p>
            )}
            {live && !onlyOriginal && (
              <div className="trialBox" role="status">
                <div>
                  {inUse || staff.trialReady ? <CheckCircle2 /> : <KeyRound />}
                  {inUse
                    ? "Broadcast in progress"
                    : staff.keyState === "saved"
                      ? "API key saved"
                      : staff.trialReady
                        ? "Key loaded for one broadcast"
                        : "API key required"}
                </div>
                <p>
                  {inUse
                    ? staff.keyState === "saved"
                      ? "AI runs only for translated channels with listeners."
                      : "Stopping clears the one-time key."
                    : staff.keyState === "saved"
                      ? "Translation starts when someone joins a translated channel."
                      : staff.trialReady
                        ? "Start within 15 minutes of loading the one-time key."
                        : staff.admin
                          ? `Add an OpenAI key for translation, or select only ${sourceName} for original audio.`
                          : "Ask an administrator to save an OpenAI API key in Admin."}
                  {!inUse && staff.admin && (
                    <>
                      {" "}
                      <a className="link" href="/admin/#api-key" target="_blank" rel="noreferrer">
                        {staff.keyState === "empty" ? "Add API key in Admin" : "Manage in Admin"}{" "}
                        <ExternalLink size={14} />
                      </a>
                    </>
                  )}
                </p>
              </div>
            )}
          </section>
        </div>
        {inUse && (
          <section className="panel diagnostics">
            <h2>
              <Radio /> Channel health
            </h2>
            <p>
              Rolling 60 seconds · Delay measures time from the first transcript fragment to server
              playback.
              {staff.healthLimits && (
                <>
                  {" "}
                  Warning at {staff.healthLimits.elevatedMs / 1000} s · Degraded above{" "}
                  {staff.healthLimits.degradedMs / 1000} s or at {staff.healthLimits.gapCount}{" "}
                  {staff.healthLimits.gapCount === 1 ? "gap" : "gaps"}.
                </>
              )}
            </p>
            {staff.channels.map((c) => {
              const a = c.assessment;
              return (
                <div key={c.code} className="healthLine">
                  <div>
                    <strong>{languages[c.code][1]}</strong>
                    <span className="healthLabel" data-health={a?.status}>
                      {a?.status ?? c.state}
                    </span>
                  </div>
                  <p>
                    {c.code === spoken
                      ? "Original audio"
                      : a?.average === undefined
                        ? "No recent phrase timing"
                        : `Avg. delay ${(a.average / 1000).toFixed(1)} s · ${a.played} phrases`}{" "}
                    · {a?.gaps ?? 0} gaps in 60 s
                  </p>
                  {c.reconnecting ? (
                    <p>Reconnecting to OpenAI…</p>
                  ) : c.failure ? (
                    <p>Channel failure · {c.failure}</p>
                  ) : a?.status === "Degraded" && a.gaps >= (staff.healthLimits?.gapCount ?? 1) ? (
                    <p>Audio gaps reached the configured limit for this minute.</p>
                  ) : a?.status === "Degraded" || a?.status === "Elevated delay" ? (
                    <p>
                      Average delay{" "}
                      {a.status === "Degraded"
                        ? "exceeds the degradation threshold."
                        : "reached the warning threshold."}
                    </p>
                  ) : null}
                  {c.code !== spoken && (
                    <p>
                      First output {c.firstAudioMs === undefined ? "pending" : `${c.firstAudioMs} ms`} ·
                      Queue {c.queueMs} ms
                      {c.speechMs !== undefined && (
                        <>
                          {" "}
                          · Buffered {(c.speechMs / 1000).toFixed(1)} s · Pending {c.pendingPhrases} ·
                          Playback {((c.pace ?? 100) / 100).toFixed(2)}×
                        </>
                      )}
                    </p>
                  )}
                </div>
              );
            })}
            <p>End-to-end audio delay is unmeasured. The listener count is an estimate.</p>
          </section>
        )}
        <div className="between foot">
          {!onlyOriginal && <Info v={v} />}
          <a className="link" target="_blank" rel="noreferrer" href="/listen/">
            <Headphones />
            Open listener <ExternalLink size={14} />
          </a>
        </div>
      </main>
      {modal === "title" && (
        <Modal title="Service title" close={() => show("")}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const val = String(new FormData(e.currentTarget).get("title")).trim();
              if (val) {
                try {
                  await api("/staff/broadcasts/title", { id: staff.id, title: val });
                  await refresh();
                  show("");
                } catch (e) {
                  fail(message(e));
                  show("");
                }
              }
            }}
          >
            <input
              aria-label="Service title"
              name="title"
              required
              maxLength={70}
              defaultValue={v.title}
            />
            <button className="primary mt-4" type="submit">
              Save title
            </button>
          </form>
        </Modal>
      )}
      {modal === "switch" && inUse && (
        <Modal
          title={`Switch ${languages[focused][1]} to ${modeTitle(nextMode)}?`}
          close={() => show("")}
        >
          <p>
            {nextMode === "quick"
              ? "Quick uses a male voice without sermon notes or verified readings."
              : "basic" in choice
                ? "Enhanced translates text before narration without prepared materials for this pair."
                : `${languages[focused][1]} will use a ${choice.narrator === "marin" ? "female" : "male"} voice and ${editions[target.parse(focused)]}. Relevant sermon context is shared with OpenAI.`}
          </p>
          <p className="confirmFile">
            The service timer and other languages continue. Speech in this language during the switch may
            be missed.
          </p>
          <button className="primary full" type="button" onClick={() => void switchMode()}>
            Confirm switch
          </button>
          <button className="lightButton full mt-3" type="button" onClick={() => show("")}>
            Cancel
          </button>
        </Modal>
      )}
      {modal === "confirm" && (
        <Modal
          title={inUse ? "Resume broadcast" : "Start broadcast"}
          close={() => {
            if (!busy) show("");
          }}
        >
          <div className="summary">
            <strong>
              {onlyOriginal ? (
                `${sourceName} · Original audio`
              ) : (
                <>
                  {sourceName} <ArrowRight /> {langs}
                </>
              )}
            </strong>
            <p>
              {isFile
                ? `File from ${clock(offset)}`
                : input.device === "test"
                  ? "Synthetic test signal"
                  : "Selected mixer or microphone"}{" "}
              · {limits.minutes} min maximum
            </p>
            {picks.map((p) => (
              <p key={p.code}>
                {languages[p.code][1]} · {modeTitle(p.selected)} ·{" "}
                {p.selected === "enhanced" && p.narrator === "marin" ? "Female" : "Male"}
                {p.selected === "enhanced" && p.sermon ? ` · ${p.sermon.title}` : ""}
              </p>
            ))}
            {original && (
              <p>
                {access} {onlyOriginal && "No AI translation or OpenAI charges."}
              </p>
            )}
            {live && !onlyOriginal && (
              <p>OpenAI charges apply to active translations. This service has a time limit only.</p>
            )}
          </div>
          {isFile && (
            <p className="confirmFile">
              {file.selected?.file.name} · Studio playback is muted during broadcast. Use the listener
              tab to monitor audio.
            </p>
          )}
          {picks.some((p) => p.selected === "enhanced") && (
            <p className="confirmFile">
              Enhanced sends {sourceName} audio and any applicable sermon context to OpenAI. Longer
              sentences can take more than five seconds.
            </p>
          )}
          {!onlyOriginal && <Info v={v} />}
          <label className="check">
            <input type="checkbox" checked={checked} onChange={(e) => mark(e.target.checked)} />
            {onlyOriginal
              ? `I have permission to share the original ${sourceName} audio with these listeners.`
              : original && live
                ? "I have permission to share the original audio and send it to OpenAI for translation."
                : live
                  ? `I have permission to send this ${sourceName} audio to OpenAI under the configured service limits.`
                  : "I’ve checked the audio routing, languages and spending limit."}
          </label>
          <button
            type="button"
            className="primary full"
            disabled={!checked || !canStart}
            onClick={() => void start()}
          >
            <Play fill="currentColor" />
            {busy
              ? "Connecting…"
              : live
                ? "Go live"
                : inUse
                  ? "Resume mock broadcast"
                  : "Start mock broadcast"}
          </button>
        </Modal>
      )}
    </>
  );
}
