// What the hull picker lists, and what changing to a hull would do to the fit. Pure: no React.
import type { CatalogHull, OpenFit } from "#/lib/engine/types";
import type { HullStatsByDef } from "#/lib/engine/hull-stats";
import { roleName } from "./labels";
import { placementVerdict } from "./placement";
import type { BuilderCatalog } from "./rules";

/** The cell types a hull card counts, in the inspector's order; Core last, as it has no hardpoint. */
export const SLOT_ORDER = ["Battery", "Subsystem", "Propulsion", "Core"] as const;

export type HullSort = "role" | "effective-health" | "max-speed";
export type HullFilters = { query: string; /** A ShipRole, or "" for all. */ role: string; sort: HullSort };
export type HullGroup = { /** Null when sorted by a stat: one list. */ role: string | null; hulls: CatalogHull[] };

export function openCells(hull: CatalogHull): number {
  return hull.slots.filter((slot) => slot !== "None").length;
}

export function slotCounts(hull: CatalogHull): { slot: string; count: number }[] {
  return SLOT_ORDER.map((slot) => ({ slot, count: hull.slots.filter((each) => each === slot).length })).filter(({ count }) => count > 0);
}

/** The roles hulls have, by name, each with how many. */
export function hullRoles(hulls: readonly CatalogHull[]): { role: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const hull of hulls) counts.set(hull.role, (counts.get(hull.role) ?? 0) + 1);
  return [...counts].map(([role, count]) => ({ role, count })).sort((a, b) => roleName(a.role).localeCompare(roleName(b.role)));
}

/** The hulls the picker lists: grouped by role, or in one list with the highest stat first (unknown last). */
export function hullGroups(hulls: readonly CatalogHull[], { query, role, sort }: HullFilters, stats: HullStatsByDef): HullGroup[] {
  const words = query.trim().toUpperCase().split(/\s+/).filter(Boolean);
  const shown = hulls
    .filter((hull) => (role === "" || hull.role === role) && words.every((word) => hull.name.toUpperCase().includes(word) || roleName(hull.role).includes(word)))
    .sort((a, b) => a.name.localeCompare(b.name));
  if (shown.length === 0) return [];
  if (sort === "role") return hullRoles(shown).map(({ role: each }) => ({ role: each, hulls: shown.filter((hull) => hull.role === each) }));
  const value = (hull: CatalogHull) => stats[hull.def]?.find((stat) => stat.id === sort)?.number ?? -1;
  return [{ role: null, hulls: shown.sort((a, b) => value(b) - value(a)) }];
}

/** How many of the fit's modules can't stay where they are on another hull (its slot overrides go with the old one). */
export function misfits(cat: BuilderCatalog, fit: OpenFit, hull: string): number {
  const moved: OpenFit = { ...fit, hull: { ...fit.hull, def: hull }, slotOverrides: [] };
  return fit.modules.filter(
    (module, index) => !placementVerdict(cat, moved, { def: module.item.def, anchor: { row: module.row, col: module.col }, rotation: module.rotation, ports: module.item.roll.ports, moving: index }).ok,
  ).length;
}

export type HullShape = { cols: number; rows: number; cells: { x: number; y: number; slot: string }[] };

/** The hull's fitting grid cropped to its cells, for a small drawing. */
export function hullShape(hull: CatalogHull): HullShape {
  const cells = hull.slots.flatMap((slot, index) => (slot === "None" ? [] : [{ x: index % hull.cols, y: Math.floor(index / hull.cols), slot }]));
  if (cells.length === 0) return { cols: 0, rows: 0, cells };
  const left = Math.min(...cells.map((cell) => cell.x));
  const top = Math.min(...cells.map((cell) => cell.y));
  return {
    cols: Math.max(...cells.map((cell) => cell.x)) - left + 1,
    rows: Math.max(...cells.map((cell) => cell.y)) - top + 1,
    cells: cells.map((cell) => ({ x: cell.x - left, y: cell.y - top, slot: cell.slot })),
  };
}
