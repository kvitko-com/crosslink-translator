"use client";
import "./models.css";
import { TuningCards, Control } from "./tuning";
import { Languages, BookOpen, AudioLines, SpellCheck, RotateCcw, Save } from "lucide-react";
import { useState, useEffect } from "react";
import {
  defaults,
  voiceModel,
  modelSettings,
  effort,
  model,
  rates,
  supportsNone,
  type ModelSettings,
} from "../../../../packages/contracts/models";
import { target, targetNames, testResult } from "../../../../packages/contracts/worship";
import { api, message } from "../shared";

const path = "/admin/models";
export function ModelPanel({ locked, ready }: { locked: boolean; ready: boolean }) {
  const [draft, set] = useState<ModelSettings>(),
    [saved, setSaved] = useState<ModelSettings>(),
    [busy, lock] = useState(false),
    [notice, show] = useState("");
  const [speech, type] = useState("Thank you."),
    [language, choose] = useState("ru"),
    [result, report] = useState("");
  useEffect(() => {
    void api(path)
      .then((v) => {
        const settings = modelSettings.parse(v);
        set(settings);
        setSaved(settings);
      })
      .catch((e) => show(message(e)));
  }, []);
  if (!draft)
    return (
      <div className="panel" role="status">
        {notice || "Loading settings…"}
      </div>
    );
  function edit(value: ModelSettings) {
    set(value);
    show("Save settings to apply changes.");
    report("");
  }
  async function save(value: ModelSettings) {
    lock(true);
    try {
      const settings = modelSettings.parse(await api(path, value, "PATCH"));
      set(settings);
      setSaved(settings);
      show("Settings saved. Reload any open preparation pages.");
    } catch (e) {
      show(message(e));
    } finally {
      lock(false);
    }
  }
  async function sample() {
    lock(true);
    report("Testing…");
    try {
      const r = testResult.parse(
        await api(
          `${path}/test`,
          { models: draft, target: language, speech, confirmed: true },
          "POST",
          undefined,
          11000,
        ),
      );
      report(
        `${r.text} · ${r.ms} ms · ${r.micros ? `Estimated $${(r.micros / 1e6).toFixed(6)}` : "Local exact match"}`,
      );
    } catch (e) {
      report(message(e));
    } finally {
      lock(false);
    }
  }
  const parsed = modelSettings.safeParse(draft);
  const disabled = busy || locked;
  const invalid = parsed.success ? "" : parsed.error.issues[0].message;
  const dirty =
    JSON.stringify(modelSettings.parse(saved)) !== JSON.stringify(parsed.success ? parsed.data : draft);
  return (
    <div className="panel modelPanel">
      <div className="tuneToolbar">
        <div>
          <h3>AI models</h3>
          <span>{locked ? "Locked during a service" : "Save in standby for the next service."}</span>
        </div>
        <span className="wifiState">{dirty ? "Unsaved changes" : `Revision ${draft.revision}`}</span>
      </div>
      <div className="tuneGrid">
        {(["live", "preparation"] as const).map((k) => {
          const c = draft[k],
            live = k === "live",
            title = live ? "Enhanced translation" : "Sermon analysis",
            Icon = live ? Languages : BookOpen;
          return (
            <section className="tuneCard" key={k}>
              <h4>
                <Icon size={17} />
                {title}
              </h4>
              <Control
                title="Model"
                help={
                  (live
                    ? "Translates English phrases before narration. Slow responses can exceed the fixed 7.2-second text deadline."
                    : "Reviews a manuscript during preparation. This choice does not affect live delay.") +
                  " Multipliers compare text token prices with Luna."
                }
              >
                <select
                  disabled={disabled}
                  aria-label={`${title} model`}
                  value={c.model}
                  onChange={(e) => {
                    const id = model.parse(e.target.value);
                    edit({
                      ...draft,
                      [k]: {
                        model: id,
                        effort: c.effort === "none" && !supportsNone(id) ? "low" : c.effort,
                      },
                    });
                  }}
                >
                  {model.options.map((id) => (
                    <option key={id} value={id}>
                      {id} · {rates[id]}×
                    </option>
                  ))}
                </select>
              </Control>
              <Control
                title="Reasoning effort"
                help={
                  live
                    ? "Higher effort can add delay and cost to every phrase. Use none or low for live speech."
                    : "Additional reasoning may help with complex texts but can cost more and take longer."
                }
              >
                <select
                  disabled={disabled}
                  aria-label={`${title} reasoning effort`}
                  value={c.effort}
                  onChange={(e) =>
                    edit({ ...draft, [k]: { ...c, effort: effort.parse(e.target.value) } })
                  }
                >
                  {effort.options
                    .filter((v) => v !== "none" || supportsNone(c.model))
                    .map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                </select>
              </Control>
            </section>
          );
        })}
        <section className="tuneCard">
          <h4>
            <AudioLines size={17} />
            Voice AI
          </h4>
          <Control
            title="Speech model"
            help="Quick interprets directly. Enhanced reads translated text. Full costs more and may add delay. Preview a saved voice in Translation settings. Original English bypasses AI."
          >
            <select
              disabled={disabled}
              aria-label="Speech model"
              value={draft.voiceModel}
              onChange={(e) => edit({ ...draft, voiceModel: voiceModel.parse(e.target.value) })}
            >
              {voiceModel.options.map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </Control>
          <p>
            Current · {saved?.voiceModel}
            <br />
            Transcription · gpt-live-transcribe
          </p>
        </section>
        <section className="tuneCard">
          <h4>
            <SpellCheck size={17} />
            Church vocabulary
          </h4>
          <Control
            title="Enhanced wording"
            help="Preferred and required wording allow grammatical changes. Exact substitutes eligible reviewed standalone phrases locally. Verified Scripture takes priority."
          >
            <select
              disabled={disabled}
              aria-label="Enhanced wording"
              value={draft.vocabulary}
              onChange={(e) =>
                edit({ ...draft, vocabulary: modelSettings.shape.vocabulary.parse(e.target.value) })
              }
            >
              <option value="preferred">Prefer saved wording</option>
              <option value="required">Require in instructions</option>
              <option value="exact">Exact standalone phrases</option>
            </select>
          </Control>
          <p>Applies to Enhanced translation. Review individual terms in Translation settings.</p>
        </section>
      </div>
      <TuningCards
        model={draft.voiceModel}
        locked={disabled}
        values={draft.tuning}
        update={(tuning) => edit({ ...draft, tuning })}
      />
      <div className="modelActions">
        <button
          className="primary"
          type="button"
          disabled={disabled || !parsed.success || !dirty}
          onClick={() => void save(draft)}
        >
          <Save size={16} />
          {busy ? "Working…" : "Save settings"}
        </button>
        <button
          className="lightButton"
          type="button"
          disabled={disabled}
          onClick={() => edit({ ...defaults, revision: draft.revision })}
        >
          <RotateCcw size={16} />
          Restore defaults
        </button>
      </div>
      {invalid ? <p role="alert">{invalid}</p> : notice && <p role="status">{notice}</p>}
      <section className="tuneCard testModel">
        <h4>Test translation</h4>
        <div className="sampleGrid">
          <Control
            title="English phrase"
            help="Tests the draft text model and saved church vocabulary without sermon notes or audio. It does not measure speech or playback timing."
          >
            <input
              aria-label="English phrase"
              disabled={disabled}
              value={speech}
              maxLength={360}
              onChange={(e) => {
                type(e.target.value);
                report("");
              }}
            />
          </Control>
          <Control
            title="Language"
            help="Choose which language and saved vocabulary to use for this sample. The test leaves Studio unchanged."
          >
            <select
              disabled={disabled}
              aria-label="Language"
              value={language}
              onChange={(e) => {
                choose(e.target.value);
                report("");
              }}
            >
              {target.options.map((t) => (
                <option key={t} value={t}>
                  {targetNames[t]}
                </option>
              ))}
            </select>
          </Control>
          <button
            type="button"
            className="lightButton"
            disabled={disabled || !parsed.success || !ready || !speech.trim()}
            onClick={() => void sample()}
          >
            Test translation
          </button>
        </div>
        <p>
          Text only · Sends this phrase and matching terms to OpenAI. Usage may incur charges.{" "}
          {!ready && "Requires a saved key and an available worker."}
        </p>
        {result && <p role="status">{result}</p>}
      </section>
    </div>
  );
}
