// Undo and redo for the builder: the reducer's state with the fits that came before and after it. Only the
// fit is stepped through; the title, description and tags are text fields with an undo of their own. The
// credit for a copied fit travels with the fit, so undoing an import or START OVER brings back both.
import type { OpenFit } from "#/lib/engine/types";
import { reduce, type BuilderAction, type BuilderState } from "./state";
import type { BuilderCatalog } from "./rules";

export const HISTORY_LIMIT = 100;

/** The fit this one was copied from, credited on its first save. */
export type Credit = { id: string; title: string } | null;

type Step = { fit: OpenFit | null; credit: Credit };

export type History = {
  state: BuilderState;
  credit: Credit;
  /** Oldest first. */
  past: Step[];
  /** Next redo last. */
  future: Step[];
  /** The control the last change came from, when it is one that is dragged: its changes make one step. */
  merging: string | null;
};

export type HistoryAction = BuilderAction | { type: "undo" } | { type: "redo" };

export const startHistory = (state: BuilderState, credit: Credit = null): History => ({ state, credit, past: [], future: [], merging: null });

/** Sliders send a change per pixel; one drag is one step back. */
function mergeKey(action: BuilderAction): string | null {
  if (action.type === "level") return "level";
  if (action.type === "patina") return `patina:${action.target}`;
  if (action.type === "roll" && action.edit.kind === "modifierValue") return `value:${action.target}:${action.edit.index}`;
  if (action.type === "roll" && action.edit.kind === "scaledStrength") return `strength:${action.target}`;
  return null;
}

/** The selection after a step, if it is still the same module. */
function keepSelection(state: BuilderState, fit: OpenFit | null): BuilderState["selected"] {
  const { selected } = state;
  if (!fit || typeof selected !== "number") return fit ? selected : null;
  const def = fit.modules[selected]?.item.def;
  return def !== undefined && def === state.fit?.modules[selected]?.item.def ? selected : null;
}

function step(history: History, from: "past" | "future"): History {
  const to = history[from].at(-1);
  if (!to) return history;
  const { state } = history;
  const other = from === "past" ? "future" : "past";
  return {
    ...history,
    state: { ...state, fit: to.fit, held: null, selected: keepSelection(state, to.fit), revision: state.revision + 1 },
    credit: to.credit,
    [from]: history[from].slice(0, -1),
    [other]: [...history[other], { fit: state.fit, credit: history.credit }],
    merging: null,
  };
}

export function reduceHistory(cat: BuilderCatalog, history: History, action: HistoryAction): History {
  if (action.type === "undo") return step(history, "past");
  if (action.type === "redo") return step(history, "future");
  const state = reduce(cat, history.state, action);
  if (state === history.state) return history;
  if (state.fit === history.state.fit) return { ...history, state };
  // An imported fit or an empty builder isn't a copy of anything.
  const credit = action.type === "load" || action.type === "reset" ? null : history.credit;
  const merging = mergeKey(action);
  const merged = merging !== null && merging === history.merging;
  // The empty builder itself is no step: undo after picking a hull goes to the fit before START OVER.
  const past = merged || history.state.fit === null ? history.past : [...history.past, { fit: history.state.fit, credit: history.credit }].slice(-HISTORY_LIMIT);
  return { state, credit, past, future: [], merging };
}
