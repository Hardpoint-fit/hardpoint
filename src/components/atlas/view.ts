// Where the Atlas map is looking: the tree point at the middle of the canvas and how many pixels one tree
// unit takes. Pure, so panning, zooming and hit tests are tested without a canvas.
import type { CatalogAtlas, CatalogAtlasNode, CatalogAtlasPosition } from "#/lib/engine/types";

export type View = { x: number; y: number; scale: number };
export type Size = { width: number; height: number };
export type Point = { x: number; y: number };

export const MAX_SCALE = 1.1;
/** Nodes this close to the pointer, in pixels, can be hit; the nearest one is. */
export const REACH = { mouse: 14, touch: 26 };

export const toScreen = (view: View, size: Size, at: CatalogAtlasPosition): Point => ({ x: size.width / 2 + (at.x - view.x) * view.scale, y: size.height / 2 + (at.y - view.y) * view.scale });
export const toTree = (view: View, size: Size, at: Point): Point => ({ x: view.x + (at.x - size.width / 2) / view.scale, y: view.y + (at.y - size.height / 2) / view.scale });

const bounds = new WeakMap<CatalogAtlas, { points: CatalogAtlasPosition[] }>();
/** The whole tree with its region labels. */
export function treePoints(atlas: CatalogAtlas): CatalogAtlasPosition[] {
  let held = bounds.get(atlas);
  if (!held) bounds.set(atlas, (held = { points: [...atlas.nodes, ...atlas.regions.flatMap((region) => region.labels)] }));
  return held.points;
}

/** The view that shows all the points with `padding` pixels around them. */
export function fitView(points: readonly CatalogAtlasPosition[], size: Size, padding = 28): View {
  if (points.length === 0 || size.width <= 0 || size.height <= 0) return { x: 0, y: 0, scale: 0.08 };
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const { x, y } of points) {
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const room = (length: number) => Math.max(1, length - 2 * padding);
  const scale = Math.min(room(size.width) / Math.max(1, right - left), room(size.height) / Math.max(1, bottom - top), MAX_SCALE / 2);
  return { x: (left + right) / 2, y: (top + bottom) / 2, scale };
}

/** Keeps the zoom between the whole tree and MAX_SCALE, and the middle of the view on the tree. */
export function clampView(view: View, atlas: CatalogAtlas, size: Size): View {
  const whole = fitView(treePoints(atlas), size);
  const scale = Math.min(MAX_SCALE, Math.max(whole.scale * 0.8, view.scale));
  const half = 5000;
  return { x: Math.min(half, Math.max(-half, view.x)), y: Math.min(half, Math.max(-half, view.y)), scale };
}

export function panBy(view: View, dx: number, dy: number): View {
  return { ...view, x: view.x - dx / view.scale, y: view.y - dy / view.scale };
}

/** Zooms by `factor`, keeping the tree point under `at` where it is. */
export function zoomAt(view: View, atlas: CatalogAtlas, size: Size, at: Point, factor: number): View {
  const { scale } = clampView({ ...view, scale: view.scale * factor }, atlas, size);
  const under = toTree(view, size, at);
  return clampView({ x: under.x - (at.x - size.width / 2) / scale, y: under.y - (at.y - size.height / 2) / scale, scale }, atlas, size);
}

/** The node nearest to a pixel, within `reach` pixels of it. */
export function nodeAt(atlas: CatalogAtlas, view: View, size: Size, at: Point, reach: number): CatalogAtlasNode | null {
  const { x, y } = toTree(view, size, at);
  let nearest: CatalogAtlasNode | null = null;
  let best = (reach / view.scale) ** 2;
  for (const node of atlas.nodes) {
    const distance = (node.x - x) ** 2 + (node.y - y) ** 2;
    if (distance <= best) {
      best = distance;
      nearest = node;
    }
  }
  return nearest;
}
