"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Room, RoomEvent, type RemoteParticipant, type RemoteTrackPublication } from "livekit-client";
import {
  BookOpen,
  VolumeX,
  Volume2,
  Pause,
  Play,
  ChevronDown,
  ArrowDown,
  Minus,
  Plus,
  Captions,
  RefreshCw,
  AudioLines,
} from "lucide-react";
import { z } from "zod";
import {
  type Caption,
  type Lang,
  caption,
  grant,
  language,
  languages,
  reduceCaption,
} from "../../../packages/contracts/index";
import { api, apiRoot, useStatus, Flag, Brand, Loading, StatusBadge, Info, Mode } from "./shared";
import { editions, target } from "../../../packages/contracts/worship";
import { LanPlayer } from "./lan-player";
const modes = ["Audio + text", "Audio only", "Text only"];
export default function Listener({ display = false }: { display?: boolean }) {
  const state = useStatus(),
    v = state.data;
  const [code, setCode] = useState<Lang>("ru"),
    [translationMode, changeMode] = useState(display ? 2 : 0),
    [joined, join] = useState(display);
  const spoken = v?.spoken ?? "en";
  const original = code === spoken;
  const mode = original ? 1 : translationMode;
  const options = (v?.languages ?? []).filter((c) => !display || c !== spoken);
  const [rows, show] = useState<Caption[]>([]),
    [customFont, size] = useState<number>(),
    [auto, follow] = useState(true);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    if (display) return;
    const screen = matchMedia("(max-width: 540px)");
    const update = () => setCompact(screen.matches);
    update();
    screen.addEventListener("change", update);
    return () => screen.removeEventListener("change", update);
  }, [display]);
  const font = customFont ?? (display ? 50 : compact ? 18 : 22);
  const [volume, setVolume] = useState(0.85),
    [muted, mute] = useState(false),
    [blocked, block] = useState(false);
  const [lan] = useState(() => new LanPlayer(block));
  const phone = v?.lanAudio === true;
  const enablePhone = () => lan.enable(muted ? 0 : volume);
  useEffect(() => () => lan.close(), [lan]);
  useEffect(() => {
    if (!joined || mode === 2) lan.close();
  }, [joined, mode, lan]);
  const [captionLoss, captionRetry] = useState(false);
  const [connection, status] = useState(""),
    [retry, reconnect] = useState(0);
  const player = useRef<HTMLAudioElement>(null),
    box = useRef<HTMLDivElement>(null);
  const available = options.includes(code) && !!v?.ready.includes(code);
  const epoch = v?.epoch,
    active = joined && v?.state === "live" && available && !state.error?.startsWith("Listener access");
  const generation = v?.versions?.[code] ?? v?.generation;
  useEffect(() => {
    const saved = language.safeParse(localStorage.getItem("lang"));
    if (!v) return;
    const preferred = saved.success ? saved.data : (v.languages.find((c) => c !== spoken) ?? spoken);
    const allowed = v.languages.filter((c) => !display || c !== spoken);
    const next = allowed.includes(preferred)
      ? preferred
      : (allowed.find((c) => c !== spoken) ?? allowed[0] ?? spoken);
    // Waiting for original audio must never start a paid translation by fallback.
    if (!display && preferred === spoken && !allowed.includes(spoken)) join(false);
    setCode(next);
  }, [v?.provider, v?.epoch, display, spoken, v?.languages.join(",")]);
  useEffect(() => {
    if (v?.state === "ended" && !display) join(false);
  }, [v?.state, display]);
  useEffect(() => {
    const audio = player.current;
    if (!active || !audio) return;
    let dead = false,
      room: Room | undefined,
      source: EventSource | undefined,
      timer: ReturnType<typeof setTimeout>,
      captionTimer: ReturnType<typeof setTimeout>,
      captionMisses = 0,
      attempt = 0,
      cycle = 0;
    function reset() {
      cycle++;
      clearTimeout(timer);
      clearTimeout(captionTimer);
      captionRetry(false);
      source?.close();
      lan.stop();
      source = undefined;
      if (room) void room.disconnect();
      room = undefined;
      if (audio) {
        audio.pause();
        audio.srcObject = null;
      }
      block(false);
      show([]);
    }
    async function connect() {
      if (dead || !audio) return;
      reset();
      const id = cycle;
      const valid = () => !dead && id === cycle;
      status(attempt ? "Reconnecting…" : "Connecting…");
      function lost() {
        if (!valid()) return;
        reset();
        status("Reconnecting…");
        timer = setTimeout(
          connect,
          Math.min(5000, 450 * 2 ** Math.min(4, attempt++)) + Math.random() * 450,
        );
      }
      try {
        const ticket = grant.parse(await api("/listener/session", { code, audio: mode !== 2 }));
        if (!valid()) return;
        if (ticket.epoch !== epoch) {
          lost();
          return;
        }
        function openCaptions() {
          if (!valid()) return;
          const retryCaptions = () => {
            if (!valid()) return;
            source?.close();
            captionRetry(true);
            clearTimeout(captionTimer);
            captionTimer = setTimeout(
              async () => {
                if (!valid()) return;
                try {
                  const fresh = grant.parse(await api("/listener/session", { code, audio: false }));
                  if (!valid()) return;
                  if (fresh.epoch !== epoch) return lost();
                  openCaptions();
                } catch {
                  retryCaptions();
                }
              },
              Math.min(5000, 500 * 2 ** Math.min(4, captionMisses++)) + Math.random() * 350,
            );
          };
          const stream = new EventSource(`${apiRoot}/listener/captions/${code}`);
          source = stream;
          stream.addEventListener("snapshot", (e) => {
            if (!valid()) return;
            const snap = z
              .object({ generation: z.number(), rows: z.array(caption) })
              .parse(JSON.parse(e.data));
            if (snap.generation !== generation) return;
            captionMisses = 0;
            captionRetry(false);
            show(snap.rows.filter((x) => x.language === code));
            if (mode === 2) {
              attempt = 0;
              status("Following live captions");
            }
          });
          stream.addEventListener("caption", (e) => {
            if (!valid()) return;
            const next = caption.parse(JSON.parse(e.data));
            if (next.generation === generation && next.language === code)
              show((old) => reduceCaption(old, next));
          });
          stream.addEventListener("broadcast-status", lost);
          stream.onerror = retryCaptions;
        }
        // One scoped SSE connection represents one joined listener, including audio-only.
        openCaptions();
        if (mode === 2) return;
        if (ticket.lanAudio) {
          await lan.stream(
            `${apiRoot}/listener/audio/${code}`,
            () => {
              if (valid()) {
                attempt = 0;
                status("Listening live");
              }
            },
            original,
          );
          lost();
          return;
        }
        const r = new Room();
        room = r;
        const matches = (pub: RemoteTrackPublication, p: RemoteParticipant) =>
          pub.trackSid === ticket.sid &&
          p.identity === "interpreter" &&
          pub.trackName === (original ? `original.${code}` : `translation.${code}`);
        function subscribe(pub: RemoteTrackPublication, p: RemoteParticipant) {
          if (valid() && matches(pub, p)) pub.setSubscribed(true);
        }
        r.on(RoomEvent.TrackPublished, subscribe);
        r.on(RoomEvent.TrackSubscribed, (t, pub, p) => {
          if (!valid() || !matches(pub, p)) return;
          clearTimeout(timer);
          attempt = 0;
          t.attach(audio);
          status("Listening live");
          void audio.play().catch(() => {
            if (valid()) block(true);
          });
        });
        r.on(RoomEvent.Reconnecting, () => {
          if (!valid()) return;
          status("Reconnecting…");
          clearTimeout(timer);
          timer = setTimeout(lost, 7000);
        });
        r.on(RoomEvent.Reconnected, () => {
          if (!valid() || !audio.srcObject) return;
          clearTimeout(timer);
          status("Listening live");
        });
        r.on(RoomEvent.Disconnected, lost);
        r.on(RoomEvent.TrackUnsubscribed, lost);
        timer = setTimeout(lost, 11000);
        await r.connect(ticket.url, ticket.token, { autoSubscribe: false });
        if (!valid()) {
          void r.disconnect();
          return;
        }
        for (const p of r.remoteParticipants.values())
          for (const pub of p.audioTrackPublications.values()) subscribe(pub, p);
      } catch {
        lost();
      }
    }
    const online = () => void connect();
    window.addEventListener("online", online);
    void connect();
    return () => {
      window.removeEventListener("online", online);
      dead = true;
      reset();
      status("");
    };
  }, [active, epoch, generation, code, mode, retry, lan, original]);
  useEffect(() => {
    lan.volume(muted ? 0 : volume);
    if (player.current) {
      player.current.muted = muted;
      player.current.volume = volume;
    }
  }, [volume, muted, lan]);
  const pinnedTop = useRef(0);
  const content = useRef<HTMLDivElement>(null);
  const visible = !!v && (display || (active && mode !== 1));
  const pin = () => {
    const el = box.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    pinnedTop.current = el.scrollTop;
  };
  // Follow the previous sentence on screen even when the oldest row expires.
  // Pin the real scrollbar immediately so resize notifications cannot interrupt the glide.
  const anchor = useRef<{ row: HTMLElement; top: number; font: number } | null>(null);
  const glide = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    const list = content.current;
    const last = list?.lastElementChild;
    const previous = anchor.current;
    if (visible && auto) pin();
    if (!visible || !auto || display || !el || !list || !rows.length || !(last instanceof HTMLElement)) {
      anchor.current = null;
      glide.current?.cancel();
      return;
    }
    const top = last.offsetTop - el.scrollTop;
    anchor.current = { row: last, top, font };
    if (
      !previous ||
      previous.font !== font ||
      !list.contains(previous.row) ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const shift = previous.top - (previous.row.offsetTop - el.scrollTop);
    if (shift <= 0) {
      if (last !== previous.row && el.scrollTop === 0)
        last.animate([{ transform: "translateY(12px)" }, { transform: "translateY(0)" }], {
          duration: 320,
          easing: "ease-out",
        });
      return;
    }
    // Carry any unfinished motion forward when several captions arrive together.
    const remaining = list.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    glide.current?.cancel();
    const distance = Math.min(shift + remaining, el.clientHeight);
    glide.current = list.animate(
      [{ transform: `translateY(${distance}px)` }, { transform: "translateY(0)" }],
      { duration: 420, easing: "cubic-bezier(.22,.61,.36,1)" },
    );
  }, [visible, auto, display, rows, font]);
  useLayoutEffect(() => {
    const el = box.current;
    if (!visible || !auto || !el || !content.current) return;
    const observer = new ResizeObserver(() => {
      pin();
      const current = anchor.current;
      if (current) current.top = current.row.offsetTop - el.scrollTop;
    });
    observer.observe(el);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, [visible, auto]);
  useEffect(() => {
    const cleanup = setInterval(
      () => show((old) => old.filter((x) => Date.now() - x.serverTimeMs < 120000)),
      5000,
    );
    return () => clearInterval(cleanup);
  }, []);
  if (!v) return <Loading state={state} />;
  const waiting = v.state !== "live" || !available;
  const early = v.provider === "openai" && waiting && v.state !== "live";
  const label =
    (state.error?.startsWith("Listener access")
      ? state.error
      : state.error
        ? "Checking service connection…"
        : "") ||
    (captionLoss ? (original ? "Checking connection…" : "Reconnecting captions…") : "") ||
    (waiting
      ? early && joined
        ? original
          ? "Ready. Waiting for original audio."
          : "Ready. Waiting for live translation."
        : v.state === "ended"
          ? "This service has ended."
          : v.state === "paused"
            ? "The broadcast is paused."
            : v.state === "starting"
              ? "Connecting to the service…"
              : v.state === "live"
                ? "This language is unavailable."
                : "Waiting for the service to start."
      : blocked
        ? "Tap to enable sound."
        : connection || "Ready to join");
  const picker = (
    <div className="picker">
      <Flag code={code} />
      <select
        aria-label="Listening language"
        value={code}
        onChange={(e) => {
          const c = language.parse(e.target.value);
          if (phone && joined && c === spoken) enablePhone();
          setCode(c);
          localStorage.setItem("lang", c);
        }}
      >
        {[...new Set([...options.filter((c) => c === spoken), ...options, code])].map((c) => (
          <option key={c} value={c}>
            {c === spoken
              ? `${languages[c][1]} · Original audio`
              : c === "en"
                ? "English · Translation"
                : `${languages[c][0]} · ${languages[c][1]}`}
            {!v.languages.includes(c) ? " (unavailable)" : ""}
          </option>
        ))}
      </select>
      <ChevronDown />
    </div>
  );
  const captions = (
    <section className="transcript">
      <div className="between">
        <strong>
          <Captions />
          Live captions
        </strong>
        <div className="actions">
          <button
            type="button"
            aria-label="Decrease text size"
            className="icon"
            disabled={font <= 16}
            onClick={() => size(font - 2)}
          >
            <Minus />
          </button>
          <span>Aa</span>
          <button
            type="button"
            aria-label="Increase text size"
            className="icon"
            disabled={font >= 80}
            onClick={() => size(font + 2)}
          >
            <Plus />
          </button>
        </div>
      </div>
      <div
        ref={box}
        className="textBox"
        lang={code}
        style={{ fontSize: font, overflowAnchor: auto ? "none" : "auto" }}
        onScroll={(e) => {
          const el = e.currentTarget;
          // A growing caption can increase the gap without the reader moving up.
          if (
            el.scrollTop < pinnedTop.current - 30 &&
            el.scrollHeight - el.scrollTop - el.clientHeight > 30
          )
            follow(false);
        }}
      >
        <div style={{ overflow: "clip" }}>
          <div ref={content} style={{ display: "flow-root" }}>
            {!rows.length && <p className="empty">{display ? label : "Waiting for captions…"}</p>}
            {rows.map((r) => (
              <p key={r.segmentId} className={r.status} dir="auto">
                {r.reference && !original && target.safeParse(code).success && (
                  <>
                    <span className="verseTag">
                      <BookOpen />
                      {r.reference} · {editions[target.parse(code)]}
                    </span>
                    <br />
                  </>
                )}
                {r.text}
              </p>
            ))}
          </div>
        </div>
      </div>
      <div aria-live="polite" className="sr-only">
        {rows.findLast((r) => r.status === "final")?.text}
      </div>
      {code === "es" && rows.some((r) => r.reference) && (
        <small lang="es">
          Reina-Valera 1960® © 1960 Sociedades Bíblicas en América Latina. © renovado 1988 Sociedades
          Bíblicas Unidas. Utilizado con permiso.
        </small>
      )}
      {!auto && (
        <button type="button" onClick={() => follow(true)} className="link">
          <ArrowDown />
          Jump to live
        </button>
      )}
    </section>
  );
  return (
    <main className={display ? "display" : "listener"}>
      <audio
        ref={player}
        muted={muted}
        aria-label={original ? `Original ${languages[spoken][1]} audio` : "Translated audio"}
      >
        <track kind="captions" />
      </audio>
      <div className={visible && !display ? "liveFrame" : "contents"}>
        <div className="between">
          <Brand name={v.name} />
          {options.length > 0 && <Mode v={v} original={original} />}
        </div>
        {display ? (
          <>
            <div className="between displayControls">
              <StatusBadge v={v} />
              {options.length > 0 && picker}
            </div>
            {options.length ? captions : <p>No caption channels are available for this broadcast.</p>}
          </>
        ) : (
          <section className="panel player">
            <div className="scene">
              <StatusBadge v={v} />
              <h1>{v.title}</h1>
            </div>
            <div className="playerBody">
              <div className="between">
                <span className="label">Listening language</span>
                <span className="linkState" role="status">
                  {label}
                </span>
              </div>
              {!options.length ? (
                <p role="status">No audio channels are available on this link.</p>
              ) : (
                picker
              )}
              {!original && options.length > 0 && (
                <div className="modes">
                  {modes.map((m, i) => (
                    <button
                      type="button"
                      key={m}
                      aria-pressed={mode === i}
                      onClick={() => {
                        if (phone && joined && i !== 2) enablePhone();
                        changeMode(i);
                      }}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              )}
              {active && mode !== 2 && (
                <div className="volume">
                  <button
                    className="icon"
                    type="button"
                    aria-label={muted ? "Unmute" : "Mute"}
                    onClick={() => mute(!muted)}
                  >
                    {muted ? <VolumeX /> : <Volume2 />}
                  </button>
                  <input
                    aria-label="Volume"
                    type="range"
                    min="0"
                    step=".01"
                    max="1"
                    value={muted ? 0 : volume}
                    onChange={(e) => {
                      mute(false);
                      setVolume(Number(e.target.value));
                    }}
                  />
                  <AudioLines />
                </div>
              )}
              {options.length === 0 ? null : blocked ? (
                <button
                  className="primary full"
                  type="button"
                  onClick={() =>
                    phone
                      ? enablePhone()
                      : player.current
                          ?.play()
                          .then(() => block(false))
                          .catch(() => block(true))
                  }
                >
                  <Volume2 />
                  Enable sound
                </button>
              ) : waiting && !joined && !early ? (
                <button
                  className="lightButton full"
                  type="button"
                  onClick={() => {
                    void state.refresh();
                    reconnect((x) => x + 1);
                  }}
                >
                  <RefreshCw />
                  Check again
                </button>
              ) : (
                <button
                  className="primary full"
                  type="button"
                  onClick={() => {
                    if (!joined && phone && mode !== 2) enablePhone();
                    join(!joined);
                    follow(true);
                  }}
                >
                  {joined ? (
                    <>
                      <Pause />
                      {early ? "Cancel waiting" : mode === 2 ? "Pause captions" : "Pause listening"}
                    </>
                  ) : (
                    <>
                      <Play fill="currentColor" />
                      {early
                        ? mode === 2
                          ? "Show captions when live"
                          : "Listen when live"
                        : mode === 2
                          ? "Start captions"
                          : "Start listening"}
                    </>
                  )}
                </button>
              )}
              {joined && (active || state.error) && (
                <button
                  type="button"
                  className="link mt-3"
                  onClick={() => {
                    if (phone && mode !== 2) {
                      lan.close();
                      enablePhone();
                    }
                    void state.refresh();
                    reconnect((x) => x + 1);
                  }}
                >
                  <RefreshCw size={14} /> Reconnect now
                </button>
              )}
              {active && mode !== 1 && captions}
            </div>
          </section>
        )}
      </div>
      {!display && !original && options.length > 0 && <Info v={v} />}
    </main>
  );
}
