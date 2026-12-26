"use client";

// The bar at the foot of the builder, in reach wherever the page is scrolled: the fit's verdict, undo and
// redo, saving and publishing; while an item is in hand, what to do with it instead. On a phone, where
// the builder is one long column, it also jumps between its parts.
import type { Dispatch } from "react";
import { SignInLink } from "#/components/auth-controls";
import type { BuilderAuth, SavedState, Saving } from "./fit-details";
import type { HistoryAction } from "./history";

export type Holding = { name: string; /** Whether it fits where it is, or why not. */ hint: string; fits: boolean };

export function BuilderBar({
  holding,
  status,
  rating,
  canUndo,
  canRedo,
  dispatch,
  auth,
  saved,
  dirty,
  saving,
  jumps,
}: {
  holding: Holding | null;
  status: { label: string; badge: string };
  rating: number | null;
  canUndo: boolean;
  canRedo: boolean;
  dispatch: Dispatch<HistoryAction>;
  auth: BuilderAuth;
  saved: SavedState;
  dirty: boolean;
  saving: Saving;
  jumps: { label: string; go: () => void }[];
}) {
  if (holding) {
    return (
      <div className="builder-bar" role="toolbar" aria-label="Item in hand">
        <div className="builder-bar__text">
          <span className="builder-bar__name">{holding.name}</span>
          <span className={`builder-bar__hint ${holding.fits ? "tone-positive" : "tone-negative"}`}>{holding.hint}</span>
        </div>
        <div className="builder-bar__group">
          <button type="button" className="btn btn--quiet" onClick={() => dispatch({ type: "cancel" })}>
            CANCEL
          </button>
          <button type="button" className="btn btn--quiet" onClick={() => dispatch({ type: "rotate" })}>
            ROTATE
          </button>
          <button type="button" className="btn" onClick={() => dispatch({ type: "drop" })} disabled={!holding.fits}>
            PLACE
          </button>
        </div>
      </div>
    );
  }
  const { problem, notice, pending, published } = saving;
  const message = pending ? "WORKING" : problem ? problem.message.toUpperCase() : (notice ?? (dirty && saved.fitId !== null ? "UNSAVED CHANGES" : null));
  return (
    <div className="builder-bar" role="toolbar" aria-label="Fit">
      <div className="builder-bar__jumps" role="group" aria-label="Go to">
        {jumps.map((jump) => (
          <button key={jump.label} type="button" className="builder-bar__jump" onClick={jump.go}>
            {jump.label}
          </button>
        ))}
      </div>
      <div className="builder-bar__text">
        <span className="builder-bar__status">
          <span className={`badge badge--${status.badge}`}>{status.label}</span>
          {rating !== null && <span className="rating">RATING {rating}</span>}
        </span>
        {message && <span className={`builder-bar__hint ${problem && !pending ? "tone-negative" : ""}`}>{message}</span>}
      </div>
      <div className="builder-bar__group">
        <button type="button" className="btn btn--quiet" onClick={() => dispatch({ type: "undo" })} disabled={!canUndo} title="Ctrl or Cmd + Z">
          UNDO
        </button>
        <button type="button" className="btn btn--quiet" onClick={() => dispatch({ type: "redo" })} disabled={!canRedo} title="Ctrl or Cmd + Shift + Z">
          REDO
        </button>
        {auth.enabled && !auth.signedIn && <SignInLink />}
        {auth.enabled && auth.signedIn && (
          <>
            <button type="button" className={published ? "btn" : "btn btn--quiet"} onClick={saving.save} disabled={pending || (!dirty && saved.fitId !== null)}>
              {published ? "SAVE CHANGES" : "SAVE DRAFT"}
            </button>
            {!published && (
              <button type="button" className="btn" onClick={saving.publish} disabled={pending}>
                PUBLISH
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
