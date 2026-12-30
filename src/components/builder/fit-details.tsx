"use client";

// The fit's title, description and tags (the form a saved fit is edited with), saving, sharing and publishing
// through the server actions, and the fit string in and out through the engine.
import { useEffect, useState, useTransition, type Dispatch } from "react";
import { publishFitAction, saveFitAction, shareFitAction } from "#/app/actions";
import { DeleteFitButton } from "#/components/fit/controls";
import type { EngineClient } from "#/lib/engine/client";
import { isEditableFit } from "#/lib/engine/open-fit";
import type { OpenFit } from "#/lib/engine/types";
import { MAX_TAGS, normalizeTags } from "#/lib/fits/filters";
import { DESCRIPTION_MAX, REVISION_NOTE_MAX, TITLE_MAX } from "#/lib/fits/limits";
import { STATUS_LABELS, isShared } from "#/lib/fits/visibility";
import { MarkdownEditor } from "#/components/markdown-editor";
import { NotConfigured, Panel, StatusBadge } from "#/components/ui";
import { fitStringProblem } from "#/components/fit/copy-fit-string";
import { saveHandover } from "./save-handover";
import { normalizeFitString } from "./fit-string";
import { publishFlow, saveFlow, type FlowResult, type Navigate, type Problem, type SavedState } from "./save-flow";
import type { BuilderAction, FitMeta } from "./state";

export type BuilderAuth = { enabled: boolean; signedIn: boolean; /** The signed-in pilot, for the page a deleted fit returns to. */ userId?: string | null };
export type { Navigate, SavedState };

