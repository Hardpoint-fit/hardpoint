// The Atlas: the tree a hull spends its points in (GET /v1/atlas), and the rules for holding its nodes as
// the game's AtlasAllocationRules has them. The engine decides whether a fit is valid; these let the builder
// offer only what it takes, and the pages read what a fit holds. Pure: no React.
import type { CatalogAtlas, CatalogAtlasNode, CatalogAtlasRegion, CatalogAtlasStat, OpenAtlasNode, OpenProgression } from "#/lib/engine/types";

export type AtlasIndex = {
  atlas: CatalogAtlas;
  nodes: ReadonlyMap<number, CatalogAtlasNode>;
  regions: ReadonlyMap<string, CatalogAtlasRegion>;
  stats: ReadonlyMap<number, CatalogAtlasStat>;
};

const indexes = new WeakMap<CatalogAtlas, AtlasIndex>();

/** The tree's lookups, built once per tree. */
export function indexAtlas(atlas: CatalogAtlas): AtlasIndex {
  let index = indexes.get(atlas);
  if (!index) {
    index = {
      atlas,
      nodes: new Map(atlas.nodes.map((node) => [node.id, node])),
      regions: new Map(atlas.regions.map((region) => [region.moduleType, region])),
      stats: new Map(atlas.stats.map((stat) => [stat.id, stat])),
    };
    indexes.set(atlas, index);
  }
  return index;
}

/** The core's region name: it has no module type, and no Sigil or tag names it. */
const CORE = "None";

/** The region a module type's modifiers count points in (AtlasDefinition.RegionForModule): MINING is UTILITY's. */
function regionFor(index: AtlasIndex, moduleType: string | null): string | null {
  if (moduleType === null || moduleType === CORE) return null;
  return index.atlas.regions.find((region) => region.moduleTypes.includes(moduleType))?.moduleType ?? moduleType;
}

// ---- Levels and points ----------------------------------------------------------------------------

/** The highest level whose XP the hull has reached. */
export function levelOf(atlas: Pick<CatalogAtlas, "levelXp" | "maxLevel">, xp: number): number {
  let level = 1;
  for (let next = 2; next <= atlas.maxLevel; next++) if (xp >= (atlas.levelXp[next - 1] ?? Infinity)) level = next;
  return level;
}

export type AtlasBudget = {
  /** Points the hull's level gives, for any region. */
  earned: number;
  /** Points a Sigil adds, for `sigilRegion` alone. */
  sigil: number;
  sigilRegion: string | null;
  total: number;
  spent: number;
  /** What is left to spend anywhere, and in the Sigil's region only. */
  anywhere: number;
  sigilOnly: number;
};

/** AtlasPointBudget and AvailablePoints: a Sigil never takes a hull past the tree's most points. */
export function budgetOf(index: AtlasIndex, progression: OpenProgression, nodes: readonly OpenAtlasNode[] = progression.nodes): AtlasBudget {
  const { atlas } = index;
  const earned = Math.min(atlas.maxPoints, levelOf(atlas, progression.xp) * atlas.pointsPerLevel);
  const region = progression.sigilPoints > 0 ? regionFor(index, progression.sigilRegion) : null;
  const sigil = region === null ? 0 : Math.min(progression.sigilPoints, atlas.maxPoints - earned);
  const sigilRegion = sigil > 0 ? region : null;
  const outside = sigilRegion === null ? nodes.length : nodes.filter((held) => index.nodes.get(held.id)?.region !== sigilRegion).length;
  const left = Math.max(0, earned + sigil - nodes.length);
  const anywhere = Math.min(left, Math.max(0, earned - outside));
  return { earned, sigil, sigilRegion, total: earned + sigil, spent: nodes.length, anywhere, sigilOnly: left - anywhere };
}

function overBudget(index: AtlasIndex, progression: OpenProgression, nodes: readonly OpenAtlasNode[]): { total: boolean; outside: boolean } {
  const { earned, total, sigilRegion } = budgetOf(index, progression, nodes);
  const outside = sigilRegion === null ? nodes.length : nodes.filter((held) => index.nodes.get(held.id)?.region !== sigilRegion).length;
  return { total: nodes.length > total, outside: outside > earned };
}

// ---- Paths ------------------------------------------------------------------------------------------

type Reach = { distance: Map<number, number>; from: Map<number, number>; taken: ReadonlySet<number>; barred: ReadonlySet<number> };

