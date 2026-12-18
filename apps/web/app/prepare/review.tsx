"use client";
import { useState } from "react";
import { ChevronDown, Languages, BookOpen, Check } from "lucide-react";
import type { Review, Finding } from "../../../../packages/contracts/analysis";
import { target, targetNames, type Target, prep, profile } from "../../../../packages/contracts/worship";
import { api, message, Flag } from "../shared";
import { base } from "../interpretation";

export function LanguageButtons({ value, choose }: { value: Target; choose: (code: Target) => void }) {
  return (
    <div className="reviewLanguages">
      {target.options.map((code) => (
        <button key={code} type="button" aria-pressed={value === code} onClick={() => choose(code)}>
          <Flag code={code} />
          {targetNames[code]}
        </button>
      ))}
    </div>
  );
}

export function ReviewPanel({
  value,
  update,
  admin,
  code,
  choose,
  text,
  names,
  changeNames,
  shared,
}: {
  value: Review;
  update: (v: Review) => void;
  admin: boolean;
  code: Target;
  choose: (c: Target) => void;
  text: string;
  names: string;
  changeNames: (v: string) => void;
  shared: boolean;
}) {
  const [status, tell] = useState("");
  const [busy, lock] = useState(false);
  function patch(index: number, f: Finding) {
    update({ ...value, findings: value.findings.map((x, i) => (i === index ? f : x)) });
  }
  const visible = value.findings.filter((f) => !f.covered?.includes(code));
  const pending = visible.filter((f) => !f.decision?.[code]).length;
  async function promote(f: Finding) {
    if (
      !window.confirm(
        `Save “${f.source} → ${f.wording[code]}” for future ${targetNames[code]} services? This updates the church glossary.`,
      )
    )
      return;
    lock(true);
    tell("");
    try {
      const { profile: p } = prep.parse(await api(`${base}?target=${code}`));
      const existing = p.terms.find((t) => t.source.toLowerCase() === f.source.toLowerCase());
      if (
        existing &&
        !window.confirm(
          `Replace the existing wording “${existing.russian}” for “${existing.source}”? Its context and pronunciation will be retained.`,
        )
      )
        return;
      const entry = {
        source: f.source,
        context: "",
        aliases: "",
        pronunciation: "",
        ...existing,
        enabled: true,
        reviewed: true,
        russian: f.wording[code],
      };
      const terms = existing ? p.terms.map((t) => (t === existing ? entry : t)) : [...p.terms, entry];
      profile.parse(await api(`/admin/languages/${code}`, { ...p, terms }));
      tell(`Saved “${f.source}” in the ${targetNames[code]} glossary.`);
    } catch (e) {
      tell(message(e));
    } finally {
      lock(false);
    }
  }
  return (
    <div className="reviewPanel">
      <strong>
        {pending} {pending === 1 ? "suggestion" : "suggestions"} to review in {targetNames[code]}
      </strong>
      <small>
        {value.known.length} terms already match church vocabulary across the three languages. These
        matches require no action.
      </small>
      {value.warnings.map((w) => (
        <p key={w}>{w}</p>
      ))}
      <details>
        <summary>
          <Languages />
          Suggested review
          <span>
            {pending} · {targetNames[code]}
          </span>
          <ChevronDown />
        </summary>
        {shared && <LanguageButtons value={code} choose={choose} />}
        <small>
          Accept saves wording for this sermon when you save the draft. Admin can save it to the church
          glossary for future sermons.
        </small>
        {visible.length === 0 && <p>No phrases flagged.</p>}
        {value.findings.map((f, i) => {
          if (f.covered?.includes(code)) return null;
          const index = text.toLowerCase().indexOf(f.source.toLowerCase());
          const decision = f.decision?.[code];
          const decide = (next?: "accepted" | "ignored") =>
            patch(i, { ...f, decision: { ...f.decision, [code]: next } });
          const entry = f.wording[code];
          const nameAdded = names
            .split(/[,\n]/)
            .some((n) => n.trim().toLowerCase() === f.source.toLowerCase());
          return (
            <article key={`${f.source}-${i}`} className="finding">
              <strong>
                {f.source} · {f.kind}
              </strong>
              {index >= 0 && (
                <blockquote>
                  {index > 65 ? "…" : ""}
                  {text.slice(Math.max(0, index - 65), index)}
                  <mark>{text.slice(index, index + f.source.length)}</mark>
                  {text.slice(index + f.source.length, index + f.source.length + 80)}
                  {index + f.source.length + 80 < text.length ? "…" : ""}
                </blockquote>
              )}
              <p>{f.reason}</p>
              {decision === "ignored" ? (
                <button type="button" className="link" onClick={() => decide()}>
                  Ignored · Undo
                </button>
              ) : (
                <>
                  <label>
                    {targetNames[code]} wording
                    <input
                      value={entry}
                      maxLength={140}
                      placeholder="Enter a preferred translation"
                      onChange={(e) =>
                        patch(i, {
                          ...f,
                          wording: { ...f.wording, [code]: e.target.value },
                          decision: { ...f.decision, [code]: undefined },
                        })
                      }
                    />
                  </label>
                  <div className="reviewActions">
                    <button
                      type="button"
                      className={decision === "accepted" ? "lightButton" : "primary"}
                      disabled={!entry.trim() || /→|->/.test(entry)}
                      onClick={() => decide(decision === "accepted" ? undefined : "accepted")}
                    >
                      {decision === "accepted" ? (
                        <>
                          <Check />
                          Accepted · Undo
                        </>
                      ) : (
                        "Accept"
                      )}
                    </button>
                    <button type="button" className="lightButton" onClick={() => decide("ignored")}>
                      Ignore
                    </button>
                    {f.kind === "Name" && !nameAdded && (
                      <button
                        className="link"
                        type="button"
                        disabled={names.length + f.source.length + 2 > 650}
                        onClick={() => changeNames([names, f.source].filter(Boolean).join(", "))}
                      >
                        Add to names
                      </button>
                    )}
                    {admin && decision === "accepted" && (
                      <button
                        type="button"
                        className="link"
                        disabled={busy}
                        onClick={() => void promote(f)}
                      >
                        Save to church glossary
                      </button>
                    )}
                  </div>
                </>
              )}
            </article>
          );
        })}
        {status && <p role="status">{status}</p>}
      </details>
      <details>
        <summary>
          <BookOpen />
          {value.ai ? "Summary and outline" : "Opening and headings"}
          <ChevronDown />
        </summary>
        <label>
          Context for Enhanced
          <textarea
            rows={4}
            maxLength={900}
            value={value.summary}
            onChange={(e) => update({ ...value, summary: e.target.value })}
          />
        </label>
        {value.outline.map((s, i) => (
          <p key={`${i}-${s}`}>{s}</p>
        ))}
      </details>
      <details>
        <summary>
          Matched vocabulary<span>{value.known.length}</span>
          <ChevronDown />
        </summary>
        <p>{value.known.join(" · ") || "No matches"}</p>
      </details>
    </div>
  );
}
