"use client";
import { useState, useRef, useCallback, useEffect } from "react";
import { message } from "./shared";
import { useFileSource } from "./file-source";
function microphoneError(e: unknown) {
  if (!navigator.mediaDevices?.getUserMedia)
    return "Open the studio on localhost or HTTPS to access microphones.";
  if (e instanceof Error) {
    if (e.name === "NotAllowedError" || e.name === "SecurityError")
      return "Microphone access denied. Allow this site in the browser and enable the browser in Mac System Settings → Privacy & Security → Microphone.";
    if (e.name === "OverconstrainedError" || e.name === "NotFoundError")
      return "Input unavailable. Reconnect the device, click Find microphones and select it again.";
    if (e.name === "NotReadableError" || e.name === "AbortError")
      return "Cannot open this microphone. Check Mac Sound → Input and close other audio apps before retrying.";
  }
  return message(e);
}
export function useInput(provider?: "mock" | "openai") {
  const file = useFileSource();
  const closeFile = file.close;
  const resources = useRef<{ track: MediaStreamTrack; ctx: AudioContext; raf: number } | undefined>(
    undefined,
  );
  const [device, set] = useState("test"),
    [devices, list] = useState<MediaDeviceInfo[]>([]),
    [level, meter] = useState(-60),
    [error, fail] = useState(""),
    [discovering, search] = useState(false),
    [hint, describe] = useState(""),
    [format, report] = useState("");
  const seq = useRef(0);
  const stop = useCallback(() => {
    ++seq.current;
    closeFile();
    const r = resources.current;
    resources.current = undefined;
    if (r) {
      cancelAnimationFrame(r.raf);
      r.track.onended = null;
      r.track.stop();
      void r.ctx.close();
    }
    report("");
    meter(-60);
  }, [closeFile]);
  const enumerate = useCallback(async () => {
    if (!navigator.mediaDevices) return [];
    const found = (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) => d.kind === "audioinput" && d.deviceId,
    );
    list(found);
    return found;
  }, []);
  useEffect(() => {
    const change = () => void enumerate().catch(() => list([]));
    navigator.mediaDevices?.addEventListener("devicechange", change);
    change();
    const prior = localStorage.getItem("device");
    if (provider)
      set(provider === "openai" ? (!prior || prior === "test" ? "file" : prior) : prior || "test");
    return () => {
      navigator.mediaDevices?.removeEventListener("devicechange", change);
      stop();
    };
  }, [enumerate, stop, provider]);
  async function discover() {
    search(true);
    fail("");
    describe("");
    let stream: MediaStream | undefined;
    try {
      if (!resources.current || device === "file" || device === "test")
        stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      const found = await enumerate();
      describe(
        found.length
          ? "Select your microphone or mixer in the list above. Check the meter while speaking."
          : "No inputs found. Check Mac Sound → Input, then try again.",
      );
    } catch (e) {
      fail(microphoneError(e));
    } finally {
      stream?.getTracks().forEach((t) => {
        t.stop();
      });
      search(false);
    }
  }
  async function open(
    id: string,
    broadcast?: { offset: number; finish: (reason?: string) => void },
    automatic = false,
  ) {
    stop();
    fail("");
    const n = seq.current;
    // Keep the silent broadcast graph independent of the Mac playback device
    // where the browser supports a non-rendering audio sink.
    const options = { sinkId: { type: "none" }, latencyHint: "interactive" } as const;
    let pending: AudioContext | undefined;
    let mic: MediaStream | undefined;
    try {
      const ctx = new AudioContext(broadcast ? options : undefined);
      pending = ctx;
      // After a reload, browsers may allow the meter to run only once the
      // previously authorized microphone is capturing. Never wait indefinitely.
      if (id === "file") {
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            ctx.resume(),
            new Promise<never>((_, reject) => {
              timeout = setTimeout(
                () =>
                  reject(Error("Audio playback is blocked. Allow audio in the browser and try again.")),
                2500,
              );
            }),
          ]);
        } finally {
          clearTimeout(timeout);
        }
      } else if (!automatic) await ctx.resume();
      else if (id === "test" && ctx.state !== "running")
        throw Error("Click Reconnect source to enable audio.");
      if (n !== seq.current) {
        await ctx.close();
        return;
      }
      let track: MediaStreamTrack;
      const analyser = ctx.createAnalyser();
      if (id === "file") {
        track = file.prepare(
          ctx,
          analyser,
          broadcast?.offset ?? file.start ?? 0,
          !broadcast,
          (reason) => {
            if (n !== seq.current) return;
            if (reason) fail(reason);
            if (broadcast) broadcast.finish(reason);
            else stop();
          },
        );
      } else if (id === "test") {
        const dest = ctx.createMediaStreamDestination(),
          osc = ctx.createOscillator(),
          amp = ctx.createGain();
        osc.frequency.value = 340;
        amp.gain.value = 0.23;
        const mod = ctx.createOscillator(),
          depth = ctx.createGain();
        mod.frequency.value = 0.65;
        depth.gain.value = 0.16;
        mod.connect(depth);
        depth.connect(amp.gain);
        osc.connect(amp);
        amp.connect(dest);
        amp.connect(analyser);
        osc.start();
        mod.start();
        track = dest.stream.getAudioTracks()[0];
      } else {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: false,
          audio: {
            channelCount: 1,
            deviceId: id === "default" ? undefined : { exact: id },
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
        mic = stream;
        track = stream.getAudioTracks()[0];
        if (!track || track.readyState === "ended")
          throw Error("No active microphone track. Reconnect the input.");
        if (automatic && ctx.state !== "running") {
          await Promise.race([ctx.resume(), new Promise((resolve) => setTimeout(resolve, 800))]);
          if (ctx.state === "suspended") throw Error("Click Reconnect source to enable audio.");
        }
        ctx.createMediaStreamSource(stream).connect(analyser);
        void enumerate().catch(() => {});
      }
      if (seq.current !== n) {
        track.stop();
        await ctx.close();
        return;
      }
      const actual = track.getSettings();
      report(
        `${(actual.sampleRate ?? ctx.sampleRate) / 1000} kHz · ${actual.channelCount === 2 ? "Stereo" : "Mono"}`,
      );
      track.onended = () => {
        if (resources.current?.track !== track) return;
        stop();
        fail("Audio input disconnected. Stop and select a working input.");
      };
      const item = { track, ctx, raf: 0 };
      resources.current = item;
      const samples = new Float32Array(2048);
      let then = 0;
      const loop = (now: number) => {
        if (now - then > 80) {
          analyser.getFloatTimeDomainData(samples);
          let peak = 0;
          for (const value of samples) peak = Math.max(peak, Math.abs(value));
          meter(Math.max(-60, Math.round(20 * Math.log10(peak))));
          then = now;
        }
        item.raf = requestAnimationFrame(loop);
      };
      loop(0);
      if (id === "file" && !broadcast) file.play();
      return track;
    } catch (e) {
      mic?.getTracks().forEach((t) => {
        t.stop();
      });
      if (n === seq.current) {
        if (resources.current) stop();
        fail(id === "file" || id === "test" ? message(e) : microphoneError(e));
      }
      if (pending && pending.state !== "closed") await pending.close();
    }
  }
  function select(id: string) {
    stop();
    fail("");
    if (device === "file") file.select();
    describe("");
    set(id);
    localStorage.setItem("device", id);
    if (id !== "file") void open(id);
  }
  return {
    device,
    file,
    restoreDevice: set,
    chooseFile: (next?: File) => {
      stop();
      fail("");
      file.select(next);
    },
    broadcast: (offset: number, finish: (reason?: string) => void, automatic = false) =>
      device === "file"
        ? open("file", { offset, finish })
        : automatic
          ? open(device, undefined, true)
          : preview(),
    devices,
    discover,
    discovering,
    hint,
    format,
    error,
    level,
    select,
    stop,
    preview,
  };
  async function preview() {
    const r = resources.current;
    if (r && r.track.readyState === "live") {
      await r.ctx.resume();
      return r.track;
    }
    return open(device);
  }
}