/** How far every node is from what the hull holds, going round disabled nodes and rivals of held ones. */
function reachFrom(index: AtlasIndex, held: readonly OpenAtlasNode[], avoid: readonly number[] = []): Reach {
  const taken = new Set([index.atlas.startNode, ...held.map((node) => node.id)]);
  const barred = new Set(avoid);
  for (const id of taken) for (const rival of index.nodes.get(id)?.rivals ?? []) barred.add(rival);
  const distance = new Map<number, number>();
  const from = new Map<number, number>();
  let edge = [...taken].filter((id) => index.nodes.has(id));
  for (const id of edge) distance.set(id, 0);
  for (let steps = 1; edge.length > 0; steps++) {
    const next: number[] = [];
    for (const id of edge) {
      for (const neighbour of index.nodes.get(id)!.neighbours) {
        const node = index.nodes.get(neighbour);
        if (!node?.enabled || distance.has(neighbour) || barred.has(neighbour)) continue;
        distance.set(neighbour, steps);
        from.set(neighbour, id);
        next.push(neighbour);
      }
    }
    edge = next;
  }
  return { distance, from, taken, barred };
}

const reaches = new WeakMap<readonly OpenAtlasNode[], { index: AtlasIndex; reach: Reach }>();

/** `reachFrom` for the nodes a fit holds, kept while it holds them: the map asks on every hover. */
function reachOf(index: AtlasIndex, held: readonly OpenAtlasNode[]): Reach {
  const kept = reaches.get(held);
  if (kept?.index === index) return kept.reach;
  const reach = reachFrom(index, held);
  reaches.set(held, { index, reach });
  return reach;
}

export type Refusal =
  | { reason: "disabled" }
  /** `rival` is the held node (or one on the only way there) that rules it out. */
  | { reason: "rival"; rival: number }
  | { reason: "unreachable" }
  /** `short` is how many points are missing; `sigilOnly` when points are left but only for the Sigil's region. */
  | { reason: "points"; short: number; sigilOnly: boolean };

/** `path` is what taking the node takes, first step first: empty when it is held or can't be reached. */
export type Route = { path: number[]; refusal: Refusal | null };

/** The shortest way to a node from what the hull holds, and why it can't be taken if it can't. */
export function routeTo(index: AtlasIndex, progression: OpenProgression, id: number): Route {
  const node = index.nodes.get(id);
  if (!node) return { path: [], refusal: { reason: "unreachable" } };
  const held = progression.nodes;
  let reach = reachOf(index, held);
  if (reach.taken.has(id)) return { path: [], refusal: null };
  if (!node.enabled) return { path: [], refusal: { reason: "disabled" } };
  const heldRival = node.rivals.find((rival) => reach.taken.has(rival));
  if (heldRival !== undefined) return { path: [], refusal: { reason: "rival", rival: heldRival } };
  // The way there can't pass through what the node itself rules out.
  if (node.rivals.length > 0) reach = reachFrom(index, held, node.rivals);
  if (!reach.distance.has(id)) return { path: [], refusal: { reason: "unreachable" } };
  const shortest = payFor(index, progression, id, reach);
  // The points a Sigil gives pay in its region alone, so a longer way through it can cost less.
  const region = budgetOf(index, progression).sigilRegion;
  if (shortest.refusal?.reason !== "points" || region === null) return shortest;
  const throughRegion = payFor(index, progression, id, reachThrough(index, reach, region));
  return throughRegion.refusal ? shortest : throughRegion;
}

/** `reach` again, by the ways that take the fewest nodes outside a region, then the fewest nodes. */
function reachThrough(index: AtlasIndex, reach: Reach, region: string): Reach {
  const OUTSIDE = 10_000;
  const distance = new Map<number, number>();
  const from = new Map<number, number>();
  const queue = [...reach.taken].filter((id) => index.nodes.has(id));
  for (const id of queue) distance.set(id, 0);
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!;
    for (const neighbour of index.nodes.get(id)!.neighbours) {
      const node = index.nodes.get(neighbour);
      if (!node?.enabled || reach.barred.has(neighbour) || reach.taken.has(neighbour)) continue;
      const cost = distance.get(id)! + 1 + (node.region === region ? 0 : OUTSIDE);
      if (cost >= (distance.get(neighbour) ?? Infinity)) continue;
      distance.set(neighbour, cost);
      from.set(neighbour, id);
      queue.push(neighbour);
    }
  }
  return { ...reach, distance, from };
}

