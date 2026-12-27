// The one row that sums up each section of the game's Hull Specs panel, and the few of them a fit card
// shows. The engine's words, numbers and units are used as they come; only the card's labels are shorter.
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

/** The sections whose headline a card shows, in its order, with the short label that fits there. */
const CARD_STATS = [
  ["defense", "EHP"],
  ["offense", "DPS"],
  ["reactor", "SCRAM"],
  ["agility", "SPEED"],
] as const;

/** `label` is the game's own full label for the stat; `short` is the card's. */
export type KeyStat = { id: string; short: string; label: string; text: string; unit: string };

/** A fit's key stats; a stat its sections lack is left out, and a fit without sections has none. */
export function keyStats(sections: readonly SpecSection[] | null): KeyStat[] {
  return CARD_STATS.flatMap(([id, short]) => {
    const section = sections?.find((each) => each.id === id);
    const row = section ? headline(section) : null;
    if (!row) return [];
    const { text, unit } = row.secondary ?? row.primary;
    return [{ id: row.id, short, label: row.label, text, unit }];
  });
}
