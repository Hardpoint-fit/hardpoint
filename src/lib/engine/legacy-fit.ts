// Fits from before the Atlas. The game replaced affinities with the Atlas and retuned its roll ranges, and
// the API reads only format version 2, so a version 1 fit (the database, a revision, a browser's draft) is
// converted whenever it is read. The stored JSON stays as it is until its author saves. Pure, and loadable by
// the re-evaluation job under plain Node.
import { clampToRange, invertValue, isArtifactRarity, poolEntries, rangeOf, rolledValue, sameLine, type IsInteger, type ValueRange } from "./roll-ranges.ts";
import type { Catalog, CatalogArtifact, CatalogHull, CatalogItem, CatalogModifierSlots, CatalogRegalia, OpenAmmo, OpenFit, OpenItem, OpenModifier, OpenRoll } from "./types.ts";

export const FIT_VERSION = 2;

export type LegacyProgression = { affinityType: string; affinityXp: number; allocatedPoints: number[]; thresholdSelections: number[] };
export type LegacyFit = Omit<OpenFit, "progression"> & { progression: LegacyProgression };
/** A fit as it may be stored. */
export type StoredFit = OpenFit | LegacyFit;

/** What converting a fit changed. */
export type Conversion = {
  /** Whether it had affinity points, which the Atlas has no equivalent for. */
  hadPoints: boolean;
  /** Rolled values moved to the nearest one the game now allows. */
  adjustedRolls: number;
  /** Modules whose ammo was replaced, or taken away where there is none to choose. */
  changedAmmo: number;
};

