// Fit workflows that need both the database and the engine: saving, publishing, sharing by link, re-evaluating.
// The engine decides validity, stats and rating; the database stores what it said. Nothing here
// authenticates: every function takes the acting user's id as a parameter and trusts it. Callers (the
// server actions of Task 5) must pass the id of the authenticated session user, never one from the request.

import { ENGINE_FAILED_MESSAGE, type EngineClient, type EngineError, type EngineResult } from "../engine/client.ts";
import { currentFit, isLegacyFit, type StoredFit } from "../engine/legacy-fit.ts";
import type { Catalog, EvaluationIssue, EvaluationResponse, ModifierGroup, OpenFit } from "../engine/types.ts";
import {
  FitDataError,
  createFit,
  getFit,
  getFitForEvaluation,
  publishFit,
  recordEvaluation,
  unlistFit,
  updateFit,
  type EvaluationInput,
  type FitDataErrorCode,
  type FitDetail,
} from "./queries.ts";
import type { Db } from "./db.ts";
import { isShared } from "./visibility.ts";

export type FitServiceDeps = {
  db: Db;
  /** Only evaluate is used. */
  engine: Pick<EngineClient, "evaluate">;
  /** The engine's catalog: asked for only to convert a stored fit from before the Atlas (legacy-fit.ts). */
  catalog: () => Promise<EngineResult<Catalog>>;
};

/**
 * The engine's verdict on a stored fit, converted first if it is from before the Atlas. The conversion moves
 * rolls to what the catalog allows, so without the catalog, or with one of another build than the engine that
 * answered, there is no verdict: calling the fit invalid would be our mistake, not the author's.
 */
async function evaluateStored({ engine, catalog }: Pick<FitServiceDeps, "engine" | "catalog">, fit: StoredFit): Promise<EngineResult<EvaluationResponse>> {
  if (!isLegacyFit(fit)) return engine.evaluate(fit);
  const loaded = await catalog();
  // A refused catalog says nothing about the fit, so only "wait" is passed on as it is.
  if (!loaded.ok) return loaded.error.kind === "rateLimited" ? loaded : { ok: false, error: { kind: "unavailable", message: `catalog: ${loaded.error.message}` } };
  const result = await engine.evaluate(currentFit(fit, loaded.value).fit);
  if (result.ok && result.value.buildSha !== loaded.value.buildSha) return { ok: false, error: { kind: "unavailable", message: "the engine changed builds while an old fit was converted" } };
  return result;
}

/**
 * What is stored in a fit's evaluation `stats` column: everything the engine computed except the verdict,
 * hull specs and modifier groups included, so a fit page draws them with the engine down. A row stored
 * before the engine sent `sections` or `modifierGroups`, or its sources' `parts`, lacks the key; the
 * re-evaluation job asks again for those (queries.ts fitsNeedingEvaluation). `modifierGroups` is null, and a
 * source's `parts` empty, when the engine didn't send them, so the job doesn't ask an engine that can't
 * answer over and over; the page then lists `stats`, or the source without its lines.
 */
export type StoredStats = Pick<EvaluationResponse, "stats" | "conduits" | "regaliaSets" | "sections"> & {
  modifierGroups: ModifierGroup[] | null;
};

/** A modifier group with `parts` on every source: empty where the engine sent none. */
function withParts(group: ModifierGroup): ModifierGroup {
  return {
    ...group,
    rows: group.rows.map((row) => ({
      ...row,
      sources: row.sources.map((source) => ({ ...source, parts: Array.isArray(source.parts) ? source.parts : [] })),
    })),
  };
}

/** The engine's answer as the database stores it. A fit that fails has no rating. */
export function toEvaluationInput(response: EvaluationResponse): EvaluationInput {
  const stats: StoredStats = {
    stats: response.stats,
    conduits: response.conduits,
    regaliaSets: response.regaliaSets,
    sections: Array.isArray(response.sections) ? response.sections : [],
    modifierGroups: Array.isArray(response.modifierGroups) ? response.modifierGroups.map(withParts) : null,
  };
  return {
    buildSha: response.buildSha,
    valid: response.valid,
    rating: response.valid ? response.rating : null,
    stats,
    issues: response.issues,
  };
}

export const ENGINE_DOWN_MESSAGE =
  "The engine can't be reached right now, so this fit can't be checked. Your draft is saved; try again in a moment.";

