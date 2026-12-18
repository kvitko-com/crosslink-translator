"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { FileAudio2, FolderOpen, Timer, X } from "lucide-react";
import { clock, parseStart } from "./file-time";

type Selected = { file: File; url: string; duration: number };
type Playback = { el: HTMLAudioElement; play: () => void; close: () => void };
const invalid = "No playable audio found. Try an MP3, WAV or AAC audio track in an M4A or MP4 file.";

export function useFileSource() {
  const metadata = useRef<HTMLAudioElement | null>(null);
  const active = useRef<Playback | null>(null);
  const url = useRef("");
  const [selected, setSelected] = useState<Selected>(),
    [error, fail] = useState(""),
    [loading, setLoading] = useState(false);
  const [interrupted, setInterrupted] = useState(false);
  const [startText, setStart] = useState("00:00"),
    [position, setPosition] = useState(0);
  const start = parseStart(startText);
  const valid = !!selected && start !== null && start < selected.duration;
  const dispose = useCallback(() => {
    active.current?.close();
    const audio = metadata.current;
    metadata.current = null;
    if (audio) {
      audio.removeAttribute("src");
      audio.load();
    }
    if (url.current) URL.revokeObjectURL(url.current);
    url.current = "";
  }, []);
  useEffect(() => dispose, [dispose]);
  function select(file?: File) {
    dispose();
    setStart("00:00");
    setPosition(0);
    setSelected(undefined);
    fail("");
    setLoading(false);
    if (!file) return;
    if (!/\.(mp3|m4a|mp4|wav)$/i.test(file.name) || !file.size) {
      fail(invalid);
      return;
    }
    const audio = new Audio();
    metadata.current = audio;
    setLoading(true);
    const reject = () => {
      if (metadata.current !== audio) return;
      dispose();
      setLoading(false);
      setSelected(undefined);
      fail(invalid);
    };
    audio.preload = "auto";
    audio.onerror = reject;
    // WebKit can report zero audio tracks until the first frame is decoded.
    audio.onloadeddata = () => {
      if (metadata.current !== audio) return;
      // Chromium and WebKit report missing audio via different optional media properties.
      let audioCount =
        "audioTracks" in audio && audio.audioTracks instanceof Object && "length" in audio.audioTracks
          ? audio.audioTracks.length
          : undefined;
      if (
        audioCount === undefined &&
        "captureStream" in audio &&
        typeof audio.captureStream === "function"
      ) {
        try {
          const stream: unknown = audio.captureStream();
          if (stream instanceof MediaStream) {
            audioCount = stream.getAudioTracks().length;
            for (const track of stream.getTracks()) track.stop();
          }
        } catch {
          reject();
          return;
        }
      }
      if (
        !Number.isFinite(audio.duration) ||
        audio.duration <= 0 ||
        audioCount === 0 ||
        ("mozHasAudio" in audio && !audio.mozHasAudio)
      ) {
        reject();
        return;
      }
      setSelected({ file, url: url.current, duration: audio.duration });
      setLoading(false);
    };
    url.current = URL.createObjectURL(file);
    audio.src = url.current;
  }
  // A new media element for each AudioContext avoids reusing a MediaElementSource node.
  function prepare(
    ctx: AudioContext,
    analyser: AnalyserNode,
    offset: number,
    monitor: boolean,
    finish: (error?: string) => void,
  ) {
    if (!selected || offset < 0 || offset >= selected.duration)
      throw Error("Choose a valid file and start time.");
    const el = new Audio();
    el.preload = "auto";
    const node = ctx.createMediaElementSource(el);
    const destination = ctx.createMediaStreamDestination();
    node.connect(analyser);
    node.connect(destination);
    if (monitor) node.connect(ctx.destination);
    let started = false,
      completed = false,
      watch: ReturnType<typeof setInterval> | undefined;
    let previewTimeout: ReturnType<typeof setTimeout> | undefined;
    const current = () => active.current?.el === el && !completed;
    const cleanup = () => {
      clearInterval(watch);
      clearTimeout(previewTimeout);
      ctx.onstatechange = null;
      el.onpause = null;
      setInterrupted(false);
      el.pause();
    };
    const complete = (reason?: string) => {
      if (!current()) return;
      completed = true;
      cleanup();
      finish(reason);
    };
    // WebRTC can keep sending silence while either browser clock is frozen.
    let lastFile = offset,
      lastContext = ctx.currentTime,
      advanced = 0,
      attempted = false,
      repaired = false;
    const resume = () => {
      if (!current() || !started || el.ended) return;
      if (ctx.state !== "running") void ctx.resume().catch(() => {});
      if (el.paused)
        void el.play().catch(() => {
          if (current()) setInterrupted(true);
        });
    };
    // A decoder can stop advancing even when paused is false. Reopen the
    // local file on the same element so the published track stays connected.
    const repair = () => {
      repaired = true;
      const at = Math.max(lastFile, el.currentTime);
      if (ctx.state === "running" && ctx.currentTime <= lastContext) {
        void ctx
          .suspend()
          .then(() => {
            if (current()) return ctx.resume();
          })
          .catch(() => {});
      }
      if (!el.paused && el.currentTime <= lastFile) {
        el.load();
        el.currentTime = at;
        el.playbackRate = 1;
      }
      resume();
    };
    const check = () => {
      if (!current() || !started || el.ended) return;
      const now = performance.now();
      if (
        !el.paused &&
        ctx.state === "running" &&
        el.currentTime > lastFile &&
        ctx.currentTime > lastContext
      ) {
        lastFile = el.currentTime;
        lastContext = ctx.currentTime;
        advanced = now;
        attempted = false;
        repaired = false;
        setInterrupted(false);
        return;
      }
      if (now - advanced >= 10000) {
        const reason = el.paused
          ? "The browser kept the file paused."
          : ctx.state !== "running" || ctx.currentTime <= lastContext
            ? "The browser audio engine stopped advancing."
            : "The file position stopped advancing.";
        complete(`${reason} Check Start at before restarting the broadcast.`);
      } else if (el.paused || ctx.state !== "running" || now - advanced >= 1500) {
        setInterrupted(true);
        if (!repaired && now - advanced >= 2000) {
          repair();
        } else if (!attempted) {
          attempted = true;
          resume();
        }
      }
    };
    el.onended = () => complete();
    el.onerror = () => complete(invalid);
    el.ontimeupdate = () => {
      if (current()) setPosition(el.currentTime);
    };
    active.current = {
      el,
      play() {
        if (!current()) return;
        if (!started) {
          started = true;
          advanced = performance.now();
          if (!monitor) {
            el.onpause = check;
            ctx.onstatechange = check;
            watch = setInterval(check, 500);
          } else {
            el.onwaiting = () => {
              clearTimeout(previewTimeout);
              previewTimeout = setTimeout(() => complete(invalid), 10000);
            };
            el.onplaying = () => clearTimeout(previewTimeout);
            void el.play().catch(() => complete(invalid));
            return;
          }
        } else if (attempted && !el.ended) {
          repair();
          return;
        }
        resume();
      },
      close() {
        if (active.current?.el !== el) return;
        active.current = null;
        cleanup();
        node.disconnect();
        el.removeAttribute("src");
        el.load();
      },
    };
    el.src = selected.url;
    el.currentTime = offset;
    setPosition(offset);
    return destination.stream.getAudioTracks()[0];
  }
  const play = useCallback(() => {
    void active.current?.play();
  }, []);
  const close = useCallback(() => active.current?.close(), []);
  const current = useCallback(() => active.current?.el.currentTime, []);
  return {
    selected,
    loading,
    error,
    select,
    valid,
    startText,
    start,
    setStart,
    position,
    interrupted,
    prepare,
    play,
    close,
    current,
  };
}

