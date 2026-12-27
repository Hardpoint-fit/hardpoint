// What each hull is like with nothing fitted, for the builder's hull picker: the engine's verdict on the
// bare hull. It only changes with the catalog, so the server asks once per catalog and keeps the answers;
// a visitor never costs the engine more than the first one did.
import { indexCatalog } from "#/components/builder/rules";
import { newFit } from "#/components/builder/state";
import { hullStats, type HullStat } from "../fits/key-stats.ts";
import type { EngineClient } from "./client.ts";
import type { Catalog } from "./types.ts";

/** Hull def to its stats. A hull the engine hasn't answered for is absent. */
export type HullStatsByDef = Record<string, HullStat[]>;

const AT_ONCE = 4;
/** After the engine fails to answer, how long before the hulls still missing are asked for again. */
const RETRY_MS = 30_000;

type Held = { stats: HullStatsByDef; complete: boolean; retryAt: number; pending: Promise<HullStatsByDef> | null };
const held = new WeakMap<Catalog, Held>();

/** Never rejects: with the engine down it answers what it has, perhaps nothing. */
export function bareHullStats(engine: Pick<EngineClient, "evaluate">, catalog: Catalog, now: () => number = Date.now): Promise<HullStatsByDef> {
  let entry = held.get(catalog);
  if (!entry) held.set(catalog, (entry = { stats: {}, complete: false, retryAt: 0, pending: null }));
  const mine = entry;
  if (mine.complete || (!mine.pending && now() < mine.retryAt)) return Promise.resolve(mine.stats);
  mine.pending ??= ask(engine, catalog, mine.stats)
    .catch(() => false)
    .then((complete) => {
      mine.complete = complete;
      mine.retryAt = now() + RETRY_MS;
      mine.pending = null;
      return mine.stats;
    });
  return mine.pending;
}

/** Fills `stats` a few hulls at a time, and stops at the first request that fails. True when every hull was asked. */
async function ask(engine: Pick<EngineClient, "evaluate">, catalog: Catalog, stats: HullStatsByDef): Promise<boolean> {
  const cat = indexCatalog(catalog);
  const left = catalog.hulls.filter((hull) => !stats[hull.def]);
  let failed = false;
  const worker = async () => {
    for (let hull = left.shift(); hull && !failed; hull = left.shift()) {
      const fit = newFit(cat, hull.def);
      if (!fit) continue;
      const answer = await engine.evaluate(fit);
      if (!answer.ok) failed = true;
      else if (answer.value.valid) stats[hull.def] = hullStats(answer.value.sections ?? []);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return !failed;
}