export { ENGINE_FAILED_MESSAGE };

/** A refusal the page can show. `message` is safe for the user. */
export type Refusal =
  | { reason: FitDataErrorCode; message: string }
  /** The engine couldn't answer (down, slow, rate limited, or refused the input). */
  | { reason: "engine"; message: string; engineError: EngineError }
  /** The engine answered and the fit is not legal. */
  | { reason: "invalid_fit"; message: string; issues: EvaluationIssue[] };

export type SaveDraftResult =
  | {
      ok: true;
      fit: FitDetail;
      /** "stored": the engine's verdict was saved with the fit. "skipped": no new content, or the engine didn't answer. */
      evaluation: "stored" | "skipped";
      /** Why the evaluation was skipped, when the engine failed. The draft is saved regardless. */
      engineError: EngineError | null;
    }
  | ({ ok: false } & Refusal);

export type SaveDraftInput = {
  /** The authenticated user. */
  authorUserId: string;
  /** The session's name: only creates the author's pilot row when it is missing; never stored on the fit. */
  authorName: string;
  /** Absent: create a new draft. Present: edit this fit (which must be the author's). */
  fitId?: string;
  title: string;
  description?: string;
  tags?: readonly string[];
  /** The hull is `fit.hull.def`. Absent on an edit: only the title, description and tags change. */
  fit?: OpenFit;
  /** The build the author's catalog came from; used for a new draft when the engine can't be asked. */
  buildSha?: string | null;
  /** "What changed?", recorded with the revision when this saves a published fit. Ignored for any other. */
  note?: string | null;
  /** A new fit only: the fit it was copied from (createFit checks the author may see it). Ignored on an edit. */
  forkedFrom?: string | null;
};

const UNKNOWN_BUILD = "unknown";

/** What the data layer refused, as a value; any other error is thrown on. */
function refused(error: unknown): { ok: false } & Refusal {
  if (error instanceof FitDataError) return { ok: false, reason: error.code, message: error.message };
  throw error;
}

/**
 * Saves a draft whatever the engine says: an invalid fit is a draft the author is still working on. When
 * the engine answers, its verdict is stored with the fit; when it doesn't, the fit is stored with no
 * verdict. Editing a shared fit's content needs a valid verdict (the data layer refuses otherwise), so
 * that is refused with `not_valid` while the engine is down or the new content is illegal.
 */
export async function saveDraft({ db, engine }: Pick<FitServiceDeps, "db" | "engine">, input: SaveDraftInput): Promise<SaveDraftResult> {
  try {
    let evaluation: EvaluationInput | undefined;
    let engineError: EngineError | null = null;
    if (input.fit) {
      const result = await engine.evaluate(input.fit);
      if (result.ok) evaluation = toEvaluationInput(result.value);
      else engineError = result.error;
    }
    const content = input.fit ? { hullItem: input.fit.hull.def, fit: input.fit } : undefined;

    const fit = input.fitId
      ? await updateFit(db, {
          id: input.fitId,
          authorUserId: input.authorUserId,
          title: input.title,
          description: input.description,
          tags: input.tags,
          content,
          evaluation,
          note: input.note,
        })
      : await createFit(db, {
          authorUserId: input.authorUserId,
          authorName: input.authorName,
          title: input.title,
          description: input.description,
          tags: input.tags,
          content: content ?? invalid("A new fit needs its loadout."),
          buildSha: evaluation?.buildSha ?? input.buildSha ?? UNKNOWN_BUILD,
          evaluation,
          forkedFrom: input.forkedFrom,
        });
    return { ok: true, fit, evaluation: evaluation ? "stored" : "skipped", engineError };
  } catch (error) {
    return refused(error);
  }
}

function invalid(message: string): never {
  throw new FitDataError("invalid", message);
}

export type ShareResult = { ok: true; fit: FitDetail } | ({ ok: false } & Refusal);

/** The author's own fit, for a change of who can see it. A hidden fit is the moderators' to change. */
async function ownFit(db: Db, input: { fitId: string; authorUserId: string }): Promise<ShareResult> {
  const fit = await getFit(db, input.fitId, { viewer: { userId: input.authorUserId, isAdmin: false } });
  if (!fit) return { ok: false, reason: "not_found", message: "No such fit." };
  if (fit.authorUserId !== input.authorUserId || fit.status === "hidden") return { ok: false, reason: "forbidden", message: "You can't change who sees this fit." };
  return { ok: true, fit };
}