export function ProblemNote({ problem, moduleName }: { problem: Problem; moduleName: (index: number) => string | null }) {
  if (!problem) return null;
  return (
    <div className="note note--error" role="alert">
      {problem.message.toUpperCase()}
      {problem.issues && problem.issues.length > 0 && (
        <ul className="issues issues--inline">
          {problem.issues.map((issue, i) => (
            <li key={i}>
              {issue.moduleIndex >= 0 ? `${moduleName(issue.moduleIndex) ?? "MODULE"}: ` : ""}
              {issue.message.toUpperCase()}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Reads a pasted fit string (chat wrapping and spaces dropped) into an open fit, through the engine. */
export function ImportFit({ engine, onImported, onCancel }: { engine: EngineClient; onImported: (fit: OpenFit) => void; onCancel?: () => void }) {
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = () =>
    start(async () => {
      setProblem(null);
      const fitString = normalizeFitString(text);
      if (!fitString) return setProblem("PASTE A FIT STRING FIRST.");
      const result = await engine.importFitString(fitString);
      if (!result.ok) return setProblem(fitStringProblem(result.error, "THAT ISN'T A FIT STRING THE ENGINE CAN READ"));
      if (!isEditableFit(result.value.fit)) return setProblem("THE ENGINE SENT A FIT THE BUILDER CAN'T OPEN.");
      setText("");
      onImported(result.value.fit);
    });
  return (
    <div className="import-fit">
      <label className="field">
        FIT STRING
        <textarea
          className="textarea textarea--code"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder="CFIT1.…"
          spellCheck={false}
          aria-describedby="import-help"
        />
      </label>
      <span id="import-help" className="note">
        COPY FIT IN THE FITTING PANEL IN GAME, OR COPY FIT STRING ON A FIT PAGE. LINE BREAKS FROM CHAT ARE FINE.
      </span>
      <span className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" onClick={submit} disabled={pending}>
          {pending ? "READING" : "IMPORT"}
        </button>
        {onCancel && (
          <button type="button" className="btn btn--quiet" onClick={onCancel}>
            CANCEL
          </button>
        )}
      </span>
      {problem && (
        <span className="note note--error" role="alert">
          {problem}
        </span>
      )}
    </div>
  );
}

/** Saving, sharing and publishing, shared by the builder's bar (the buttons) and FIT DETAILS (the issues, in full). */
export function useSaving({
  fit,
  meta,
  forkedFrom,
  saved,
  dirty,
  onSaved,
  navigate,
  onUntitled,
}: {
  fit: OpenFit | null;
  meta: FitMeta;
  /** The fit this one was copied from; credited by the first save only (saveFitAction ignores it for an edit). */
  forkedFrom: string | null;
  saved: SavedState;
  dirty: boolean;
  /** After a save: the new saved state (and the snapshot that is now clean). */
  onSaved: (saved: SavedState) => void;
  navigate: Navigate;
  /** Every save needs a title: asked for here, before the server refuses, so the field can be shown. */
  onUntitled: () => void;
}) {
  // Put in place by a save of this fit, possibly with its publish still under way (save-handover.ts).
  const [handed] = useState(() => saveHandover.read(saved.fitId));
  // The last outcome and the fit it was about: once the fit is edited it no longer says anything true.
  const [outcome, setOutcome] = useState<{ fit: OpenFit | null; result: FlowResult } | null>(handed?.result ? { fit, result: handed.result } : null);
  const current = outcome && outcome.fit === fit ? outcome.result : null;
  const [untitled, setUntitled] = useState(false);
  const titled = meta.title.trim() !== "";
  const problem: Problem = untitled && !titled ? { message: "Give the fit a title." } : (current?.problem ?? null);
  const notice = current?.notice ?? null;
  const [finishing, setFinishing] = useState(handed !== null && handed.result === null);
  useEffect(() => {
    if (!finishing || !handed) return;
    const take = () => {
      const result = saveHandover.read(handed.fitId)?.result;
      if (!result) return;
      setOutcome({ fit, result });
      setFinishing(false);
    };
    take();
    const stop = saveHandover.subscribe(take);
    // Never left waiting on a flow that was lost.
    const timer = setTimeout(() => setFinishing(false), 15_000);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, [finishing, handed, fit]);
  // "What changed?" belongs to one save of a published fit (its history entry), so it is not part of the
  // fit's meta or its autosaved draft.
  const [note, setNote] = useState("");
  const [running, start] = useTransition();
  const pending = running || finishing;
  const published = saved.status === "published";

  const run = (flow: (steps: Parameters<typeof publishFlow>[0]) => Promise<FlowResult>, publish = publishFitAction) => {
    if (!fit) return;
    setUntitled(!titled);
    if (!titled) return onUntitled();
    const steps = {
      saved,
      dirty,
      save: (fitId: string | null) => saveFitAction(fitId, published ? { ...meta, note } : meta, fit, fitId === null ? forkedFrom : null),
      publish,
      onSaved,
      navigate,
    };
    start(async () => {
      setOutcome(null);
      const result = await flow(steps);
      saveHandover.finish(result);
      setOutcome({ fit, result });
      if (result.problem === null) setNote("");
    });
  };
  return { problem, notice, note, setNote, pending, published, save: () => run(saveFlow), share: () => run(publishFlow, shareFitAction), publish: () => run(publishFlow) };
}

export type Saving = ReturnType<typeof useSaving>;

export function FitDetails({
  meta,
  dispatch,
  auth,
  saved,
  saving,
  moduleName,
  navigate,
}: {
  meta: FitMeta;
  dispatch: Dispatch<BuilderAction>;
  auth: BuilderAuth;
  saved: SavedState;
  saving: Saving;
  moduleName: (index: number) => string | null;
  navigate: Navigate;
}) {
  const [tagText, setTagText] = useState(meta.tags.join(", "));
  const { problem, notice, note, setNote, published } = saving;

  return (
    <Panel title="FIT DETAILS" aside={saved.status ? <StatusBadge status={saved.status} /> : undefined}>
      <label className="field">
        TITLE
        <input className="input" data-fit-title="" value={meta.title} maxLength={TITLE_MAX} onChange={(event) => dispatch({ type: "meta", patch: { title: event.target.value } })} placeholder="NAME THIS FIT" />
      </label>
      <div className="field">
        DESCRIPTION
        <MarkdownEditor
          value={meta.description}
          onChange={(description) => dispatch({ type: "meta", patch: { description } })}
          maxLength={DESCRIPTION_MAX}
          placeholder="HOW TO FLY IT, WHAT IT BEATS"
          label="Description"
          tall
        />
        <span className="note">MARKDOWN. {DESCRIPTION_MAX - meta.description.length} LEFT</span>
      </div>
      <label className="field">
        TAGS
        <input
          className="input"
          value={tagText}
          onChange={(event) => {
            setTagText(event.target.value);
            dispatch({ type: "meta", patch: { tags: normalizeTags([event.target.value]) } });
          }}
          placeholder="PVP, MINING"
        />
        <span className="note">UP TO {MAX_TAGS}, SEPARATED BY COMMAS: LETTERS, DIGITS AND DASHES.</span>
      </label>
      {meta.tags.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Tags">
          {meta.tags.map((tag) => (
            <span key={tag} className="chip">
              {tag.toUpperCase()}
            </span>
          ))}
        </div>
      )}
      {published && (
        <label className="field">
          WHAT CHANGED? (OPTIONAL)
          <input
            className="input"
            value={note}
            maxLength={REVISION_NOTE_MAX}
            onChange={(event) => setNote(event.target.value)}
            placeholder="SHOWN IN THIS FIT'S HISTORY"
          />
          <span className="note">{REVISION_NOTE_MAX - note.length} LEFT</span>
        </label>
      )}
      <div className="details__actions">
        {!auth.enabled ? (
          <NotConfigured />
        ) : !auth.signedIn ? (
          <span className="note">SIGN IN TO SAVE AND PUBLISH. YOUR FIT IS KEPT IN THIS BROWSER MEANWHILE.</span>
        ) : null}
        {auth.enabled && auth.signedIn && auth.userId && saved.fitId !== null && (
          <DeleteFitButton fitId={saved.fitId} then={`/u/${encodeURIComponent(auth.userId)}`} go={(url) => navigate.push(url)} />
        )}
        {saved.status && isShared(saved.status) && <p className="note">CHANGES TO A {STATUS_LABELS[saved.status]} FIT MUST PASS THE ENGINE TO BE SAVED.</p>}
        {notice && (
          <span className="note tone-positive" role="status">
            {notice}
          </span>
        )}
        <ProblemNote problem={problem} moduleName={moduleName} />
      </div>
    </Panel>
  );
}
