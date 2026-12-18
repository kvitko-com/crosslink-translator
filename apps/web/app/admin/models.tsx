"use client";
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
    show("Unsaved changes");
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
  return (
    <div className="panel modelPanel">
      <p>
        {locked
          ? "Settings are locked during a service."
          : "Saved changes apply to future services, voice previews and sermon analyses."}
      </p>
      {(["live", "preparation"] as const).map((k) => {
        const c = draft[k],
          title = k === "live" ? "Enhanced translation" : "Sermon analysis";
        return (
          <fieldset key={k} disabled={locked || busy}>
            <legend>{title}</legend>
            <div className="modelRow">
              <label>
                Model
                <select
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
              </label>
              <label>
                Reasoning effort
                <select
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
              </label>
            </div>
            <p>
              {k === "live"
                ? "Use none or low for live speech. Slow responses can miss the 7.2 second deadline."
                : "Higher effort can take longer and use more tokens. Multipliers compare text token prices with Luna."}
            </p>
          </fieldset>
        );
      })}
      <fieldset disabled={locked || busy}>
        <legend>Voice AI</legend>
        <label>
          Speech model
          <select
            value={draft.voiceModel}
            onChange={(e) => edit({ ...draft, voiceModel: voiceModel.parse(e.target.value) })}
          >
            <option value="gpt-realtime-2.1-mini">gpt-realtime-2.1-mini · Fast</option>
            <option value="gpt-realtime-2.1">gpt-realtime-2.1 · Full</option>
          </select>
        </label>
        <p>
          Current model · <b>{saved?.voiceModel}</b>
        </p>
        <p>
          Quick interprets with this model. Enhanced uses it to read the translated text. English passes
          through unchanged.
        </p>
        <p>
          Full costs more and may add delay. Check access with a voice preview in Translation settings
          after saving.
        </p>
        <p>English transcription · gpt-live-transcribe</p>
      </fieldset>
      <fieldset disabled={locked || busy}>
        <legend>Church vocabulary</legend>
        <label>
          Enhanced wording
          <select
            value={draft.vocabulary}
            onChange={(e) =>
              edit({ ...draft, vocabulary: modelSettings.shape.vocabulary.parse(e.target.value) })
            }
          >
            <option value="preferred">Prefer saved wording</option>
            <option value="required">Require in AI instructions</option>
            <option value="exact">Exact standalone phrases</option>
          </select>
        </label>
        <p>
          AI instructions allow grammatical changes. Exact mode also substitutes whole phrases locally
          for reviewed entries without context and sermon corrections. Context-specific entries remain
          guidance. Verified Scripture takes priority.
        </p>
      </fieldset>
      <div className="modelActions">
        <button
          type="button"
          className="primary"
          disabled={busy || locked}
          onClick={() => void save(draft)}
        >
          Save settings
        </button>
        <button
          type="button"
          className="lightButton"
          disabled={busy || locked}
          onClick={() => edit({ ...defaults, revision: draft.revision })}
        >
          Restore defaults
        </button>
      </div>
      {notice && <p role="status">{notice}</p>}
      <fieldset disabled={locked || busy}>
        <legend>Test translation</legend>
        <div className="modelRow">
          <label>
            English phrase
            <input
              value={speech}
              maxLength={360}
              onChange={(e) => {
                type(e.target.value);
                report("");
              }}
            />
          </label>
          <label>
            Language
            <select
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
          </label>
        </div>
        <p>
          Uses the settings shown here and saved church vocabulary. Testing can send this text and
          matching terms to OpenAI and incur usage. No audio is sent.
        </p>
        {!ready && <p>Testing needs a saved API key and an available worker.</p>}
        <button
          className="lightButton"
          type="button"
          disabled={!ready || !speech.trim()}
          onClick={() => void sample()}
        >
          Test translation
        </button>
        {result && <p role="status">{result}</p>}
      </fieldset>
    </div>
  );
}
