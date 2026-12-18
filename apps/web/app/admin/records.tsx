"use client";
import { useState, useEffect } from "react";
import { z } from "zod";
import {
  type ConnectionEvent,
  levels,
  performanceStats,
  language,
  languages,
  type ChannelStats,
} from "../../../../packages/contracts/index";
import { TuningSummary } from "./tuning";
import { Metrics } from "./metrics";
import { api, message } from "../shared";
const labels: Record<ConnectionEvent["kind"], string> = {
  channel_failed: "Channel failed",
  speech_delay: "Phrase delay reached the configured warning threshold",
  speech_restored: "Phrase delay below the warning threshold",
  phrase_rejected: "Voice output rejected",
  phrase_late: "Late phrase skipped",
  check_late: "Studio checked in after a delay",
  check_network: "Studio check-in restored after a network error",
  check_timeout: "Studio check-in restored after a timeout",
  check_http: "Studio check-in restored after a server response error",
  media_resumed: "Studio media reconnected",
  source_lost: "Source audio interrupted",
  source_back: "Source audio restored",
  source_replaced: "Studio republished the audio source",
  provider_retry: "Translation connection retry",
  provider_back: "Translation connection restored",
  audio_gap: "Translated audio skipped",
  quick: "Switched to Quick",
  enhanced: "Switched to Enhanced",
  reading_reset: "Returned to sermon",
};
function time(value: string | number) {
  return new Date(value).toLocaleTimeString("en-US", { timeZone: "America/New_York" });
}
const serviceRow = z.object({
  ref: z.string(),
  title: z.string(),
  provider: z.string(),
  created: z.string(),
  ended: z.string().nullable(),

  cost: z.number(),
  spoken: language.default("en"),
  languages: z.array(language),
  reason: z.string(),
  duration: z.coerce.number(),
  input: z.string(),
  performance: performanceStats.nullish(),
});
const logRow = z.object({
  id: z.string(),
  created: z.string(),
  ref: z.string().nullable(),
  kind: z.string(),
  detail: z.object({
    duration: z.number().optional(),
    peak: z.number().optional(),
    average: z.number().optional(),
    gaps: z.number().optional(),
    reason: z.string().optional(),
    failure: z.string().optional(),
    code: language.optional(),
  }),
});
const servicePage = z.object({ more: z.boolean(), rows: z.array(serviceRow) });
const logPage = z.object({ more: z.boolean(), rows: z.array(logRow) });
const date = (v: string) =>
  new Date(v).toLocaleDateString("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
function duration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
const seconds = (ms?: number) => (ms === undefined ? "—" : `${(ms / 1000).toFixed(2)} s`);
function ChannelReport({
  row,
  code,
  spoken,
}: {
  spoken: z.infer<typeof language>;
  row: ChannelStats;
  code: z.infer<typeof language>;
}) {
  return (
    <section className="channelReport">
      <header>
        <strong>{languages[code][1]}</strong>
        <span>
          {code === spoken ? (
            "Mode: Original audio"
          ) : row.mode ? (
            <>
              {row.switched ? "Mixed · Last mode: " : "Mode: "}
              {row.mode === "enhanced" ? "Enhanced" : "Quick"} · Voice:{" "}
              {row.voice ? row.voice[0].toUpperCase() + row.voice.slice(1) : "—"}
            </>
          ) : (
            "Mode: Test"
          )}
        </span>
      </header>
      <Metrics
        entries={{
          "Last health": row.lastHealth?.status ?? "—",
          "Worst health": row.worstHealth ?? "—",
          "Peak listeners": row.peak,
          "Audio gaps": row.gaps,
          ...(code === spoken
            ? { "First audio": seconds(row.first) }
            : {
                Retries: row.retries,
                "First audio": seconds(row.first),
                "Phrases played": row.played,
                "Avg. delay": seconds(row.played ? row.wait / row.played : undefined),
                "Avg. buffer": seconds(row.played ? row.buffer / row.played : undefined),
                "Avg. text step": seconds(
                  row.played && (row.mode === "enhanced" || row.switched)
                    ? row.translation / row.played
                    : undefined,
                ),
                "Avg. voice step": seconds(row.played ? row.voiceTime / row.played : undefined),
                "Avg. queue wait": seconds(
                  row.played
                    ? (row.wait - row.buffer - row.translation - row.voiceTime) / row.played
                    : undefined,
                ),
                "Max delay": seconds(row.played ? row.worst : undefined),
                "Max queued": seconds(row.speech),
                "Max pending": row.pending,
                "Late / rejected": `${row.late} / ${row.rejected}`,
              }),
        }}
      />
      {row.lastVoiceIssue && <p>Last voice issue · {row.lastVoiceIssue}</p>}
      {row.failure && <p role="alert">Channel error · {row.failure}</p>}
    </section>
  );
}
function ServiceReport({ r }: { r: z.infer<typeof serviceRow> }) {
  const perf = r.performance,
    models = perf?.models;
  const channels = Object.values(perf?.channels ?? {});
  const worst = levels
    .slice()
    .reverse()
    .find((level) => channels.some((c) => c.worstHealth === level));
  const played = channels.reduce((n, c) => n + c.played, 0),
    wait = channels.reduce((n, c) => n + c.wait, 0);
  return (
    <article className="serviceReport">
      <header>
        <div>
          <strong>{r.title}</strong>
          <div className="serviceStamp">
            {date(r.created)} · {time(r.created)} ET
          </div>
        </div>
        <span className="wifiState" data-health={worst}>
          {r.ended ? "Ended" : "In progress"}
          {worst && ` · Worst: ${worst}`}
        </span>
      </header>
      <Metrics
        entries={{
          "On air": duration(r.duration),
          "Peak listeners": perf?.peak ?? "—",
          "Avg. delay": seconds(played ? wait / played : undefined),
          "Audio gaps": perf ? channels.reduce((n, c) => n + c.gaps, 0) : "—",
        }}
      />
      <div className="reportMeta">
        Spoken · {languages[r.spoken][1]} · Channels · {r.languages.join(" · ").toUpperCase()}
        <span>
          {r.input} ·{" "}
          {r.provider === "mock"
            ? "Test"
            : models
              ? models.voiceModel
              : r.languages.every((c) => c === r.spoken)
                ? "Original audio"
                : "OpenAI"}
        </span>
      </div>
      {r.reason && <p>{r.reason}</p>}
      <details>
        <summary>Performance by language</summary>
        <div className="reportMeta">
          Service #{r.ref} {r.ended && ` · Ended ${time(r.ended)} ET`}
        </div>
        <Metrics
          entries={{ "Est. usage": `$${(r.cost / 1000000).toFixed(4)}`, "Worst health": worst ?? "—" }}
        />
        {models && (
          <p>
            Enhanced model · {models.live.model} · {models.live.effort} reasoning
            <br />
            Vocabulary · {models.vocabulary} · Settings revision {models.revision}
          </p>
        )}
        <TuningSummary model={models?.voiceModel} values={models?.tuning} health={perf?.healthLimits} />
        {!perf && <p>Listener and timing measurements were unavailable for this service.</p>}
        {r.languages.map((code) => {
          const row = perf?.channels[code];
          return row ? <ChannelReport spoken={r.spoken} row={row} code={code} key={code} /> : null;
        })}
      </details>
    </article>
  );
}
const names: Record<string, string> = {
  ...labels,
  service_start: "Service started",
  service_end: "Service ended",
  api_start: "API started",
  api_stop: "API shutdown",
  unclean_restart: "API restarted without a clean shutdown",
  worker_restart: "Worker process replaced",
  worker_offline: "Worker heartbeat lost",
  worker_back: "Worker reconnected",
  api_error: "API request failed",
  preview_error: "Voice preview failed",
  review_error: "AI review failed",
  test_error: "Model test failed",
  dependency_error: "Service dependency unavailable",
};
function detail(d: z.infer<typeof logRow>["detail"]) {
  return [
    d.code?.toUpperCase(),
    d.failure,
    d.reason,
    d.duration !== undefined ? (d.peak !== undefined ? duration(d.duration) : seconds(d.duration)) : "",
    d.peak !== undefined ? `Peak ${d.peak}` : "",
    d.average !== undefined ? `Avg. delay ${seconds(d.average)}` : "",
    d.gaps !== undefined ? `Gaps ${d.gaps}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
function EventRow({ r }: { r: z.infer<typeof logRow> }) {
  const level =
    r.detail.failure ||
    r.kind.endsWith("_error") ||
    r.kind === "unclean_restart" ||
    r.kind === "channel_failed"
      ? "Error"
      : r.detail.reason ||
          /lost|retry|late|offline|gap|delay|timeout|network|http|rejected|restart/.test(r.kind)
        ? "Warn"
        : "Info";
  return (
    <div className="logRow">
      <time>
        {date(r.created)}
        <br />
        {time(r.created)}
      </time>
      <span data-level={level}>{level}</span>
      <div>
        <b>{names[r.kind] ?? r.kind}</b>
        {detail(r.detail) && " · "}
        {detail(r.detail)}
        <div className="logCode">
          {r.kind} {r.ref && ` · #${r.ref}`}
        </div>
      </div>
    </div>
  );
}
export function Records({ logs }: { logs: boolean }) {
  const [page, go] = useState(1),
    [refresh, reload] = useState(0),
    [err, fail] = useState("");
  const [services, setServices] = useState<z.infer<typeof servicePage>>(),
    [events, setEvents] = useState<z.infer<typeof logPage>>();
  useEffect(() => {
    let cancelled = false;
    const read = async () => {
      try {
        const data = await api(`/admin/${logs ? "logs" : "usage"}?page=${page}`);
        if (cancelled) return;
        if (logs) setEvents(logPage.parse(data));
        else setServices(servicePage.parse(data));
        fail("");
      } catch (e) {
        if (!cancelled) fail(message(e));
      }
    };
    void read();
    const timer = page === 1 ? setInterval(read, 10000) : undefined;
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [logs, page, refresh]);
  const result = logs ? events : services;
  function move(n: number) {
    setServices(undefined);
    setEvents(undefined);
    go(n);
    fail("");
  }
  return (
    <section className="panel records">
      <div className="reportMeta">
        <span>{logs ? "Last 14 days" : "Last 12 months"} · Eastern time</span>
        <button className="lightButton" type="button" onClick={() => reload((n) => n + 1)}>
          Refresh
        </button>
      </div>
      {!logs && (
        <p>
          Peak listeners shows the most connections at once, including text-only listeners. Expand a
          service for timing by language.
        </p>
      )}
      {err && <p role="alert">{err}</p>}
      {!result && !err && <p>Loading…</p>}
      {result && !result.rows.length && <p>{logs ? "No events recorded." : "No services yet."}</p>}
      {events?.rows.map((r) => (
        <EventRow key={r.id} r={r} />
      ))}
      {services?.rows.map((r) => (
        <ServiceReport key={r.ref + r.created} r={r} />
      ))}
      <div className="reportPages">
        <button
          className="lightButton"
          type="button"
          disabled={page === 1}
          onClick={() => move(page - 1)}
        >
          Previous
        </button>
        <span>Page {page}</span>
        <button
          className="lightButton"
          type="button"
          disabled={!result?.more}
          onClick={() => move(page + 1)}
        >
          Next
        </button>
      </div>
    </section>
  );
}
