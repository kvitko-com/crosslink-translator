import { applyPreset, presets, presetLabel } from "../../../../packages/contracts/presets";
import type { VoiceModel } from "../../../../packages/contracts/models";
import { useId, useState, type ReactNode } from "react";
import { CheckCircle2, Circle, Info, Activity, AudioLines, Gauge, Timer, RotateCcw } from "lucide-react";
import {
  factory,
  allowedValues,
  type Parameter,
  type Tuning,
  type HealthLimits,
} from "../../../../packages/contracts/tuning";

const fields: Record<Parameter, [string, string]> = {
  sentencePauseMs: [
    "Sentence pause",
    "Target quiet at the end of a complete sentence. Existing trailing silence counts toward it. Phrases split mid-sentence get no added pause. When the queue grows or a phrase approaches the late limit, extra silence is suppressed. Off keeps only natural pauses.",
  ],
  speed: [
    "Voice speed",
    "Speed requested from the Realtime model for Quick, Enhanced and saved voice previews. Faster speech takes less time to play and can reduce backlog. Listen for pronunciation and pacing.",
  ],
  retryMs: [
    "Retry window",
    "Quick and Enhanced can retry unusable speech once within this time after submission. Enhanced can also retry a verification mismatch. A longer window may recover speech but adds processing and cost. Off skips the retry. Verification stays on.",
  ],
  silenceMs: [
    "Speech pause",
    "Quiet needed before sending a completed audio segment to transcription. The segment must contain speech and be at least 1.2 seconds long. Shorter pauses may fragment the speaker’s thought.",
  ],
  punctuationMs: [
    "Punctuation hold",
    "Brief wait after a final punctuation mark so a decimal or closing quote can arrive. Shortening it may split numbers.",
  ],
  softMs: [
    "Clause search",
    "How long to wait before looking for a natural break in an unfinished sentence. Shorter waits can reduce delay but leave less context.",
  ],
  maxMs: [
    "Long sentence limit",
    "At this age, seek a word boundary even without punctuation. An unfinished expression may still wait for more words. This is not a total delay limit.",
  ],
  maxChars: [
    "Phrase length",
    "Maximum target size before splitting long text. Shorter phrases may start sooner but can increase the number of requests and reduce context.",
  ],
  primeMs: [
    "Startup cushion",
    "Maximum initial hold when one prepared phrase is waiting and others are being generated. A smaller cushion starts speech sooner but may leave pauses.",
  ],
  catchUpMs: [
    "Catch-up starts",
    "Minimum age after submission before local playback can accelerate. A backlog beyond the speech reserve is also required.",
  ],
  reserveMs: [
    "Speech reserve",
    "Duration of ready speech kept behind the current phrase before acceleration is allowed. A smaller reserve catches up sooner and may create pauses.",
  ],
  maxPace: [
    "Catch-up ceiling",
    "Fastest local playback relative to the generated voice. Speed rises gradually between phrases. At 1.00× there is no catch-up. This compounds with Voice speed.",
  ],
  skipMs: [
    "Late phrase limit",
    "If a phrase has waited longer than this since submission and another phrase is ready, its audio is skipped. Captions remain. A higher limit can preserve speech but increases delay and backlog risk. Sentence buffering happens before this clock starts.",
  ],
  elevatedMs: [
    "Elevated delay",
    "Warning starts when the average delay of played phrases in the last 60 seconds reaches this value. Delay includes sentence buffering, translation, narration and queue time.",
  ],
  degradedMs: [
    "Degraded delay",
    "Above this average delay the channel is Degraded. At exactly this value it remains Elevated. Delivery to listener devices is outside the measurement.",
  ],
  gapCount: [
    "Gaps in 60 seconds",
    "Degraded starts at this many skipped phrases, queue interruptions or dropped audio frames in the rolling minute. Reconnecting always indicates degradation. Raising the limit does not recover speech.",
  ],
};
export function formatted(key: Parameter, n: number) {
  if (key === "speed" || key === "maxPace") return `${(n / 100).toFixed(2)}×`;
  if (key === "maxChars") return `${n} chars`;
  if (key === "gapCount") return String(n);
  if ((key === "retryMs" || key === "sentencePauseMs") && !n) return "Off";
  return key === "sentencePauseMs" || key === "punctuationMs" || key === "silenceMs" || key === "primeMs"
    ? `${n} ms`
    : `${n / 1000} s`;
}