export function isLegacyFit(fit: unknown): fit is LegacyFit {
  return typeof fit === "object" && fit !== null && (fit as { version?: unknown }).version === 1;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

/** What the conversion looks up, built once per catalog. */
type Lookups = {
  items: Map<string, CatalogItem | CatalogHull>;
  pools: Map<string, CatalogModifierSlots>;
  artifacts: Map<string, CatalogArtifact>;
  regalia: Map<string, CatalogRegalia>;
  isInteger: IsInteger;
};
const lookups = new WeakMap<Catalog, Lookups>();

function lookupsFor(catalog: Catalog): Lookups {
  let found = lookups.get(catalog);
  if (!found) {
    const integers = new Set(catalog.stats.filter((stat) => stat.integer).map((stat) => stat.id));
    found = {
      items: new Map([...catalog.items, ...catalog.hulls].map((entry) => [entry.def, entry])),
      pools: new Map(catalog.modifierPools.map((pool) => [pool.moduleType, pool.modifiers])),
      artifacts: new Map(catalog.artifacts.map((entry) => [entry.def, entry])),
      regalia: new Map(catalog.regalia.map((entry) => [entry.def, entry])),
      isInteger: (stat) => integers.has(stat),
    };
    lookups.set(catalog, found);
  }
  return found;
}

/** The nearest value any of the ranges allows, or null when there is none to allow it. */
function nearest(ranges: readonly ValueRange[], value: number): number | null {
  let best: number | null = null;
  for (const range of ranges) {
    const at = clampToRange(range, value);
    if (best === null || Math.abs(at - value) < Math.abs(best - value)) best = at;
  }
  return best;
}

function templateOf(at: Lookups, roll: OpenRoll): CatalogArtifact | CatalogRegalia | null {
  if (isArtifactRarity(roll.rarity) && roll.artifact) return at.artifacts.get(roll.artifact) ?? null;
  if (roll.rarity === "Regalia" && roll.regalia) return at.regalia.get(roll.regalia) ?? null;
  return null;
}

/** Every range the current game rolls a line in: its template line's, or each pool entry's at its tier. */
function rangesOf(at: Lookups, item: OpenItem, modifier: OpenModifier, index: number): ValueRange[] {
  const { roll } = item;
  if (isArtifactRarity(roll.rarity) || roll.rarity === "Regalia") {
    const line = templateOf(at, roll)?.modifiers[index];
    if (!line || line.stat !== modifier.stat || line.operation !== modifier.operation) return [];
    const range = rangeOf(at.isInteger, line.stat, line.operation, line.min, line.max);
    return range ? [range] : [];
  }
  const definition = at.items.get(item.def);
  if (!definition) return [];
  return poolEntries(definition, roll.moduleTypeOverride ?? null, at.pools, at.isInteger)
    .filter((option) => sameLine(option, modifier))
    .flatMap((option) => option.entry.tiers.filter((tier) => tier.tier === modifier.tier && tier.allowed))
    .flatMap((tier) => rangeOf(at.isInteger, modifier.stat, modifier.operation, tier.min, tier.max) ?? []);
}

/** The item with each value the game no longer rolls moved to the nearest it does, and how many moved. */
function currentItem(at: Lookups, item: OpenItem): { item: OpenItem; adjusted: number } {
  let adjusted = 0;
  const modifiers = item.roll.modifiers.map((modifier, index) => {
    const rolled = rolledValue(modifier);
    // A line the game removed has no range: it stays, and the API says what is wrong with it.
    const legal = Number.isFinite(rolled) ? nearest(rangesOf(at, item, modifier, index), rolled) : null;
    if (legal === null || legal === rolled) return modifier;
    adjusted += 1;
    return { ...modifier, value: String(modifier.isInverted ? invertValue(modifier.operation, legal) : legal) };
  });
  let scaledStat = item.roll.scaledStat ?? null;
  const scaled = templateOf(at, item.roll)?.scaledStat;
  if (scaled && scaledStat && scaledStat.rule === scaled.rule) {
    const [low, high] = [Number(scaled.min), Number(scaled.max)].sort((a, b) => a - b) as [number, number];
    const strength = Number(scaledStat.strength);
    const legal = Math.min(high, Math.max(low, strength));
    if (Number.isFinite(legal) && legal !== strength) {
      adjusted += 1;
      scaledStat = { ...scaledStat, strength: String(legal) };
    }
  }
  return adjusted === 0 ? { item, adjusted } : { item: { ...item, roll: { ...item.roll, modifiers, scaledStat } }, adjusted };
}

/**
 * The ammo each module can take today. The game renamed its ammo and gave weapons other types, and the API
 * refuses the whole fit over a name it doesn't know, so a type the module no longer takes becomes the module's
 * default, as the builder arms a new one. A module that takes none, or that the game no longer has, loses it.
 */
function currentAmmo(at: Lookups, fit: LegacyFit): { ammo: OpenAmmo[]; changed: number } {
  if (!Array.isArray(fit.ammo) || !Array.isArray(fit.modules)) return { ammo: fit.ammo, changed: 0 };
  let changed = 0;
  const ammo = fit.ammo.flatMap((each) => {
    const item = isObject(each) ? fit.modules[each.moduleIndex]?.item : undefined;
    if (!isObject(item)) return [each];
    const entry = at.items.get(item.def);
    const payloads = entry && "payloads" in entry ? entry.payloads : [];
    if (payloads.includes(each.ammoType)) return [each];
    changed += 1;
    return payloads.length > 0 ? [{ ...each, ammoType: payloads[0]! }] : [];
  });
  return { ammo, changed };
}

const isItem = (value: unknown): value is OpenItem => isObject(value) && isObject(value.roll) && Array.isArray(value.roll.modifiers) && value.roll.modifiers.every(isObject);

/**
 * The fit in the current format, and what changed if it was an old one. A current fit comes back as the same
 * object. Ship XP is kept: it buys the same progress on the Atlas's longer level table. Without a catalog the
 * rolls and ammo can't be checked and stay as they are: good enough to draw, never to send to the API.
 */
export function currentFit(fit: StoredFit, catalog: Catalog | null): { fit: OpenFit; conversion: Conversion | null } {
  if (!isLegacyFit(fit)) return { fit, conversion: null };
  const old: Partial<LegacyProgression> = isObject(fit.progression) ? fit.progression : {};
  const xp = Number.isSafeInteger(old.affinityXp) && old.affinityXp! >= 0 ? old.affinityXp! : 0;
  const at = catalog ? lookupsFor(catalog) : null;
  let adjustedRolls = 0;
  const convert = (item: OpenItem): OpenItem => {
    if (!at || !isItem(item)) return item;
    const converted = currentItem(at, item);
    adjustedRolls += converted.adjusted;
    return converted.item;
  };
  const { ammo, changed: changedAmmo } = at ? currentAmmo(at, fit) : { ammo: fit.ammo, changed: 0 };
  return {
    fit: {
      ...fit,
      ammo,
      version: FIT_VERSION,
      hull: convert(fit.hull),
      progression: { xp, atlasRevision: 0, nodes: [], sigilPoints: 0, sigilRegion: null },
      modules: Array.isArray(fit.modules) ? fit.modules.map((module) => (isObject(module) ? { ...module, item: convert(module.item) } : module)) : fit.modules,
    },
    conversion: { hadPoints: Array.isArray(old.allocatedPoints) && old.allocatedPoints.some((points) => points > 0), adjustedRolls, changedAmmo },
  };
}

/** What the fit page and the builder say about a converted fit. */
export function conversionNote({ hadPoints, adjustedRolls, changedAmmo }: Conversion): string {
  const changes = [
    ...(hadPoints ? ["ITS AFFINITY POINTS ARE GONE"] : []),
    ...(adjustedRolls > 0 ? [`${adjustedRolls} ${adjustedRolls === 1 ? "ROLL WAS" : "ROLLS WERE"} ADJUSTED TO THE CURRENT GAME`] : []),
    ...(changedAmmo > 0 ? [`THE AMMO OF ${changedAmmo} ${changedAmmo === 1 ? "MODULE" : "MODULES"} WAS UPDATED`] : []),
  ];
  const last = changes.pop();
  const said = changes.length > 0 ? `${changes.join(", ")} AND ${last}` : last;
  return `MADE BEFORE THE ATLAS.${said ? ` ${said}.` : ""}`;
}
