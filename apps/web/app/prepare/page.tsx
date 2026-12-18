"use client";
import { useState, useEffect, useRef } from "react";
import {
  ArrowLeft,
  BookOpen,
  BookmarkCheck,
  ChevronRight,
  Plus,
  Search,
  Trash2,
  X,
  Save,
  Languages,
  Check,
  FileText,
  Upload,
  ChevronDown,
  Calendar,
  RotateCcw,
} from "lucide-react";
import { z } from "zod";
import {
  analysisResult,
  mergeReview,
  reviewQueue,
  aiResult,
  standard,
  estimateReview,
  editionName,
} from "../../../../packages/contracts/analysis";
import { LanguageButtons, ReviewPanel } from "./review";
import "./review.css";
import {
  target,
  targetNames,
  editions,
  type Target,
  type Plan,
  type Sermon,
  type Term,
  type Profile,
  type Prep,
  type Edition,
  edition,
  notesLimit,
  plan,
  sermon,
  term,
  profile,
  passageView,
} from "../../../../packages/contracts/worship";
import { StaffGate, useStatus, api, Nav, message, Modal, Flag } from "../shared";
import { base, VoicePicker, ModePicker, usePreparation } from "../interpretation";

import { readDocument } from "./document";
import {
  findReadings,
  documentTitle,
  manuscriptTitle,
  rankReadings,
} from "../../../../packages/contracts/notes";

