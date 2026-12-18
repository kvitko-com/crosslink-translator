import { Info } from "lucide-react";
import { useId, useState } from "react";
const descriptions = {
  "On air":
    "Time from start to stop, including startup and excluding pauses. Use it to compare services of similar length.",
  "Peak listeners":
    "Highest simultaneous listener connections observed during a worker update, including text-only connections. Language peaks may occur at different times. This counts connections, not unique people.",
  "Avg. delay":
    "Total delay divided by phrases played, from the first transcript fragment to server playback. The service average weights each played phrase equally. It excludes skipped phrases and delivery to phones.",
  "Audio gaps":
    "Skipped phrases, output queue overflows, reconnect interruptions or dropped original audio frames counted over the whole service. One gap can represent different amounts of missing speech.",
  Retries:
    "Number of provider reconnection attempts. Repeated attempts can indicate an unstable connection or an overloaded service.",
  "First audio":
    "Time from channel startup or first listener demand to the first audio frame. Use it to check startup speed. This excludes delivery to the device.",
  "Phrases played":
    "Number of translated phrases that began playback. Skipped and rejected phrases are excluded from timing averages.",
  "Avg. buffer":
    "Average time from the first transcript fragment until the phrase is submitted. A longer wait gives the system more sentence context.",
  "Avg. text step":
    "Time spent preparing and translating text divided by all played phrases. Quick has no separate text step. Mixed-mode averages include zero for Quick phrases.",
  "Avg. voice step":
    "Average time from text preparation to generated audio, including retries. Quick also translates in this step. Compare voice models on similar material.",
  "Avg. queue wait":
    "Average delay left after subtracting buffering, text and voice time. A high value means prepared phrases waited for playback.",
  "Max delay":
    "Longest wait from first transcript fragment to server playback for one played phrase. Compare with the average to spot spikes.",
  "Max queued":
    "Largest sampled duration of translated audio waiting to play, including the remainder of the current phrase. A large backlog may increase delay.",
  "Max pending":
    "Highest sampled number of phrases being prepared, including an unfinished sentence. A growing count suggests translation or narration is falling behind.",
  "Late / rejected":
    "First count is speech skipped beyond the service’s late limit with more speech queued. The clock starts after sentence buffering. Second count is speech withheld after unsuccessful generation or verification.",
  "Last health":
    "Most recent rolling 60 seconds. A gap count at the configured limit, an active reconnect or an average above the service’s upper threshold means Degraded. The lower threshold starts Elevated delay. Healthy means no recent issue. Waiting indicates insufficient output. Idle means no translation demand.",
  "Worst health":
    "Most severe observed rating over the service. Failed takes precedence over Degraded, then Elevated delay and Healthy. Compare with the last rating to check recovery.",
  "Est. usage":
    "Estimated processing cost for the service in US dollars. Compare it with the provider’s billing records. Test mode uses simulated usage.",
};
type Metric = keyof typeof descriptions;
export function Metrics({ entries }: { entries: Partial<Record<Metric, string | number>> }) {
  const [open, set] = useState<Metric>();
  const id = useId();
  return (
    <>
      <dl className="reportFacts">
        {(Object.keys(entries) as Metric[]).map((key) => (
          <div key={key}>
            <dt>
              {key}
              <button
                className="metricHelp"
                type="button"
                aria-label={`About ${key}`}
                aria-expanded={open === key}
                aria-controls={id}
                onClick={() => set(open === key ? undefined : key)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") set(undefined);
                }}
              >
                <Info size={15} aria-hidden />
              </button>
            </dt>
            <dd data-health={key.endsWith("health") ? entries[key] : undefined}>{entries[key]}</dd>
          </div>
        ))}
      </dl>
      <div className="metricNote" hidden={!open} id={id} role="status">
        {open && (
          <>
            <b>{open}</b> · {descriptions[open]}
          </>
        )}
      </div>
    </>
  );
}