export function FilePanel({
  source,
  locked,
  playing,
  onChoose,
}: {
  source: ReturnType<typeof useFileSource>;
  locked: boolean;
  playing: boolean;
  onChoose: (file?: File) => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const { selected, loading, error, valid, startText, setStart, position, start } = source;
  return (
    <div className="filePanel">
      <input
        ref={picker}
        id="studioFile"
        type="file"
        hidden
        aria-label="Choose audio file"
        disabled={locked}
        accept=".mp3,.wav,.m4a,.mp4"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          if (file) onChoose(file);
          e.currentTarget.value = "";
        }}
      />
      {!selected ? (
        <button
          className="filePick"
          type="button"
          disabled={locked}
          onClick={() => picker.current?.click()}
        >
          <FolderOpen />
          <span>
            {loading ? "Checking recording…" : "Choose audio file"}
            <small>MP3, WAV, M4A or MP4</small>
          </span>
        </button>
      ) : (
        <>
          <div className="fileDetails">
            <FileAudio2 />
            <div>
              <strong title={selected.file.name}>{selected.file.name}</strong>
              <small>{clock(selected.duration)} · Local file</small>
            </div>
            {!locked && (
              <button
                type="button"
                aria-label="Remove audio file"
                className="icon"
                onClick={() => onChoose()}
              >
                <X />
              </button>
            )}
          </div>
          {!locked && (
            <div className="fileCue">
              <label htmlFor="fileStart">Start at</label>
              <input
                id="fileStart"
                disabled={playing}
                value={startText}
                onBlur={() => {
                  if (!startText.trim()) setStart("00:00");
                }}
                onChange={(e) => setStart(e.target.value)}
                placeholder="MM:SS"
                maxLength={10}
                aria-invalid={!valid}
                aria-describedby="fileHint"
              />
              {selected.duration > 1500 && (
                <button
                  type="button"
                  className="link"
                  disabled={playing}
                  onClick={() => setStart("25:00")}
                >
                  <Timer />
                  Use 25:00
                </button>
              )}
            </div>
          )}
          {playing || locked ? (
            <div className="fileProgress">
              <progress value={position} max={selected.duration} />
              <span>
                {clock(position)} / {clock(selected.duration)}
              </span>
            </div>
          ) : null}
          {!locked && (
            <small id="fileHint" className={valid ? "" : "fileError"}>
              {!valid
                ? start === null
                  ? "Enter MM:SS or HH:MM:SS."
                  : "Choose a point before the file ends."
                : playing
                  ? "Previewing locally. Use headphones."
                  : "The file stays on this Mac. Only playing audio is broadcast."}
            </small>
          )}
        </>
      )}
      {error && (
        <p className="fileError" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