type Draft = Plan & { id?: string; revision: number };
function empty(preferred = "Auto"): Draft {
  const date = new Date();
  return {
    title: "",
    date: new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10),
    edition: preferred,
    shared: true,
    translations: {},
    outline: "",
    names: "",
    terms: "",
    passages: [],
    revision: 0,
  };
}
function EditionPicker({
  versions,
  value,
  change,
  label,
}: {
  versions: string[];
  value: Edition;
  change: (value: Edition) => void;
  label: string;
}) {
  return (
    <select
      id={label === "English Bible" ? "sourceEdition" : undefined}
      aria-label={label}
      value={value}
      onChange={(e) => change(edition.parse(e.target.value))}
    >
      {["Auto", ...new Set([...versions, value].filter((v) => v !== "Auto"))].map((v) => (
        <option key={v}>{v}</option>
      ))}
    </select>
  );
}
type Notice = { text: string; error?: boolean };
function Feedback({ notice }: { notice: Notice }) {
  return notice.text ? (
    <p role={notice.error ? "alert" : "status"} className={notice.error ? "keyError" : "success"}>
      {!notice.error && <Check />}
      {notice.text}
    </p>
  ) : null;
}
function Sermons({
  admin,
  ready,
  code,
  data,
  update,
  dirty,
}: {
  admin: boolean;
  ready: boolean;
  code: Target;
  data: Prep;
  update: (items: Sermon[], opts?: Partial<Prep>) => void;
  dirty: (b: boolean) => void;
}) {
  const [versions, catalog] = useState(data.versions ?? standard);
  const [preferred, prefer] = useState(data.preferred ?? "Auto");
  const [newVersion, rename] = useState("");
  const [selected, selectTarget] = useState(code);
  const [readingPage, turnPage] = useState(0);
  const pageSize = 20;
  const autoTitle = useRef("");
  const [working, work] = useState("");
  const [prepared, selectPlan] = useState(data.preparedId);
  const [item, set] = useState<Draft>(() => empty(preferred));
  const price = estimateReview(item.outline.trim(), data.reviewModel);
  const preview = item.shared ? selected : code;
  const picker = useRef<HTMLInputElement>(null);
  const [uploading, upload] = useState(false);
  const [drag, hover] = useState(false);
  const [fileName, name] = useState("");
  const [expanded, expand] = useState(false);
  const [options, configure] = useState(false);
  const [showRefs, reveal] = useState(false);
  const wordCount = item.outline.match(/\S+/g)?.length ?? 0;
  const [notice, tell] = useState<Notice>({ text: "" }),
    [busy, lock] = useState(false),
    [remove, ask] = useState(false);
  const [edited, mark] = useState(false);
  const [matches, show] = useState<z.infer<typeof passageView>[]>([]),
    [issue, warn] = useState(false);
  const page = Math.min(readingPage, Math.max(0, Math.ceil(item.passages.length / pageSize) - 1));
  const offset = page * pageSize;
  const visible = item.passages.slice(offset, offset + pageSize);
  const refs = JSON.stringify(visible.map((p) => p.ref));
  useEffect(() => {
    show([]);
    warn(false);
    let active = true;
    if (refs === "[]") return;
    const timer = setTimeout(async () => {
      try {
        const result = passageView
          .array()
          .parse(await api(`${base}/passages?target=${preview}`, JSON.parse(refs)));
        if (active) show(result);
      } catch {
        if (active) warn(true);
      }
    }, 320);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [refs, preview]);
  function edit(change: Partial<Draft>) {
    const next = { ...item, ...change };
    if (change.outline !== undefined && change.outline !== item.outline && item.review) {
      if (
        change.passages === undefined &&
        !window.confirm("Changing the manuscript clears its analysis and wording decisions. Continue?")
      )
        return;
      next.review = undefined;
    }
    set(next);
    mark(true);
    dirty(true);
    tell({ text: "" });
  }
  function open(next: Draft) {
    if (edited && !window.confirm("Discard unsaved sermon changes?")) return;
    set(next);
    turnPage(0);
    autoTitle.current = /^(?:[1-3] )?[A-Za-z ]+ \d+\.\d+(?:[-–]\d+)?$/.test(next.title)
      ? next.title
      : "";
    name("");
    expand(false);
    configure(false);
    reveal(false);
    tell({ text: "" });
    mark(false);
    dirty(false);
  }
  async function importFile(file?: File) {
    if (!file || busy || uploading) return;
    if (
      item.outline.trim() &&
      !window.confirm(
        "Replace the current notes, analysis, wording decisions and readings with this document?",
      )
    )
      return;
    upload(true);
    tell({ text: "" });
    try {
      const outline = await readDocument(file);
      const meta = documentTitle(file.name);
      const found = rankReadings(outline, findReadings(outline, item.edition, versions));
      let passages: Plan["passages"] = [];
      let notice = "";
      if (found.length) {
        try {
          const verified = z
            .boolean()
            .array()
            .parse(
              await api(
                `${base}/passages?target=${preview}&check=${item.shared ? "english" : "mapped"}`,
                found.map((p) => p.ref),
              ),
            );
          passages = found.filter((_, i) => verified[i]);
          if (passages.length < found.length)
            notice = "Some references need review. You can add them under Scripture readings.";
        } catch {
          notice = "Could not check Scripture references. You can add them later.";
        }
      }
      const title =
        item.title.trim() && item.title !== autoTitle.current
          ? item.title
          : manuscriptTitle(outline) || meta.title;
      if (!item.title.trim() || item.title === autoTitle.current) autoTitle.current = title;
      turnPage(0);
      edit({ outline, title, date: meta.date ?? item.date, passages });
      name(file.name);
      expand(false);
      reveal(false);
      if (notice) tell({ text: notice, error: true });
    } catch (e) {
      tell({ error: true, text: message(e) });
    } finally {
      upload(false);
      hover(false);
    }
  }
  function changeEdition(value: string) {
    edit({
      edition: value,
      passages: item.passages.map((p) => (p.edition === item.edition ? { ...p, edition: value } : p)),
    });
  }
  async function versionOptions(body: { add?: string; preferred?: string }) {
    lock(true);
    try {
      const result = z
        .object({ versions: editionName.array(), preferred: edition })
        .parse(await api(`${base}/versions`, body));
      catalog(result.versions);
      prefer(result.preferred);
      update(data.sermons, result);
      if (body.add) {
        changeEdition(
          result.versions.find((v) => v.toLowerCase() === body.add?.toLowerCase()) ?? body.add,
        );
        rename("");
      }
      tell({ text: body.add ? "Version label saved." : "Church default updated." });
    } catch (e) {
      tell({ text: message(e), error: true });
    } finally {
      lock(false);
    }
  }
  async function analyze() {
    if (!item.outline.trim() || busy) return;
    const input = { text: item.outline.trim(), edition: item.edition };
    lock(true);
    work(ready ? "Analyzing with OpenAI…" : "Checking notes locally…");
    tell({ text: "" });
    try {
      const result = analysisResult.parse(await api(`${base}/analyze`, input, "POST", undefined, 30000));
      const review = result.review;
      const old = item.review;
      const queue = reviewQueue(review.findings, old?.findings);
      const deep = ready
        ? aiResult.parse(
            await api(
              `${base}/review`,
              {
                ...input,
                sources: queue.map((f) => f.source),
                confirmed: true,
                reviewModel: data.reviewModel,
                estimate: price,
              },
              "POST",
              undefined,
              100000,
            ),
          )
        : undefined;
      if (deep) {
        review.ai = true;
        review.summary = deep.summary;
        review.outline = deep.outline;
      } else if (old?.ai) {
        review.ai = true;
        review.summary = old.summary;
        review.outline = old.outline;
      }
      review.findings = mergeReview(!deep && old?.ai ? old.findings : queue, result.approved, deep);
      const extras = new Map(item.passages.map((p) => [p.ref.toLowerCase(), p]));
      const passages: Plan["passages"] = result.references.map((ref) => {
        const key = ref.ref.toLowerCase(),
          prior = extras.get(key);
        extras.delete(key);
        return prior && prior.edition !== "Auto" ? { ...ref, edition: prior.edition } : ref;
      });
      passages.push(...extras.values());
      const automatic = !item.title.trim() || item.title === autoTitle.current;
      const title = automatic ? manuscriptTitle(input.text) || deep?.title || item.title : item.title;
      if (automatic) autoTitle.current = title;
      turnPage(0);
      edit({ review, passages, title });
    } catch (e) {
      tell({ text: message(e), error: true });
    } finally {
      lock(false);
      work("");
    }
  }
  async function save(del = false, prepare = false) {
    if (busy || uploading) return;
    const title = (
      item.title.trim() ||
      manuscriptTitle(item.outline) ||
      item.outline.trim().split("\n")[0] ||
      `Sermon · ${item.date}`
    ).slice(0, 70);
    const populated = { ...item, target: item.target ?? code, title, date: item.date || empty().date };
    const { id, revision, ...content } = populated;
    if (
      !del &&
      !item.title.trim() &&
      !item.outline.trim() &&
      !item.passages.length &&
      !item.names.trim() &&
      !item.terms.trim() &&
      !Object.values(item.translations ?? {}).some((t) => t.trim())
    ) {
      tell({ error: true, text: "Choose a document, paste some notes or enter a title." });
      return;
    }
    if (!del && !plan.safeParse(content).success) {
      reveal(true);
      tell({ error: true, text: "Check the date and any manually added references." });
      return;
    }
    if (!del && matches.some((p) => (item.shared ? p.valid === false : !p.mapped))) {
      reveal(true);
      tell({ error: true, text: "Correct or remove the flagged Scripture references." });
      return;
    }
    lock(true);
    try {
      const others = data.sermons.filter((s) => s.id !== id);
      if (del) {
        await api(`${base}/delete`, { id, revision });
        set(empty(preferred));
        if (id === prepared) selectPlan(undefined);
        name("");
        configure(false);
        expand(false);
        reveal(false);
        update(others, id === prepared ? { preparedId: undefined } : {});
        tell({ text: "Sermon deleted." });
      } else {
        const next = sermon.parse(await api(`${base}/sermon`, { ...populated, prepare }));
        set(next);
        update([next, ...others], prepare ? { preparedId: next.id } : {});
        if (prepare) selectPlan(next.id);
        tell({ text: prepare ? "Prepared for all Enhanced languages." : "Sermon saved." });
      }
      mark(false);
      dirty(false);
      ask(false);
    } catch (e) {
      ask(false);
      tell({ error: true, text: message(e) });
    } finally {
      lock(false);
    }
  }
  return (
    <div className="sermonEditor">
      <p className="reviewIntro">
        One English manuscript for Russian, Spanish and Ukrainian. Analysis is optional. Enhanced follows
        the speaker, even when the sermon changes.
      </p>
      {prepared && (
        <div className="reviewActions assigned">
          <strong>Prepared · {data.sermons.find((s) => s.id === prepared)?.title}</strong>
          <a className="link" href="/broadcast/">
            Open studio
          </a>
          <button
            type="button"
            className="link"
            disabled={busy}
            onClick={async () => {
              try {
                await api(`${base}/clear`, {});
                selectPlan(undefined);
                update(data.sermons, { preparedId: undefined });
              } catch (e) {
                tell({ text: message(e), error: true });
              }
            }}
          >
            Clear selection
          </button>
        </div>
      )}
      <div className="prepBar">
        <label>
          <Calendar />
          <select
            aria-label="Saved sermons"
            value={item.id ?? ""}
            disabled={busy || uploading}
            onChange={(e) => open(data.sermons.find((s) => s.id === e.target.value) ?? empty(preferred))}
          >
            <option value="">Open a saved sermon</option>
            {data.sermons.map((s) => (
              <option key={s.id} value={s.id}>
                {s.date} · {s.title} {s.shared ? "· All languages" : ""}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="lightButton"
          disabled={busy || uploading}
          onClick={() => open(empty(preferred))}
        >
          <Plus />
          New sermon
        </button>
      </div>
      {!item.shared && (
        <div className="reviewActions">
          <p>Saved for {targetNames[code]} only.</p>
          <button
            type="button"
            className="link"
            onClick={() =>
              edit({
                id: undefined,
                revision: 0,
                shared: true,
                translations: { [code]: item.terms },
                terms: "",
              })
            }
          >
            Make a shared copy
          </button>
        </div>
      )}
      <fieldset className="panel prepFields notesForm" disabled={busy || uploading}>
        <div className="panelHead">
          <span className="tile">
            <FileText />
          </span>
          <h2>Sermon notes</h2>
        </div>
        <input
          ref={picker}
          type="file"
          hidden
          aria-label="Sermon document"
          accept=".docx,.pdf,.odt,.txt,.md"
          onChange={(e) => {
            void importFile(e.currentTarget.files?.[0]);
            e.currentTarget.value = "";
          }}
        />
        <button
          type="button"
          className={`docPick ${drag ? "dragging" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            hover(true);
          }}
          onDragLeave={() => hover(false)}
          onDrop={(e) => {
            e.preventDefault();
            hover(false);
            void importFile(e.dataTransfer.files[0]);
          }}
          onClick={() => picker.current?.click()}
        >
          <Upload />
          <strong>
            {uploading
              ? "Reading document…"
              : fileName || (wordCount ? "Replace sermon document" : "Choose a sermon document")}
          </strong>
          <span>
            {wordCount
              ? `${wordCount.toLocaleString()} words · ${item.passages.length} Scripture readings · Click to replace`
              : "Drop a DOCX, PDF, ODT, TXT or Markdown file here · Up to 15 MB"}
          </span>
        </button>
        <small>
          Enhanced uses relevant excerpts as the speaker talks. The original file stays in your browser.
          Leave out private notes.
        </small>
        <label>
          Sermon title (optional)
          <input
            value={item.title}
            maxLength={70}
            placeholder="Detected from the manuscript"
            onChange={(e) => {
              autoTitle.current = "";
              edit({ title: e.target.value });
            }}
          />
        </label>
        <details open={expanded} onToggle={(e) => expand(e.currentTarget.open)}>
          <summary>
            <FileText />
            {wordCount ? "Review or edit text" : "Paste text instead"}
            <ChevronDown />
          </summary>
          <label>
            Notes
            <textarea
              rows={9}
              maxLength={notesLimit}
              value={item.outline}
              placeholder="Paste the sermon or just the main points…"
              onPaste={(e) => {
                if (item.outline || item.passages.length || !item.shared) return;
                const outline = e.clipboardData.getData("text/plain").slice(0, notesLimit);
                if (!outline) return;
                e.preventDefault();
                const title = item.title || manuscriptTitle(outline) || "";
                if (!item.title) autoTitle.current = title;
                edit({
                  outline,
                  title,
                  passages: rankReadings(outline, findReadings(outline, item.edition, versions)),
                });
              }}
              onChange={(e) => {
                name("");
                edit({ outline: e.target.value });
              }}
            />
          </label>
          <small>{item.outline.length.toLocaleString()} / 120,000 characters</small>
          {!!wordCount && (
            <button
              className="link"
              type="button"
              onClick={() => {
                const found = findReadings(item.outline, item.edition, versions);
                const all = [
                  ...item.passages,
                  ...found.filter(
                    (f) => !item.passages.some((p) => p.ref.toLowerCase() === f.ref.toLowerCase()),
                  ),
                ];
                if (all.length > item.passages.length) {
                  turnPage(0);
                  edit({ passages: rankReadings(item.outline, all) });
                  reveal(true);
                } else tell({ text: "No new references found." });
              }}
            >
              Find Scripture references
            </button>
          )}
        </details>
        <div className="reviewActions analysisBar">
          <button
            type="button"
            className="primary"
            disabled={!item.outline.trim()}
            onClick={() => void analyze()}
          >
            Analyze sermon
          </button>
          <small role="status">
            {working ||
              (ready
                ? "Uses OpenAI for the full manuscript and all three languages. Remove private details before analyzing."
                : "Local checks only. AI wording needs a saved key and an idle studio.")}
          </small>
        </div>
        {item.review && (
          <ReviewPanel
            admin={admin}
            shared={!!item.shared}
            value={item.review}
            update={(review) => edit({ review })}
            code={preview}
            choose={selectTarget}
            text={item.outline}
            names={item.names}
            changeNames={(names) => edit({ names })}
          />
        )}
        <details open={options} onToggle={(e) => configure(e.currentTarget.open)}>
          <summary>
            <Calendar />
            Service details
            <span>
              {item.date} · {item.edition}
            </span>
            <ChevronDown />
          </summary>
          <div className="twoFields">
            <label>
              Service date
              <input type="date" value={item.date} onChange={(e) => edit({ date: e.target.value })} />
            </label>
            <label htmlFor="sourceEdition">
              English Bible
              <EditionPicker
                versions={versions}
                label="English Bible"
                value={item.edition}
                change={changeEdition}
              />
            </label>
          </div>
          <small>
            Auto uses labeled passages and distinctive indexed quotations during analysis. Unknown
            versions stay on Auto. Installed English text: {data.installed?.join(", ") || "WEB"}. Other
            labels provide context only.
          </small>
          {admin && (
            <div className="versionTools">
              <label>
                Add Bible version
                <input
                  maxLength={48}
                  value={newVersion}
                  placeholder="Version name or abbreviation"
                  onChange={(e) => rename(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="lightButton"
                disabled={!editionName.safeParse(newVersion).success}
                onClick={() => void versionOptions({ add: newVersion.trim() })}
              >
                Add version
              </button>
              <button
                type="button"
                className="link"
                disabled={preferred === item.edition}
                onClick={() => void versionOptions({ preferred: item.edition })}
              >
                Use {item.edition} for new sermons
              </button>
              <small>Church default · {preferred}</small>
            </div>
          )}
          <label>
            Names and places
            <input
              maxLength={650}
              value={item.names}
              placeholder="Separate names with commas"
              onChange={(e) => edit({ names: e.target.value })}
            />
          </label>
          {item.shared && <LanguageButtons value={preview} choose={selectTarget} />}
          <label>
            Terms for this service · {targetNames[preview]}
            <textarea
              rows={3}
              maxLength={1200}
              value={item.shared ? (item.translations?.[preview] ?? "") : item.terms}
              placeholder={`English phrase → ${targetNames[preview]} wording`}
              onChange={(e) =>
                edit(
                  item.shared
                    ? { translations: { ...item.translations, [preview]: e.target.value } }
                    : { terms: e.target.value },
                )
              }
            />
          </label>
        </details>
        <details open={showRefs} onToggle={(e) => reveal(e.currentTarget.open)}>
          <summary>
            <BookOpen />
            Scripture readings
            <span>
              {item.passages.length} · {targetNames[preview]}
            </span>
            <ChevronDown />
          </summary>
          {item.shared && <LanguageButtons value={preview} choose={selectTarget} />}
          <div className="synodal">
            <Flag code={preview} />
            <strong>{editions[preview]}</strong>
          </div>
          <p>
            Main readings come first, followed by recognized quotations and repeated references. Other
            readings follow manuscript order. Enhanced follows the speaker.
          </p>
          {!item.passages.length && (
            <div className="emptyReading">
              <BookOpen />
              <strong>No passages yet</strong>
              <p>
                Add a reference such as Psalm 23 or John 3:16–18. You can change the English edition for
                each reading.
              </p>
            </div>
          )}
          {item.passages.length > pageSize && (
            <nav className="readingIndex" aria-label="All readings">
              {item.passages.map((p, i) => (
                <button
                  type="button"
                  key={i}
                  title={p.priority}
                  onClick={() => {
                    turnPage(Math.floor(i / pageSize));
                    requestAnimationFrame(() =>
                      document.getElementById(`reading-${i}`)?.scrollIntoView({ block: "start" }),
                    );
                  }}
                >
                  {p.ref || "New reading"}
                </button>
              ))}
            </nav>
          )}
          {item.passages.length > pageSize && (
            <div className="reviewActions">
              <button
                type="button"
                className="lightButton"
                disabled={!page}
                onClick={() => turnPage(page - 1)}
              >
                Previous readings
              </button>
              <strong>
                {offset + 1}–{offset + visible.length} of {item.passages.length}
              </strong>
              <button
                type="button"
                className="lightButton"
                disabled={offset + visible.length >= item.passages.length}
                onClick={() => turnPage(page + 1)}
              >
                Next readings
              </button>
            </div>
          )}
          {visible.map((p, index) => {
            const i = offset + index;
            const result = matches[index];
            const change = (patch: Partial<typeof p>) =>
              edit({ passages: item.passages.map((a, k) => (i === k ? { ...a, ...patch } : a)) });
            return (
              <div key={i} className="reading" id={`reading-${i}`}>
                <div className="between">
                  <strong>
                    Reading {i + 1}
                    {p.priority ? ` · ${p.priority}` : ""}
                  </strong>
                  <button
                    type="button"
                    className="icon"
                    aria-label={`Remove reading ${i + 1}`}
                    onClick={() => edit({ passages: item.passages.filter((_, k) => k !== i) })}
                  >
                    <X />
                  </button>
                </div>
                <div className="refFields">
                  <input
                    aria-label={`Reference ${i + 1}`}
                    maxLength={90}
                    value={p.ref}
                    onChange={(e) => change({ ref: e.target.value, priority: undefined })}
                    placeholder="John 3:16"
                  />
                  <EditionPicker
                    versions={versions}
                    label={`Edition ${i + 1}`}
                    value={p.edition}
                    change={(edition) => change({ edition })}
                  />
                </div>
                {p.ref &&
                  (!result ? (
                    <small>
                      {issue ? "Lookup unavailable. Check your connection." : "Looking up passage…"}
                    </small>
                  ) : result.mapped ? (
                    <div className="versePreview" lang={preview}>
                      <strong>{result.reference}</strong>
                      {/\d[abc]\b/i.test(p.ref) && (
                        <small>
                          Full verses shown for context. Enhanced follows only the words read.
                        </small>
                      )}
                      <p>{result.text}</p>
                    </div>
                  ) : (
                    <small className="keyError">
                      {result.valid === false
                        ? "Check this reference before saving."
                        : "The exact verses could not be matched. Enhanced will translate the spoken words."}
                    </small>
                  ))}
              </div>
            );
          })}
          <button
            type="button"
            className="lightButton full"
            onClick={() => {
              turnPage(Math.floor(item.passages.length / pageSize));
              edit({ passages: [...item.passages, { ref: "", edition: item.edition }] });
            }}
          >
            <Plus />
            Add passage
          </button>
        </details>
      </fieldset>
      <div className="panel prepSave">
        {item.id && (
          <button
            type="button"
            className="link removeKey"
            disabled={busy || uploading}
            onClick={() => ask(true)}
          >
            <Trash2 />
            Delete sermon
          </button>
        )}
        <Feedback notice={notice} />
        <button
          type="button"
          className={item.shared ? "lightButton" : "primary"}
          disabled={busy || uploading || !edited}
          onClick={() => save()}
        >
          <Save />
          Save sermon
        </button>
        {item.shared && (
          <button
            type="button"
            className="primary"
            disabled={busy || uploading || (!edited && item.id === prepared && !!item.id)}
            onClick={() => void save(false, true)}
          >
            Save and prepare for broadcast
          </button>
        )}
      </div>
      {remove && (
        <Modal title="Delete this sermon?" close={() => ask(false)}>
          <p>The saved notes and passages for {item.title} will be removed.</p>
          <button type="button" className="danger mt-5" disabled={busy} onClick={() => save(true)}>
            Delete permanently
          </button>
        </Modal>
      )}
    </div>
  );
}
const blank: Term = {
  source: "",
  russian: "",
  aliases: "",
  context: "",
  pronunciation: "",
  enabled: true,
  reviewed: false,
};
function LanguageProfile({
  code,
  value,
  ready,
  update,
  dirty,
}: {
  code: Target;
  value: Profile;
  ready: boolean;
  update: (p: Profile) => void;
  dirty: (v: boolean) => void;
}) {
  const [prefs, set] = useState(value),
    [query, search] = useState(""),
    [page, move] = useState(0);
  const [editing, choose] = useState<number>(),
    [draft, write] = useState<Term>(blank),
    [error, fail] = useState("");
  const [notice, tell] = useState<Notice>({ text: "" }),
    [busy, lock] = useState(false),
    [reset, confirm] = useState(false);
  const terms = prefs.terms
    .map((t, i) => ({ t, i }))
    .filter(({ t }) =>
      [t.source, t.russian, t.aliases, t.context]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    );
  const perPage = 8;
  const pages = Math.max(1, Math.ceil(terms.length / perPage)),
    offset = Math.min(page, pages - 1);
  function edit(next: Partial<Profile>) {
    set({ ...prefs, ...next });
    dirty(true);
    tell({ text: "" });
  }
  function open(i: number) {
    write(prefs.terms[i] ?? blank);
    choose(i);
    fail("");
  }
  async function save(next = prefs) {
    lock(true);
    fail("");
    try {
      const saved = profile.parse(await api(`/admin/languages/${code}`, next));
      set(saved);
      update(saved);
      dirty(false);
      choose(undefined);
      tell({ text: "Language settings saved for future broadcasts." });
    } catch (e) {
      if (editing !== undefined) fail(message(e));
      else tell({ text: message(e), error: true });
    } finally {
      lock(false);
    }
  }
  async function restore() {
    lock(true);
    try {
      const initial = profile.parse(await api(`/admin/languages/${code}/defaults`));
      const existing = new Set(prefs.terms.map((t) => t.source.toLowerCase()));
      const restored = [
        ...prefs.terms,
        ...initial.terms.filter((t) => !existing.has(t.source.toLowerCase())),
      ];
      if (restored.length > 700)
        throw Error(
          "Restoring all starter terms would exceed the limit of 700. Remove unused terms and try again.",
        );
      await save({ ...prefs, terms: restored });
      confirm(false);
    } catch (e) {
      tell({ text: message(e), error: true });
      confirm(false);
    } finally {
      lock(false);
    }
  }
  function apply(remove = false) {
    if (editing === undefined) return;
    const terms = [...prefs.terms];
    if (remove) terms.splice(editing, 1);
    else {
      const result = term.safeParse(draft);
      if (!result.success) {
        fail("An English term and a translation are required.");
        return;
      }
      if (
        terms.some(
          (t, i) => i !== editing && t.source.toLowerCase() === result.data.source.toLowerCase(),
        )
      ) {
        fail("That term already exists. Edit its context instead.");
        return;
      }
      if (editing < 0) terms.unshift(result.data);
      else terms[editing] = result.data;
    }
    void save({ ...prefs, terms });
  }
  return (
    <>
      <div className="grid2 prepFields">
        <section className="panel">
          <div className="panelHead">
            <span className="tile">
              <Languages />
            </span>
            <h2>{targetNames[code]} translation</h2>
          </div>
          <ModePicker value={prefs.mode} change={(mode) => edit({ mode })} />
          <p>Default mode for new broadcasts. The studio remembers subsequent selections.</p>
          <VoicePicker
            code={code}
            value={prefs.voice}
            change={(voice) => edit({ voice })}
            ready={ready}
          />
          <small>
            The selected voice narrates both sermons and Scripture in Enhanced. A preview sends one fixed
            sample to OpenAI.
          </small>
        </section>
        <section className="panel">
          <div className="panelHead">
            <span className="tile">
              <BookOpen />
            </span>
            <h2>Bible edition</h2>
          </div>
          <div className="synodal">
            <Flag code={code} />
            <strong>{prefs.bible}</strong>
            <BookmarkCheck />
          </div>
          <p>
            Enhanced uses this edition for verified readings. Quick uses a fixed male voice without the
            language profile.
          </p>
          <button type="button" className="primary" disabled={busy} onClick={() => save()}>
            <Save />
            Save {targetNames[code]} settings
          </button>
        </section>
      </div>
      <Feedback notice={notice} />
      <section className="panel vocabulary">
        <div className="between">
          <div>
            <h2>Church vocabulary</h2>
            <p>
              {prefs.terms.length} terms · {prefs.terms.filter((t) => t.reviewed).length} reviewed
            </p>
          </div>
          <button
            type="button"
            className="primary"
            disabled={busy || prefs.terms.length >= 700}
            onClick={() => open(-1)}
          >
            <Plus />
            Add term
          </button>
        </div>
        <p>
          Starter terms reflect {targetNames[code]}-speaking Baptist usage. Review preferred wording with
          your congregation. Editing a term saves the current profile.
        </p>
        <div className="prepBar">
          <label>
            <Search />
            <input
              type="search"
              aria-label="Search vocabulary"
              placeholder={`Search English or ${targetNames[code]}`}
              value={query}
              onChange={(e) => {
                search(e.target.value);
                move(0);
              }}
            />
          </label>
          <button type="button" className="link" onClick={() => confirm(true)}>
            <RotateCcw />
            Restore missing terms
          </button>
        </div>
        {terms.slice(offset * perPage, (offset + 1) * perPage).map(({ t, i }) => (
          <button key={t.source} type="button" className="termRow" onClick={() => open(i)}>
            <strong>{t.source}</strong>
            <span lang={code}>{t.russian}</span>
            <small>{!t.enabled ? "Disabled" : t.reviewed ? "Reviewed" : "Draft"}</small>
            <ChevronRight />
          </button>
        ))}
        {!terms.length && <p>No matching terms. Try a shorter search or add a new term.</p>}
        <div className="between">
          <button
            type="button"
            className="lightButton"
            disabled={offset === 0}
            onClick={() => move(offset - 1)}
          >
            Previous
          </button>
          <span>
            {offset + 1} / {pages}
          </span>
          <button
            type="button"
            className="lightButton"
            disabled={offset + 1 >= pages}
            onClick={() => move(offset + 1)}
          >
            Next
          </button>
        </div>
      </section>
      {editing !== undefined && (
        <Modal
          title={editing < 0 ? "Add vocabulary" : "Edit vocabulary"}
          close={() => choose(undefined)}
        >
          <div className="entryFields">
            {(["source", "russian", "aliases", "context", "pronunciation"] as const).map((key, i) => (
              <label key={key}>
                {
                  [
                    "English phrase",
                    `Preferred ${targetNames[code]}`,
                    "Other English forms, comma separated",
                    "Context and alternatives",
                    "Pronunciation hint",
                  ][i]
                }
                <input
                  maxLength={[100, 140, 200, 220, 100][i]}
                  value={draft[key]}
                  onChange={(e) => write({ ...draft, [key]: e.target.value })}
                />
              </label>
            ))}
            <label className="check">
              <input
                type="checkbox"
                checked={draft.enabled}
                onChange={(e) => write({ ...draft, enabled: e.target.checked })}
              />
              Use in Enhanced
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={draft.reviewed}
                onChange={(e) => write({ ...draft, reviewed: e.target.checked })}
              />
              Reviewed by church
            </label>
            {error && (
              <p role="alert" className="keyError">
                {error}
              </p>
            )}
            <div className="between">
              {editing >= 0 && (
                <button
                  type="button"
                  className="link removeKey"
                  disabled={busy}
                  onClick={() => {
                    if (window.confirm("Remove this glossary entry?")) apply(true);
                  }}
                >
                  Remove term
                </button>
              )}
              <button type="button" className="primary" disabled={busy} onClick={() => apply()}>
                Save term
              </button>
            </div>
          </div>
        </Modal>
      )}
      {reset && (
        <Modal title="Restore missing terms?" close={() => confirm(false)}>
          <p>Restore missing starter terms and save your current settings. Your edits will be kept.</p>
          <button type="button" className="primary mt-4" disabled={busy} onClick={restore}>
            Restore missing
          </button>
        </Modal>
      )}
    </>
  );
}
export default function Prepare() {
  const state = useStatus(true),
    v = state.data,
    staff = v?.staff;
  const [language, setLanguage] = useState<Target>();
  const code = language ?? "ru";
  const { data, load, error, set } = usePreparation(
    !!language && !!staff && v?.provider === "openai",
    false,
    code,
  );
  const [tab, select] = useState("sermon");
  const modified = useRef(false);
  const dirty = (b: boolean) => {
    modified.current = b;
  };
  useEffect(() => {
    setLanguage(target.catch("ru").parse(new URLSearchParams(location.search).get("target")));
    select(new URLSearchParams(location.search).get("tab") === "russian" ? "russian" : "sermon");
    function leave(e: BeforeUnloadEvent) {
      if (modified.current) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener("beforeunload", leave);
    return () => window.removeEventListener("beforeunload", leave);
  }, []);
  if (!staff || !v || state.loggedOut) return <StaffGate state={state} />;
  const settingsOpen = tab === "russian" && staff.admin;
  function switchTab(next: string) {
    if (next === tab) return;
    if (modified.current && !window.confirm("Discard unsaved changes?")) return;
    dirty(false);
    select(next);
    if (next === "russian") void load();
    window.history.replaceState(null, "", `/prepare/?tab=${next}&target=${code}`);
  }
  return (
    <>
      <Nav v={v} admin={settingsOpen} />
      <main className="studio preparePage">
        <div className="between titleRow">
          <h1>{settingsOpen ? "Language settings" : "Sermon preparation"}</h1>
          <a className="link" href="/broadcast/">
            <ArrowLeft />
            Studio
          </a>
        </div>
        {!settingsOpen && <small>Preview language and older saved sermons</small>}
        <div className="prepTabs">
          {target.options.map((c) => (
            <a
              className="link"
              key={c}
              aria-current={c === code ? "page" : undefined}
              href={`/prepare/?target=${c}&tab=${tab}`}
            >
              <Flag code={c} />
              {targetNames[c]}
              {c === code && <Check />}
            </a>
          ))}
        </div>
        {staff.admin && (
          <div className="prepTabs">
            <button type="button" aria-pressed={!settingsOpen} onClick={() => switchTab("sermon")}>
              <BookOpen />
              Sermons
            </button>
            <button type="button" aria-pressed={settingsOpen} onClick={() => switchTab("russian")}>
              <Flag code={code} />
              Language settings
            </button>
          </div>
        )}
        {data ? (
          settingsOpen ? (
            <LanguageProfile
              code={code}
              value={data.profile}
              ready={
                staff.keyState === "saved" && v.worker && (v.state === "idle" || v.state === "ended")
              }
              update={(p) => set({ ...data, profile: p })}
              dirty={dirty}
            />
          ) : (
            <Sermons
              admin={!!staff.admin}
              ready={
                staff.keyState === "saved" && v.worker && (v.state === "idle" || v.state === "ended")
              }
              code={code}
              data={data}
              update={(sermons, opts) => set({ ...data, ...opts, sermons })}
              dirty={dirty}
            />
          )
        ) : error ? (
          <p role="alert">
            {error}{" "}
            <button type="button" className="link" onClick={load}>
              Retry
            </button>
          </p>
        ) : (
          <p>Loading…</p>
        )}
      </main>
    </>
  );
}