/** The way `reach` has to a node, and why the hull can't take it if it can't. */
function payFor(index: AtlasIndex, progression: OpenProgression, id: number, reach: Reach): Route {
  const held = progression.nodes;
  const path: number[] = [];
  for (let at = id; !reach.taken.has(at); at = reach.from.get(at)!) path.unshift(at);
  const inPath = new Set(path);
  for (const each of path) {
    const rival = index.nodes.get(each)!.rivals.find((other) => inPath.has(other));
    if (rival !== undefined) return { path: [], refusal: { reason: "rival", rival } };
  }
  const nodes = [...held, ...path.map((each) => ({ id: each, choice: 0 }))];
  const over = overBudget(index, progression, nodes);
  if (!over.total && !over.outside) return { path, refusal: null };
  const budget = budgetOf(index, progression);
  const inside = path.filter((each) => index.nodes.get(each)!.region === budget.sigilRegion).length;
  const needed = path.length - Math.min(inside, budget.sigilOnly);
  return { path, refusal: { reason: "points", short: Math.max(1, needed - budget.anywhere), sigilOnly: !over.total } };
}

/** The held nodes still joined to the start when `without` goes. */
function connected(index: AtlasIndex, held: readonly OpenAtlasNode[], without: number | null = null): Set<number> {
  const ids = new Set(held.map((node) => node.id));
  if (without !== null) ids.delete(without);
  const seen = new Set<number>();
  const queue = [index.atlas.startNode];
  while (queue.length > 0) {
    for (const neighbour of index.nodes.get(queue.pop()!)?.neighbours ?? []) {
      if (!ids.has(neighbour) || seen.has(neighbour)) continue;
      seen.add(neighbour);
      queue.push(neighbour);
    }
  }
  return seen;
}

/** What goes back when a held node does: itself, then every node it alone joins to the start. */
export function returnedWith(index: AtlasIndex, progression: OpenProgression, id: number): number[] {
  if (!progression.nodes.some((held) => held.id === id)) return [];
  const kept = connected(index, progression.nodes, id);
  return [id, ...progression.nodes.map((held) => held.id).filter((each) => each !== id && !kept.has(each))];
}

// ---- Edits ------------------------------------------------------------------------------------------

/** The stat last picked in each region, by its module type: what the next node there starts with. */
export type Picks = Readonly<Record<string, number>>;

/** The choice a node takes: the region's last pick, else the default; 0 where there is nothing to pick. */
export function choiceFor(node: CatalogAtlasNode, picks: Picks): number {
  if (node.choices.length === 0) return 0;
  const picked = picks[node.region];
  return picked !== undefined && node.choices.includes(picked) ? picked : node.choices[0]!;
}

/** The last pick per region that the held nodes themselves show, for a fit just opened. */
export function picksOf(index: AtlasIndex, progression: OpenProgression): Picks {
  const picks: Record<string, number> = {};
  for (const held of progression.nodes) {
    const node = index.nodes.get(held.id);
    if (node?.choices.includes(held.choice)) picks[node.region] = held.choice;
  }
  return picks;
}

function withNodes(index: AtlasIndex, progression: OpenProgression, nodes: OpenAtlasNode[]): OpenProgression {
  return { ...progression, nodes, atlasRevision: nodes.length > 0 ? index.atlas.revision : 0 };
}

function sameNodes(a: readonly OpenAtlasNode[], b: readonly OpenAtlasNode[]): boolean {
  return a.length === b.length && a.every((node, i) => node.id === b[i]!.id && node.choice === b[i]!.choice);
}

/** Why the engine would refuse the progression, or null: ProgressionRules' checks in its order. */
export function problemOf(index: AtlasIndex, progression: OpenProgression): "revision" | "node" | "rival" | "path" | "points" | null {
  const { nodes } = progression;
  if (nodes.length > 0 && progression.atlasRevision !== index.atlas.revision) return "revision";
  const ids = new Set(nodes.map((held) => held.id));
  if (ids.size !== nodes.length) return "node";
  for (const held of nodes) {
    const node = index.nodes.get(held.id);
    if (!node?.enabled || held.id === index.atlas.startNode || !acceptsChoice(node, held.choice)) return "node";
    if (node.rivals.some((rival) => ids.has(rival))) return "rival";
  }
  if (connected(index, nodes).size !== nodes.length) return "path";
  const over = overBudget(index, progression, nodes);
  return over.total || over.outside ? "points" : null;
}

const acceptsChoice = (node: CatalogAtlasNode, choice: number) => (node.choices.length === 0 ? choice === 0 : node.choices.includes(choice));

