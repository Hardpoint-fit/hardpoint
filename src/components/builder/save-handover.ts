// What outlives a save in the builder. The first one moves the address to the fit's edit page and each one
// refreshes the page, and the router may then put a new builder in this one's place while the save or
// publish is still under way. The undo history and the outcome (SAVED, or why publishing was refused) are handed over
// here, in memory, to the builder that opens on that fit in the next moments. No React: tested as it is.
import type { History } from "./history";
import type { FlowResult } from "./save-flow";

type Handover = { fitId: string; steps: Pick<History, "past" | "future">; at: number; result: FlowResult | null };

/** Later than this the same page is a visit of its own, and starts clean. */
export const HANDOVER_MS = 15_000;

export function createSaveHandover(now: () => number = Date.now) {
  let kept: Handover | null = null;
  const listeners = new Set<() => void>();
  const read = (fitId: string | null) => (kept && kept.fitId === fitId && now() - kept.at < HANDOVER_MS ? kept : null);
  return {
    /** A save went through; the flow it belongs to has yet to finish. */
    begin(fitId: string, steps: Handover["steps"]) {
      kept = { fitId, steps, at: now(), result: null };
    },
    finish(result: FlowResult) {
      if (!kept) return;
      kept = { ...kept, at: now(), result };
      for (const listener of listeners) listener();
    },
    /** For a builder opening on this fit: read, not taken, since React may run an initializer twice. */
    read,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export const saveHandover = createSaveHandover();