export function Control({
  title,
  help,
  children,
  changed = false,
}: {
  title: string;
  help: string;
  children: ReactNode;
  changed?: boolean;
}) {
  const id = useId(),
    [open, toggle] = useState(false);
  return (
    <div className="tuneField">
      <div className="tuneLabel">
        <span data-custom={changed}>{title}</span>
        <button
          className="tuneInfo"
          type="button"
          aria-label={`About ${title}`}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => toggle(!open)}
          onKeyDown={(e) => {
            if (e.key === "Escape") toggle(false);
          }}
        >
          <Info size={15} aria-hidden />
        </button>
      </div>
      {children}
      <p id={id} hidden={!open} className="tuneHelp">
        {help}
      </p>
    </div>
  );
}
const groups = [
  {
    title: "Sentence buffering",
    icon: Timer,
    keys: ["silenceMs", "punctuationMs", "softMs", "maxMs", "maxChars"],
  },
  {
    title: "Playback & catch-up",
    icon: Gauge,
    keys: ["primeMs", "catchUpMs", "reserveMs", "maxPace", "skipMs"],
  },
  { title: "Voice generation", icon: AudioLines, keys: ["speed", "sentencePauseMs", "retryMs"] },
  { title: "Channel health", icon: Activity, keys: ["elevatedMs", "degradedMs", "gapCount"] },
] as const;
export function TuningCards({
  model,
  values,
  locked,
  update,
}: {
  model: VoiceModel;
  values: Tuning;
  locked: boolean;
  update: (next: Tuning) => void;
}) {
  const selected = presetLabel(model, values);
  const changed = Object.keys(fields).filter(
    (k) => values[k as Parameter] !== factory[k as Parameter],
  ).length;
  return (
    <>
      <div className="tuneToolbar">
        <div>
          <h3>Performance tuning</h3>
          <span>
            {model.endsWith("-mini") ? "Realtime 2.1 Mini" : "Realtime 2.1"} · {selected}
          </span>
        </div>
        <button
          type="button"
          className="lightButton"
          disabled={locked || !changed}
          onClick={() => update(factory)}
        >
          <RotateCcw size={15} />
          Reset tuning
        </button>
      </div>
      <div>
        <fieldset className="presetGrid" aria-label="Speech presets">
          {presets[model].map((p) => {
            const active = selected === p.name;
            const Icon = active ? CheckCircle2 : Circle;
            return (
              <button
                key={p.name}
                type="button"
                aria-pressed={active}
                disabled={locked}
                className="presetChoice"
                onClick={() => update(applyPreset(values, p))}
              >
                <strong>
                  <Icon size={16} aria-hidden />
                  {p.name}
                </strong>
                <span>{p.description}</span>
                <small>
                  {formatted("speed", p.audio.speed)} voice · {p.audio.sentencePauseMs} ms pause ·{" "}
                  {p.audio.skipMs / 1000} s late limit
                </small>
              </button>
            );
          })}
        </fieldset>
        <p>
          Choose a preset, then save. Switching models keeps your values until you choose another preset.
          Health thresholds stay unchanged.
        </p>
      </div>
      <div className="tuneGrid">
        {groups.map(({ title, icon: Icon, keys }) => (
          <section key={title} className="tuneCard">
            <h4>
              <Icon size={17} />
              {title}
            </h4>
            {keys.map((k) => (
              <Control
                key={k}
                title={fields[k][0]}
                help={`${fields[k][1]} Default · ${formatted(k, factory[k])}.`}
                changed={values[k] !== factory[k]}
              >
                <select
                  disabled={locked}
                  aria-label={fields[k][0]}
                  value={values[k]}
                  onChange={(e) => update({ ...values, [k]: Number(e.target.value) })}
                >
                  {allowedValues(k).map((n) => (
                    <option key={n} value={n}>
                      {formatted(k, n)}
                    </option>
                  ))}
                </select>
              </Control>
            ))}
            {title === "Voice generation" && (
              <p>
                Up to {((values.speed * values.maxPace) / 10000).toFixed(2)}× combined speed during
                catch-up. Quick uses Cedar. Enhanced uses the selected voice.
              </p>
            )}
            {title === "Channel health" && (
              <p>
                Ratings only · Changing these thresholds does not change audio, buffering or skipping.
              </p>
            )}
          </section>
        ))}
      </div>
      <details className="delayNote">
        <summary>Why can delay exceed the late phrase limit?</summary>
        <p>
          For example, 5 seconds of sentence buffering followed by 11 seconds of processing and queue
          time gives 16 seconds of total delay. The late phrase check sees only the last 11 seconds and
          skips audio only when another phrase is ready. Failed narration checks can also cause gaps.
        </p>
      </details>
    </>
  );
}
export function TuningSummary({
  model,
  values,
  health,
}: {
  model?: VoiceModel;
  values?: Tuning;
  health?: HealthLimits;
}) {
  if (!health) return null;
  const custom = values
    ? (Object.keys(fields) as Parameter[]).filter(
        (k) => !Object.hasOwn(health, k) && values[k] !== factory[k],
      )
    : [];
  return (
    <div className="serviceTuning">
      <p>
        Warning at {health.elevatedMs / 1000} s · Degraded above {health.degradedMs / 1000} s or at{" "}
        {health.gapCount} {health.gapCount === 1 ? "gap" : "gaps"} in 60 s
      </p>
      {values && (
        <p>
          {model && <strong>Audio · {presetLabel(model, values)} · </strong>}
          {custom.length
            ? custom.map((k) => `${fields[k][0]} ${formatted(k, values[k])}`).join(" · ")
            : "Late phrase limit 12 s"}
        </p>
      )}
    </div>
  );
}