/** The newest nodes nothing else depends on go back until the rest fit the points (RefundToBudget). */
function toBudget(index: AtlasIndex, progression: OpenProgression, held: OpenAtlasNode[]): OpenAtlasNode[] {
  let nodes = held;
  for (;;) {
    const over = overBudget(index, progression, nodes);
    if (!over.total && !over.outside) return nodes;
    const { sigilRegion } = budgetOf(index, progression, nodes);
    const isLeaf = (node: OpenAtlasNode) => connected(index, nodes, node.id).size === nodes.length - 1;
    const newest = [...nodes].reverse();
    // With room left in the Sigil's region, only a node outside it frees a point that is missing.
    const goes = (over.outside ? newest.find((node) => index.nodes.get(node.id)?.region !== sigilRegion && isLeaf(node)) : undefined) ?? newest.find(isLeaf) ?? newest[0]!;
    nodes = nodes.filter((node) => node !== goes);
  }
}

/**
 * What is still legal of a progression picked on another revision of the tree, or damaged: known nodes, one
 * of each, no rivals (the older stays), joined to the start, within the points. The same object when all is well.
 */
export function settle(index: AtlasIndex, progression: OpenProgression): OpenProgression {
  if (problemOf(index, progression) === null) return progression;
  const kept: OpenAtlasNode[] = [];
  const ids = new Set<number>();
  for (const held of progression.nodes) {
    const node = index.nodes.get(held.id);
    if (!node?.enabled || held.id === index.atlas.startNode || ids.has(held.id) || node.rivals.some((rival) => ids.has(rival))) continue;
    ids.add(held.id);
    kept.push(acceptsChoice(node, held.choice) ? held : { id: held.id, choice: choiceFor(node, {}) });
  }
  const joined = connected(index, kept);
  return withNodes(index, progression, toBudget(index, progression, kept.filter((held) => joined.has(held.id))));
}

/** Takes a node and the shortest way to it. The same object when it can't be taken. */
export function take(index: AtlasIndex, progression: OpenProgression, id: number, picks: Picks = {}): OpenProgression {
  const current = settle(index, progression);
  const { path, refusal } = routeTo(index, current, id);
  if (refusal !== null || path.length === 0) return progression;
  return withNodes(index, current, [...current.nodes, ...path.map((each) => ({ id: each, choice: choiceFor(index.nodes.get(each)!, picks) }))]);
}

/** Returns a node and what depends on it. */
export function giveBack(index: AtlasIndex, progression: OpenProgression, id: number): OpenProgression {
  const current = settle(index, progression);
  const gone = new Set(returnedWith(index, current, id));
  if (gone.size === 0) return current;
  return withNodes(index, current, current.nodes.filter((held) => !gone.has(held.id)));
}

export function choose(index: AtlasIndex, progression: OpenProgression, id: number, choice: number): OpenProgression {
  const current = settle(index, progression);
  const node = index.nodes.get(id);
  if (!node?.choices.includes(choice) || !current.nodes.some((held) => held.id === id && held.choice !== choice)) return current;
  return withNodes(index, current, current.nodes.map((held) => (held.id === id ? { id, choice } : held)));
}

/** Sets the level by its XP; nodes its points no longer cover go back, newest first. */
export function setLevel(index: AtlasIndex, progression: OpenProgression, level: number): OpenProgression {
  if (!Number.isFinite(level)) return progression;
  const { atlas } = index;
  const clamped = Math.min(atlas.maxLevel, Math.max(1, Math.trunc(level)));
  if (clamped === levelOf(atlas, progression.xp)) return progression;
  return settle(index, { ...progression, xp: atlas.levelXp[clamped - 1] ?? 0 });
}

/** One of the game's example builds in place of the nodes held, raising the level when it needs more points. */
export function loadExample(index: AtlasIndex, progression: OpenProgression, exampleId: string): OpenProgression {
  const { atlas } = index;
  const example = atlas.examples.find((each) => each.id === exampleId);
  if (!example) return progression;
  const level = Math.max(levelOf(atlas, progression.xp), Math.ceil(example.nodes.length / atlas.pointsPerLevel));
  const xp = level > levelOf(atlas, progression.xp) ? (atlas.levelXp[level - 1] ?? progression.xp) : progression.xp;
  const next = settle(index, withNodes(index, { ...progression, xp }, example.nodes.map((node) => ({ ...node }))));
  return next.xp === progression.xp && sameNodes(next.nodes, progression.nodes) ? progression : next;
}

// ---- Reading a build ----------------------------------------------------------------------------------