/**
 * Whether a stored fit may be opened to others: it is evaluated now, against the engine's current build, and the
 * build is returned if it is valid. If the engine can't answer, nothing changes and the refusal says so
 * (`reason: "engine"`). If it answers "invalid", the verdict is stored (so the page can show the issues) and the
 * refusal carries them. `done` words that refusal.
 */
async function checkStored({ db, engine, catalog }: FitServiceDeps, fitId: string, done: "published" | "shared"): Promise<{ ok: true; buildSha: string } | ({ ok: false } & Refusal)> {
  // Content and revision read together: if the author edits while the engine thinks, the verdict is dropped.
  const stored = await getFitForEvaluation(db, fitId);
  if (!stored) return { ok: false, reason: "not_found", message: "No such fit." };

  const result = await evaluateStored({ engine, catalog }, stored.fit as StoredFit);
  if (!result.ok) return { ok: false, reason: "engine", message: engineRefusal(result.error), engineError: result.error };

  const evaluation = toEvaluationInput(result.value);
  const recorded = await recordEvaluation(db, fitId, evaluation, { revision: stored.revision });
  if (!recorded) return { ok: false, reason: "not_valid", message: "This fit changed while it was being checked. Try again." };
  if (!evaluation.valid) return { ok: false, reason: "invalid_fit", message: `This fit doesn't pass validation, so it can't be ${done}.`, issues: result.value.issues };
  return { ok: true, buildSha: evaluation.buildSha };
}

/** Publishes the author's fit for everyone, but only on the engine's say-so (checkStored). */
export async function publish(deps: FitServiceDeps, input: { fitId: string; authorUserId: string }): Promise<ShareResult> {
  try {
    const own = await ownFit(deps.db, input);
    if (!own.ok) return own;
    const checked = await checkStored(deps, input.fitId, "published");
    if (!checked.ok) return checked;
    return { ok: true, fit: await publishFit(deps.db, { id: input.fitId, authorUserId: input.authorUserId, buildSha: checked.buildSha }) };
  } catch (error) {
    return refused(error);
  }
}

/**
 * Makes the author's fit link-only (visibility.ts): a draft on the engine's say-so, like a publish. A published fit is
 * taken off the lists without asking the engine, so a fit the current build broke, or an engine that is down, can't
 * keep it public.
 */
export async function shareByLink(deps: FitServiceDeps, input: { fitId: string; authorUserId: string }): Promise<ShareResult> {
  try {
    const own = await ownFit(deps.db, input);
    if (!own.ok) return own;
    let buildSha: string | null = null;
    if (!isShared(own.fit.status)) {
      const checked = await checkStored(deps, input.fitId, "shared");
      if (!checked.ok) return checked;
      buildSha = checked.buildSha;
    }
    return { ok: true, fit: await unlistFit(deps.db, { id: input.fitId, authorUserId: input.authorUserId, buildSha }) };
  } catch (error) {
    return refused(error);
  }
}

function engineRefusal(error: EngineError): string {
  if (error.kind === "rejected") return `The engine couldn't read this fit: ${error.message}`;
  return error.kind === "failed" ? ENGINE_FAILED_MESSAGE : ENGINE_DOWN_MESSAGE;
}

export type ReevaluateResult =
  | {
      ok: true;
      evaluation: EvaluationInput;
      /** False when the fit was edited (or removed) while the engine was thinking; nothing was stored. */
      recorded: boolean;
    }
  | ({ ok: false } & Refusal);

/**
 * Evaluates a stored fit against the engine's current build and stores the verdict, valid or not. For the
 * re-evaluation job and for admins: it doesn't check ownership, so callers must authorise it themselves.
 */
export async function reevaluate({ db, engine, catalog }: FitServiceDeps, fitId: string): Promise<ReevaluateResult> {
  const stored = await getFitForEvaluation(db, fitId);
  if (!stored) return { ok: false, reason: "not_found", message: "No such fit." };
  const result = await evaluateStored({ engine, catalog }, stored.fit as StoredFit);
  if (!result.ok) return { ok: false, reason: "engine", message: engineRefusal(result.error), engineError: result.error };
  const evaluation = toEvaluationInput(result.value);
  const recorded = await recordEvaluation(db, fitId, evaluation, { revision: stored.revision });
  return { ok: true, evaluation, recorded };
}
