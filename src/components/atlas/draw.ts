// Draws the Atlas on a canvas: edges, then nodes in their region's color, then names. What is held is
// bright, the way to the node under the pointer is outlined, and a search dims everything it didn't find.
import type { CatalogAtlasNode } from "#/lib/engine/types";
import type { AtlasIndex } from "./atlas";
import { toScreen, type Size, type View } from "./view";

export type Marks = {
  held: ReadonlySet<number>;
  /** The nodes the active node would take or return, and what to say about them. */
  marked: ReadonlySet<number>;
  tone: "take" | "refuse" | "return";
  active: number | null;
  /** What a search found; null without one. */
  lit: ReadonlySet<number> | null;
};

const TONES = { take: "#00ff6f", refuse: "#ff4444", return: "#fac614" } as const;
/** Node radii in tree units, and the least pixels they are drawn at. */
const RADII: Record<string, [number, number]> = { Small: [17, 1.3], Notable: [27, 2.4], Keystone: [38, 3.4], Start: [44, 4] };
/** From this many pixels per tree unit, keystones and then notables carry their names. */
const NAMES_AT: Record<string, number> = { Keystone: 0.17, Notable: 0.3 };

type Edge = [CatalogAtlasNode, CatalogAtlasNode];
const edges = new WeakMap<AtlasIndex, Edge[]>();
function edgesOf(index: AtlasIndex): Edge[] {
  let list = edges.get(index);
  if (!list) {
    list = index.atlas.nodes.flatMap((node) => node.neighbours.flatMap((id): Edge[] => (id > node.id && index.nodes.has(id) ? [[node, index.nodes.get(id)!]] : [])));
    edges.set(index, list);
  }
  return list;
}

export function drawAtlas(ctx: CanvasRenderingContext2D, index: AtlasIndex, view: View, size: Size, marks: Marks, font: string): void {
  const { held, marked, lit, active } = marks;
  const start = index.atlas.startNode;
  const isHeld = (id: number) => id === start || held.has(id);
  const on = (id: number) => isHeld(id) || marked.has(id);
  const at = (point: { x: number; y: number }) => toScreen(view, size, point);
  const visible = (x: number, y: number, margin = 60) => x > -margin && y > -margin && x < size.width + margin && y < size.height + margin;
  const hue = (node: CatalogAtlasNode) => index.regions.get(node.region)?.hue ?? "#ffffff";
  ctx.clearRect(0, 0, size.width, size.height);
  ctx.lineCap = "round";

  const stroke = (list: Edge[], color: string, width: number) => {
    ctx.beginPath();
    for (const [from, to] of list) {
      const a = at(from);
      const b = at(to);
      if (!visible(a.x, a.y, 200) && !visible(b.x, b.y, 200)) continue;
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  };
  const all = edgesOf(index);
  stroke(all, lit ? "rgba(255,255,255,0.07)" : "rgba(255,255,255,0.16)", Math.max(0.6, 3 * view.scale));
  const heldEdges = new Map<string, Edge[]>();
  const markedEdges: Edge[] = [];
  for (const edge of all) {
    const [from, to] = edge;
    if (isHeld(from.id) && isHeld(to.id)) {
      const color = hue(from.id === start ? to : from);
      heldEdges.set(color, [...(heldEdges.get(color) ?? []), edge]);
    }
    if ((marked.has(from.id) || marked.has(to.id)) && on(from.id) && on(to.id)) markedEdges.push(edge);
  }
  for (const [color, list] of heldEdges) stroke(list, color, Math.max(1.6, 9 * view.scale));
  stroke(markedEdges, TONES[marks.tone], Math.max(1.6, 7 * view.scale));

  for (const node of index.atlas.nodes) {
    const { x, y } = at(node);
    if (!visible(x, y)) continue;
    const [units, least] = RADII[node.kind] ?? RADII.Small!;
    const found = lit?.has(node.id) ?? false;
    const radius = Math.max(least, units * view.scale) * (found && view.scale < 0.2 ? 1.6 : 1);
    ctx.beginPath();
    if (node.kind === "Keystone") {
      ctx.moveTo(x, y - radius * 1.25);
      ctx.lineTo(x + radius * 1.25, y);
      ctx.lineTo(x, y + radius * 1.25);
      ctx.lineTo(x - radius * 1.25, y);
      ctx.closePath();
    } else ctx.arc(x, y, radius, 0, Math.PI * 2);
    const bright = isHeld(node.id) || found;
    ctx.fillStyle = "#000";
    ctx.globalAlpha = 1;
    ctx.fill();
    ctx.globalAlpha = bright ? 1 : !node.enabled ? 0.12 : lit ? 0.16 : node.kind === "Small" ? 0.42 : 0.6;
    ctx.fillStyle = node.enabled ? hue(node) : "#888";
    ctx.fill();
    ctx.globalAlpha = 1;
    if (marked.has(node.id) || node.id === active) {
      ctx.strokeStyle = marked.has(node.id) ? TONES[marks.tone] : "#fff";
      ctx.lineWidth = node.id === active ? 3 : 1.5;
      ctx.stroke();
    } else if (isHeld(node.id)) {
      ctx.strokeStyle = "rgba(255,255,255,0.9)";
      ctx.lineWidth = Math.max(0.6, 4 * view.scale);
      ctx.stroke();
    }
  }

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  // Every name sits on a black outline, so an edge behind it doesn't cut it.
  const name = (text: string, x: number, y: number, color: string) => {
    ctx.strokeStyle = "rgba(0,0,0,0.9)";
    ctx.lineWidth = 4;
    ctx.lineJoin = "round";
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  };
  ctx.font = `${Math.round(Math.min(26, Math.max(10, 190 * view.scale)))}px ${font}`;
  for (const region of index.atlas.regions) {
    for (const label of region.labels) {
      const { x, y } = at(label);
      // At the whole tree's zoom a label near the edge is pulled in rather than cut.
      const half = ctx.measureText(region.name).width / 2 + 4;
      const pulled = x > 0 && x < size.width ? Math.min(size.width - half, Math.max(half, x)) : x;
      if (visible(x, y, 120)) name(region.name, pulled, y, region.hue);
    }
  }
  ctx.font = `11px ${font}`;
  // Where two names would overlap, the one that matters more is drawn and the other left out.
  const weight = (node: CatalogAtlasNode) => (node.id === active ? 8 : 0) + (isHeld(node.id) ? 4 : 0) + (lit?.has(node.id) ? 2 : 0) + (node.kind === "Keystone" ? 1 : 0);
  const named = index.atlas.nodes.flatMap((node) => {
    const from = NAMES_AT[node.kind];
    if (from === undefined || (view.scale < from && node.id !== active)) return [];
    const { x, y } = at(node);
    return visible(x, y) ? [{ node, x, y: y + (RADII[node.kind]?.[0] ?? 20) * view.scale * 1.25 + 10, half: ctx.measureText(node.name).width / 2 + 3 }] : [];
  });
  const drawn: typeof named = [];
  for (const each of named.sort((a, b) => weight(b.node) - weight(a.node))) {
    if (drawn.some((other) => Math.abs(other.y - each.y) < 13 && Math.abs(other.x - each.x) < other.half + each.half)) continue;
    drawn.push(each);
    ctx.globalAlpha = isHeld(each.node.id) || lit?.has(each.node.id) || each.node.id === active ? 1 : lit ? 0.3 : 0.75;
    name(each.node.name, each.x, each.y, isHeld(each.node.id) ? "#fff" : "#d9d9d9");
  }
  ctx.globalAlpha = 1;
}