/** What a node gives: its own words, or its choice's. */
export function effectsOf(index: AtlasIndex, node: CatalogAtlasNode, choice: number): string[] {
  const picked = index.stats.get(choice);
  return node.choices.length > 0 ? (picked ? [picked.text] : []) : node.effects;
}

/** A small node's text with its amount taken `count` times. */
function multiplied(stat: CatalogAtlasStat, count: number): string {
  const total = String(Math.round(stat.amount * count * 100) / 100);
  const amount = String(stat.amount);
  const at = stat.text.search(new RegExp(`(?<![\\d.])${amount.replace(".", "\\.")}(?![\\d.]*\\d)`));
  return at < 0 ? `${count}× ${stat.text}` : stat.text.slice(0, at) + total + stat.text.slice(at + amount.length);
}

export type RegionSummary = {
  moduleType: string;
  name: string;
  hue: string;
  points: number;
  /** How many of a module's modifiers these points switch on; null for the core, which has no modules. */
  modifiers: number | null;
};
export type BuildSummary = {
  /** Regions with points, most first. */
  regions: RegionSummary[];
  /** Keystones, then notables, in the order taken. */
  named: CatalogAtlasNode[];
  /** Small nodes added up by stat, most nodes first. */
  small: { id: number; text: string; count: number; hue: string }[];
};

export function summarize(index: AtlasIndex, held: readonly OpenAtlasNode[]): BuildSummary {
  const points = new Map<string, number>();
  const totals = new Map<number, { count: number; region: string }>();
  const named: CatalogAtlasNode[] = [];
  for (const { id, choice } of held) {
    const node = index.nodes.get(id);
    if (!node) continue;
    points.set(node.region, (points.get(node.region) ?? 0) + 1);
    const stat = node.stat ?? choice;
    if (node.kind !== "Small") named.push(node);
    else if (index.stats.has(stat)) totals.set(stat, { count: (totals.get(stat)?.count ?? 0) + 1, region: totals.get(stat)?.region ?? node.region });
  }
  const hue = (region: string) => index.regions.get(region)?.hue ?? "#ffffff";
  return {
    regions: [...points]
      .map(([moduleType, count]) => ({
        moduleType,
        name: index.regions.get(moduleType)?.name ?? moduleType.toUpperCase(),
        hue: hue(moduleType),
        points: count,
        modifiers: moduleType === CORE ? null : index.atlas.modifierUnlockPoints.filter((needed) => count >= needed).length,
      }))
      .sort((a, b) => b.points - a.points),
    named: [...named.filter((node) => node.kind === "Keystone"), ...named.filter((node) => node.kind !== "Keystone")],
    small: [...totals].map(([id, { count, region }]) => ({ id, count, text: multiplied(index.stats.get(id)!, count), hue: hue(region) })).sort((a, b) => b.count - a.count),
  };
}

/**
 * Every word of the search in a node's name, region or text. Enabled nodes; keystones and notables first, then
 * the nearest to what `held` holds: many small nodes read alike, and the near ones are the likely picks.
 */
export function searchAtlas(index: AtlasIndex, query: string, held: readonly OpenAtlasNode[] = []): CatalogAtlasNode[] {
  const words = query.trim().toUpperCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const rank = (node: CatalogAtlasNode) => (node.kind === "Keystone" ? 0 : node.kind === "Notable" ? 1 : 2);
  const { distance } = reachOf(index, held);
  const steps = (node: CatalogAtlasNode) => distance.get(node.id) ?? index.atlas.nodes.length;
  return index.atlas.nodes
    .filter((node) => {
      if (!node.enabled || node.id === index.atlas.startNode) return false;
      const choices = node.choices.flatMap((id) => index.stats.get(id) ?? []).flatMap((stat) => [stat.name, stat.text]);
      const text = [node.name, node.kind, index.regions.get(node.region)?.name ?? "", ...node.effects, ...node.drawbacks, ...choices].join(" ").toUpperCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) => rank(a) - rank(b) || steps(a) - steps(b));
}

/** The keystone or notable drawn nearest to a small node: what tells it from the others of its name. */
export function landmarkOf(index: AtlasIndex, node: CatalogAtlasNode): CatalogAtlasNode | null {
  if (node.kind !== "Small") return null;
  let nearest: CatalogAtlasNode | null = null;
  let best = Infinity;
  for (const other of index.atlas.nodes) {
    if (other.kind !== "Keystone" && other.kind !== "Notable") continue;
    const distance = (other.x - node.x) ** 2 + (other.y - node.y) ** 2;
    if (distance < best) [best, nearest] = [distance, other];
  }
  return nearest;
}

