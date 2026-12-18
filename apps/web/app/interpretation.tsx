"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AudioLines,
  BookOpen,
  ChevronDown,
  Headphones,
  ArrowUpRight,
  Zap,
  Square,
  Volume2,
} from "lucide-react";
import {
  mode,
  editions,
  targetNames,
  type Target,
  voice,
  voices,
  prep,
  type Prep,
  type Voice,
  type Mode,
  type Selection,
} from "../../../packages/contracts/worship";
import type { View } from "../../../packages/contracts/index";
import { api, apiRoot, message } from "./shared";

export const base = "/staff/preparation";
export const title = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);
export function usePreparation(on: boolean, reloadOnFocus = false, code: Target = "ru") {
  const [data, set] = useState<Prep>(),
    [error, fail] = useState("");
  const load = useCallback(async () => {
    if (!on) return;
    try {
      set(prep.parse(await api(`${base}?target=${code}`)));
      fail("");
    } catch (e) {
      fail(message(e));
    }
  }, [on, code]);
  useEffect(() => {
    void load();
    if (reloadOnFocus) window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load, reloadOnFocus]);
  return { data, error, load, set };
}
export function ModePicker({ value, change }: { value: Mode; change: (m: Mode) => void }) {
  return (
    <fieldset className="modePicker" aria-label="Interpretation mode">
      {mode.options.map((id) => (
        <button type="button" key={id} aria-pressed={value === id} onClick={() => change(id)}>
          {id === "quick" ? <Zap /> : <AudioLines />}
          {title(id)}
        </button>
      ))}
    </fieldset>
  );
}
export function VoicePicker({
  code = "ru",
  value,
  change,
  ready,
}: {
  code?: Target;
  value: Voice;
  change: (v: Voice) => void;
  ready: boolean;
}) {
  const [busy, lock] = useState(false),
    [error, fail] = useState(""),
    [playing, play] = useState(false);
  const player = useRef<HTMLAudioElement | null>(null);
  const stop = useCallback(() => {
    const el = player.current;
    if (el) {
      el.pause();
      URL.revokeObjectURL(el.src);
      player.current = null;
    }
    play(false);
  }, []);
  const pending = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      pending.current?.abort();
      stop();
    },
    [stop],
  );
  async function sample() {
    if (playing) {
      stop();
      return;
    }
    if (!ready || busy) return;
    lock(true);
    fail("");
    const controller = new AbortController();
    pending.current = controller;
    try {
      const r = await fetch(`${apiRoot + base}/preview`, {
        method: "POST",
        headers: { "X-Crosslink": "1", "Content-Type": "application/json" },
        body: JSON.stringify({ target: code, voice: value, confirmed: true }),
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(21000)]),
      });
      if (!r.ok) throw Error((await r.json()).message || "Voice unavailable");
      const blob = await r.blob();
      if (controller.signal.aborted) return;
      const el = new Audio(URL.createObjectURL(blob));
      player.current = el;
      el.onended = stop;
      el.onerror = () => {
        stop();
        fail("The sample could not be played. Check your audio output.");
      };
      await el.play();
      play(true);
    } catch (e) {
      stop();
      if (!controller.signal.aborted) fail(message(e));
    } finally {
      lock(false);
      pending.current = null;
    }
  }
  return (
    <div className="voiceChoice">
      <label className="label" htmlFor={`voicePick-${code}`}>
        {targetNames[code]} voice
      </label>
      <div className="voiceRow">
        <div className="picker">
          <Volume2 />
          <select
            id={`voicePick-${code}`}
            value={value === "echo" ? "cedar" : value}
            disabled={busy}
            onChange={(e) => {
              stop();
              change(voice.parse(e.target.value));
            }}
          >
            {voices
              .filter((v) => v !== "echo")
              .map((v) => (
                <option value={v} key={v}>
                  {v === "marin" ? "Female" : "Male"}
                </option>
              ))}
          </select>
          <ChevronDown />
        </div>
        <button type="button" className="lightButton" disabled={!ready || busy} onClick={sample}>
          {playing ? <Square /> : <Headphones />}
          {busy ? "Preparing…" : playing ? "Stop sample" : "Preview voice"}
        </button>
      </div>
      {!ready && <small>Preview requires a saved project key and an idle studio.</small>}
      {error && (
        <p className="keyError" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
export function useInterpretation(
  live: boolean,
  active: boolean,
  current?: Selection,
  code: Target = "ru",
) {
  const { data, error, load } = usePreparation(live && !active, true, code);
  const [chosen, set] = useState<Mode>(),
    [speaker, change] = useState<Voice>(),
    [override, select] = useState<string>();
  const id = override ?? data?.preparedId ?? "";
  const sermon = data?.sermons.find((s) => s.id === id);
  const selected = active && current ? current.mode : (chosen ?? data?.defaultMode ?? "quick");
  const narrator: Voice =
    (active && current ? current.voice : (speaker ?? data?.defaultVoice)) === "marin"
      ? "marin"
      : "cedar";
  const selection: Selection = {
    mode: selected,
    voice: narrator,
    revision: data?.profile.revision ?? 0,
    sermonId: sermon?.id,
    sermonRevision: sermon?.revision,
  };
  return {
    code,
    selection,

    data,
    error,
    load,
    selected,
    narrator,
    sermon,
    set,
    change,
    select,
    missing: !!id && !sermon,
  };
}
export function Interpretation({
  choice,
  v,
  active,
  canControl,
  switchTo,
  correct,
  locked,
}: {
  choice: ReturnType<typeof useInterpretation>;
  v: View;
  active: boolean;
  canControl: boolean;
  switchTo: () => void;
  correct: () => void;
  locked: boolean;
}) {
  const staff = v.staff;
  const { code, selected, narrator, data, sermon } = choice;
  const enhanced = selected === "enhanced";
  if (!staff) return null;
  if (active)
    return (
      <div className="playMode">
        {canControl && staff.selection && (
          <button
            type="button"
            disabled={locked || v.state !== "live"}
            className="link"
            onClick={switchTo}
          >
            Switch to {enhanced ? "Quick" : "Enhanced"}
          </button>
        )}
        {enhanced && (
          <p>
            {staff.reading && staff.readingCode === code ? (
              <span className="verseTag">
                <BookOpen />
                {staff.reading} · {editions[code]}
              </span>
            ) : staff.uncertain && staff.readingCode === code ? (
              "Uncertain reading · Using ordinary translation"
            ) : (
              "Listening for Scripture"
            )}
          </p>
        )}
        {enhanced && canControl && (
          <button
            className="link"
            type="button"
            disabled={locked || v.state !== "live"}
            title="Clear queued audio and suspend Scripture matching for 15 seconds"
            onClick={correct}
          >
            Return to sermon
          </button>
        )}
      </div>
    );
  if (!data)
    return (
      <p className="py-4">
        {choice.error || "Loading translation settings…"}{" "}
        {choice.error && (
          <button type="button" className="link" onClick={choice.load}>
            Retry
          </button>
        )}
      </p>
    );
  return (
    <div className="translationOptions">
      <ModePicker value={selected} change={choice.set} />
      <p className="modeHelp">
        {enhanced
          ? `${editions[code]} · Uses notes and vocabulary. Waits for sentence endings.`
          : "Male voice · Direct interpretation without sermon notes or verified readings."}
      </p>
      {enhanced && (
        <VoicePicker
          code={code}
          value={narrator}
          change={choice.change}
          ready={v.worker && staff.keyState === "saved"}
        />
      )}
      <div className="between">
        <label className="label" htmlFor={`planPick-${code}`}>
          Sermon
        </label>
        <a className="link" target="_blank" rel="noreferrer" href={`/prepare/?target=${code}`}>
          Prepare sermon <ArrowUpRight />
        </a>
      </div>
      <div className="picker">
        <BookOpen />
        <select
          id={`planPick-${code}`}
          value={sermon?.id ?? ""}
          onChange={(e) => choice.select(e.target.value)}
        >
          <option value="">No sermon notes</option>
          {data.sermons.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title} · {s.date}
            </option>
          ))}
        </select>
        <ChevronDown />
      </div>
      {choice.missing && (
        <p role="alert">
          Selected sermon unavailable.{" "}
          <button type="button" className="link" onClick={() => choice.select("")}>
            Clear selection
          </button>
        </p>
      )}
      {sermon && (
        <p className="modeHelp">
          {sermon.edition} · {sermon.passages.length} passages ·{" "}
          {enhanced ? editions[code] : "Notes apply in Enhanced"}
        </p>
      )}
      <small>AI-generated voice</small>
    </div>
  );
}
