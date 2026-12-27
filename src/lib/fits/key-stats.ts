// The one row that sums up each section of the game's Hull Specs panel, and the few of them a fit card
// or the builder's hull picker shows. The engine's words, numbers and units are used as they come; only the card's labels are shorter.
import type { SpecRow, SpecSection } from "../engine/types.ts";

/** The row a section's header repeats, as the streamlined panel's hero and pillars pick them. */
const HEADLINES: Record<string, string> = {
  defense: "effective-health",
  offense: "damage-per-second",
  reactor: "time-to-scram",
  agility: "max-speed",
  targeting: "sensor-range",
};

export function headline(section: SpecSection): SpecRow | null {
  const id = HEADLINES[section.id];
  if (id) return section.rows.find((row) => row.id === id) ?? null;
  // A guided weapon's section is named for it; its first row is its damage.
  return section.id.startsWith("guided-weapon") ? (section.rows[0] ?? null) : null;
}

/** The rows a bare hull is told apart by, with the picker's labels. It has no weapons, so no damage. */
const HULL_STATS = [
  ["effective-health", "EHP"],
  ["max-heat", "HEAT"],
  ["max-speed", "SPEED"],
  ["sensor-range", "SENSOR"],
] as const;

/** The sections whose headline a card shows, in its order, with the short label that fits there. */
const CARD_STATS = [
  ["defense", "EHP"],
  ["offense", "DPS"],
  ["reactor", "SCRAM"],
  ["agility", "SPEED"],
] as const;

/** `label` is the game's own full label for the stat; `short` is the card's. */
export type KeyStat = { id: string; short: string; label: string; text: string; unit: string };

/** A key stat with its number, to sort by; null for a word. */
export type HullStat = KeyStat & { number: number | null };

function keyStat(row: SpecRow, short: string): HullStat {
  const { text, unit, number } = row.secondary ?? row.primary;
  return { id: row.id, short, label: row.label, text, unit, number };
}

/** A bare hull's stats; one its sections lack is left out. */
export function hullStats(sections: readonly SpecSection[]): HullStat[] {
  const rows = sections.flatMap((section) => section.rows);
  return HULL_STATS.flatMap(([id, short]) => {
    const row = rows.find((each) => each.id === id);
    return row ? [keyStat(row, short)] : [];
  });
}

/** A fit's key stats; a stat its sections lack is left out, and a fit without sections has none. */
export function keyStats(sections: readonly SpecSection[] | null): KeyStat[] {
  return CARD_STATS.flatMap(([id, short]) => {
    const section = sections?.find((each) => each.id === id);
    const row = section ? headline(section) : null;
    if (!row) return [];
    const { number: _, ...stat } = keyStat(row, short);
    return [stat];
  });
}