/** The game's ModuleType order: how it settles a tie between two regions. */
const MODULE_TYPES = ["Turret", "Shield", "Propulsion", "Drone", "Hull", "Tactical", "Missile", "Mining", "Armor", "Utility"];

/** The region holding most nodes (DominantRegion), or null with none outside the core. */
export function topRegion(index: AtlasIndex, ids: readonly number[]): CatalogAtlasRegion | null {
  const points = new Map<string, number>();
  for (const id of ids) {
    const region = index.nodes.get(id)?.region;
    if (region && region !== CORE) points.set(region, (points.get(region) ?? 0) + 1);
  }
  const order = (moduleType: string) => (MODULE_TYPES.indexOf(moduleType) + 1 || MODULE_TYPES.length + 1);
  const [top] = [...points].sort((a, b) => b[1] - a[1] || order(a[0]) - order(b[0]));
  return top ? (index.regions.get(top[0]) ?? null) : null;
}

/** The small tag on a card, "<REGION> <LEVEL>"; null with no nodes to name a region by, or no catalog. */
export function atlasTag(atlas: CatalogAtlas | null, ids: readonly number[] | null, xp: number | null): string | null {
  const region = atlas && ids ? topRegion(indexAtlas(atlas), ids) : null;
  if (!atlas || !region) return null;
  return xp === null ? region.name : `${region.name} ${levelOf(atlas, xp)}`;
}

/** The progression a fit holds, or null when its JSON has none that can be read. A stored fit's shape isn't trusted. */
export function readProgression(fit: unknown): OpenProgression | null {
  const value = (fit as { progression?: unknown } | null)?.progression as Partial<Record<keyof OpenProgression, unknown>> | null | undefined;
  if (!value || typeof value !== "object" || !Number.isSafeInteger(value.xp) || !Array.isArray(value.nodes)) return null;
  const nodes = value.nodes.slice(0, MAX_READ) as Partial<OpenAtlasNode>[];
  if (!nodes.every((node) => Number.isInteger(node?.id) && Number.isInteger(node?.choice))) return null;
  return {
    xp: value.xp as number,
    atlasRevision: Number.isInteger(value.atlasRevision) ? (value.atlasRevision as number) : 0,
    nodes: nodes.map((node) => ({ id: node.id!, choice: node.choice! })),
    sigilPoints: Number.isInteger(value.sigilPoints) ? Math.max(0, value.sigilPoints as number) : 0,
    sigilRegion: typeof value.sigilRegion === "string" ? value.sigilRegion : null,
  };
}
/** The most nodes the game lets a hull hold (Constants.maxAtlasAllocations). */
const MAX_READ = 120;

export type AtlasCompareRow = { id: string; label: string; a: string; b: string; differs: boolean };

/** Two builds side by side: level, points by region, then the keystones and notables only one of them holds. Empty when neither has a node or a level. */
export function compareAtlas(atlas: CatalogAtlas, a: OpenProgression | null, b: OpenProgression | null): AtlasCompareRow[] {
  const index = indexAtlas(atlas);
  const sides = [a, b];
  if (!sides.some((side) => side && (side.nodes.length > 0 || levelOf(atlas, side.xp) > 1))) return [];
  const row = (id: string, label: string, text: (side: OpenProgression, summary: BuildSummary) => string): AtlasCompareRow => {
    const [left, right] = sides.map((side) => (side ? text(side, summarize(index, side.nodes)) : "—")) as [string, string];
    return { id, label, a: left, b: right, differs: left !== right };
  };
  const rows = [row("level", "SHIP LEVEL", (side) => String(levelOf(atlas, side.xp)))];
  const summaries = sides.map((side) => summarize(index, side?.nodes ?? []));
  for (const region of atlas.regions) {
    if (!summaries.some((summary) => summary.regions.some((each) => each.moduleType === region.moduleType))) continue;
    rows.push(row(region.moduleType, `${region.name} POINTS`, (_, summary) => String(summary.regions.find((each) => each.moduleType === region.moduleType)?.points ?? 0)));
  }
  const names = new Map(summaries.flatMap((summary) => summary.named).map((node) => [node.id, node]));
  for (const node of names.values()) {
    const held = row(`node:${node.id}`, node.name, (_, summary) => (summary.named.includes(node) ? "HELD" : "NO"));
    if (held.differs) rows.push(held);
  }
  return rows;
}
