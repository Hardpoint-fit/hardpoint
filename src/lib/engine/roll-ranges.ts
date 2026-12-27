// The values a modifier line can roll, read from the catalog: which pool entries a line can come from and
// the range each tier allows. Shared by the builder's rules (components/builder/rules.ts) and the conversion
// of old fits (legacy-fit.ts), which the re-evaluation job also runs under plain Node. Pure.
import type { CatalogModifierSlots, CatalogPoolEntry, CatalogRoll, CatalogTier, OpenModifier } from "./types.ts";

/** FP's 1.0 as a raw value (16 fractional bits). */
export const FP_ONE = 65536;

/** ModifierSlot: 0 prefix, 1 suffix. */
export type Slot = 0 | 1;
export type PoolOption = { slot: Slot; entry: CatalogPoolEntry };

export type ValueRange = {
  /** Raw FP, inclusive, of the un-inverted value. */
  min: number;
  max: number;
  /** Raw step: whole numbers for an integer-valued Add stat (ModifierRoller.UsesWholeNumbers). */
  step: number;
};

/** The rarities whose item is its artifact, with that artifact's lines: Artifact, and Visage, which an item has always or never. */
export const isArtifactRarity = (rarity: string): boolean => rarity === "Artifact" || rarity === "Visage";

/** Whether a stat's values are whole numbers (CatalogStat.integer). */
export type IsInteger = (stat: string) => boolean;

/**
 * The API scales the value the game authors and we scale the rounded one it publishes, so ours can be a few
 * raw units off. A scaled range is drawn in by this much at each end: every value in it is one the API takes.
 */
const SCALE_MARGIN = 4;

/** A type override's tier at the item's size (`CatalogRoll.modifierRange`, raw FP). */
function scaledTier(tier: CatalogTier, operation: string, size: number): CatalogTier {
  const base = operation === "Multiply" ? FP_ONE : 0;
  const at = (value: string) => base + Math.round(((Number(value) - base) * size) / FP_ONE);
  const [low, high] = [at(tier.min), at(tier.max)].sort((a, b) => a - b) as [number, number];
  const margin = Math.min(SCALE_MARGIN, Math.floor((high - low) / 2));
  return { ...tier, min: String(low + margin), max: String(high - margin) };
}

function scaledEntry(entry: CatalogPoolEntry, modifierRange: string, isInteger: IsInteger): CatalogPoolEntry {
  const size = Number(modifierRange);
  if (!Number.isFinite(size) || size === FP_ONE || (entry.operation === "Add" && isInteger(entry.stat))) return entry;
  return { ...entry, tiers: entry.tiers.map((tier) => scaledTier(tier, entry.operation, size)) };
}

/**
 * The pool entries item `def` can draw from: its own pool, and with a THOTH type (`override`) every adapter
 * type's pool, at the item's size.
 */
export function poolEntries(
  item: { def: string; roll: Pick<CatalogRoll, "modifierPool" | "modifierRange" | "typeOverrides"> },
  override: string | null,
  pools: ReadonlyMap<string, CatalogModifierSlots>,
  isInteger: IsInteger,
): PoolOption[] {
  const options: PoolOption[] = [];
  const seen = new Set<string>();
  const add = (slots: CatalogModifierSlots | undefined, scale: boolean) => {
    if (!slots) return;
    ([0, 1] as const).forEach((slot) => {
      for (const entry of slot === 0 ? slots.prefix : slots.suffix) {
        if (entry.onlyOnModule !== null && entry.onlyOnModule !== item.def) continue;
        const key = `${slot}|${entry.pool}|${entry.stat}|${entry.operation}|${entry.group}`;
        if (seen.has(key)) continue;
        seen.add(key);
        options.push({ slot, entry: scale ? scaledEntry(entry, item.roll.modifierRange, isInteger) : entry });
      }
    });
  };
  // The item's own pool is published at its size already.
  add(item.roll.modifierPool, false);
  if (override !== null) for (const type of item.roll.typeOverrides) add(pools.get(type), true);
  return options;
}

export const sameLine = (option: PoolOption, modifier: Pick<OpenModifier, "stat" | "operation" | "slot">): boolean =>
  option.entry.stat === modifier.stat && option.entry.operation === modifier.operation && option.slot === modifier.slot;

export function rangeOf(isInteger: IsInteger, stat: string, operation: string, min: string, max: string): ValueRange | null {
  let low = Number(min);
  let high = Number(max);
  if (!Number.isFinite(low) || !Number.isFinite(high)) return null;
  if (low > high) [low, high] = [high, low];
  if (operation === "Add" && isInteger(stat)) {
    low = Math.ceil(low / FP_ONE) * FP_ONE;
    high = Math.floor(high / FP_ONE) * FP_ONE;
    if (low > high) return null;
    return { min: low, max: high, step: FP_ONE };
  }
  return { min: low, max: high, step: 1 };
}

export function clampToRange(range: ValueRange, value: number): number {
  const clamped = Math.min(range.max, Math.max(range.min, value));
  return range.step === 1 ? Math.round(clamped) : range.min + Math.round((clamped - range.min) / range.step) * range.step;
}

/** HereticalRules.Invert: a brand mirrors a Multiply around 1 and negates anything else. */
export function invertValue(operation: string, raw: number): number {
  return operation === "Multiply" ? 2 * FP_ONE - raw : -raw;
}

/** The value as rolled, before a brand inverted it: what the tier range bounds. */
export function rolledValue(modifier: Pick<OpenModifier, "value" | "operation" | "isInverted">): number {
  const raw = Number(modifier.value);
  return modifier.isInverted ? invertValue(modifier.operation, raw) : raw;
}
