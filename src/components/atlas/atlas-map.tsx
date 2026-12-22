"use client";

// The Atlas as a map: drag to pan, wheel or pinch to zoom, the pointer or the keyboard to look around. It
// draws what it is told is held and marked, and says which node the pointer is on and which was picked; what
// that does is its owner's. The wheel scrolls the page until the map has focus.
import { useCallback, useEffect, useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { AtlasIndex } from "./atlas";
import { drawAtlas, type Marks } from "./draw";
import { REACH, clampView, fitView, nodeAt, panBy, treePoints, zoomAt, type Point, type Size, type View } from "./view";

/** A node to bring to the middle, or null for the whole build; a new object asks again for the same one. */
export type MapFocus = { id: number | null };

const STEP = 60;
const DRAG = 5;

export function AtlasMap({
  index,
  marks,
  focus,
  label,
  onHover,
  onPick,
}: {
  index: AtlasIndex;
  marks: Marks;
  focus: MapFocus | null;
  label: string;
  onHover: (id: number | null) => void;
  onPick: (id: number | null, touch: boolean) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<View | null>(null);
  const size = useRef<Size>({ width: 0, height: 0 });
  const frame = useRef(0);
  const pointers = useRef(new Map<number, Point>());
  /** Set once the press has moved too far to be a click, or a second finger came down. */
  const dragged = useRef(false);
  /** Where the mouse rests on the map: zooming and panning by key change what is under it. */
  const mouse = useRef<Point | null>(null);
  const lastPick = useRef<{ id: number | null; at: number }>({ id: null, at: 0 });
  const latest = useRef({ index, marks, onHover });
  latest.current = { index, marks, onHover };

  const redraw = useCallback(() => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const ctx = canvas.current?.getContext("2d");
      if (!ctx || !canvas.current || !view.current) return;
      const ratio = window.devicePixelRatio || 1;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      drawAtlas(ctx, latest.current.index, view.current, size.current, latest.current.marks, getComputedStyle(canvas.current).fontFamily);
    });
  }, []);
  useEffect(redraw, [marks, index, redraw]);

  const move = useCallback(
    (next: View) => {
      const { index, onHover } = latest.current;
      view.current = clampView(next, index.atlas, size.current);
      redraw();
      if (mouse.current && pointers.current.size === 0) onHover(nodeAt(index.atlas, view.current, size.current, mouse.current, REACH.mouse)?.id ?? null);
    },
    [redraw],
  );
  const showBuild = useCallback(() => {
    const { index, marks } = latest.current;
    const held = [index.atlas.startNode, ...marks.held].flatMap((id) => index.nodes.get(id) ?? []);
    move(fitView(held.length > 1 ? held : treePoints(index.atlas), size.current));
  }, [move]);
  const zoom = useCallback(
    (factor: number, at: Point = { x: size.current.width / 2, y: size.current.height / 2 }) => {
      if (view.current) move(zoomAt(view.current, latest.current.index.atlas, size.current, at, factor));
    },
    [move],
  );

  useEffect(() => {
    const element = canvas.current!;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      if (width === 0 || height === 0) return;
      const ratio = window.devicePixelRatio || 1;
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      size.current = { width, height };
      if (view.current) move(view.current);
      else showBuild();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    void document.fonts?.ready.then(redraw);
    // React's wheel listener is passive, and this one must stop the page from scrolling too.
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && document.activeElement !== element) return;
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      zoom(Math.exp(-Math.max(-120, Math.min(120, pixels)) * (event.ctrlKey ? 0.01 : 0.003)), { x: event.clientX - box.left, y: event.clientY - box.top });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      element.removeEventListener("wheel", onWheel);
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [move, redraw, showBuild, zoom]);

  useEffect(() => {
    if (!focus || !view.current) return;
    if (focus.id === null) return showBuild();
    const node = latest.current.index.nodes.get(focus.id);
    if (node) move({ x: node.x, y: node.y, scale: Math.max(view.current.scale, 0.32) });
  }, [focus, move, showBuild]);

  const pointOf = (event: ReactPointerEvent): Point => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const hit = (event: ReactPointerEvent): number | null =>
    view.current ? (nodeAt(index.atlas, view.current, size.current, pointOf(event), event.pointerType === "mouse" ? REACH.mouse : REACH.touch)?.id ?? null) : null;

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (pointers.current.size === 0) dragged.current = false;
    else dragged.current = true;
    pointers.current.set(event.pointerId, pointOf(event));
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const to = pointOf(event);
    const from = pointers.current.get(event.pointerId);
    mouse.current = event.pointerType === "mouse" ? to : null;
    if (!from) {
      if (event.pointerType === "mouse") onHover(hit(event));
      return;
    }
    if (!view.current) return;
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      const distance = (a: Point) => Math.max(1, Math.hypot(a.x - other.x, a.y - other.y));
      const middle = { x: (to.x + other.x) / 2, y: (to.y + other.y) / 2 };
      move(panBy(zoomAt(view.current, index.atlas, size.current, middle, distance(to) / distance(from)), (to.x - from.x) / 2, (to.y - from.y) / 2));
    } else {
      if (!dragged.current && Math.hypot(to.x - from.x, to.y - from.y) < DRAG) return;
      dragged.current = true;
      move(panBy(view.current, to.x - from.x, to.y - from.y));
    }
    pointers.current.set(event.pointerId, to);
  };
  const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!pointers.current.delete(event.pointerId) || dragged.current) return;
    const id = hit(event);
    // The second click of a double-click would undo the first.
    const again = id === lastPick.current.id && event.timeStamp - lastPick.current.at < 400;
    lastPick.current = { id, at: event.timeStamp };
    if (!again) onPick(id, event.pointerType !== "mouse");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLCanvasElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const pans: Record<string, [number, number]> = { ArrowLeft: [STEP, 0], ArrowRight: [-STEP, 0], ArrowUp: [0, STEP], ArrowDown: [0, -STEP] };
    const pan = pans[event.key];
    if (pan && view.current) move(panBy(view.current, pan[0], pan[1]));
    else if (event.key === "+" || event.key === "=") zoom(1.35);
    else if (event.key === "-") zoom(1 / 1.35);
    else if (event.key === "0") showBuild();
    else if (event.key === "Escape") event.currentTarget.blur();
    else {
      // The builder's own keys (R, Delete, Enter) act on the grid, not on what the map shows.
      if (event.key !== "Tab") event.stopPropagation();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <div className="atlas-map">
      <canvas
        ref={canvas}
        className="atlas-map__canvas"
        tabIndex={0}
        role="img"
        aria-label={label}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(event) => {
          pointers.current.delete(event.pointerId);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "mouse" || pointers.current.size > 0) return;
          mouse.current = null;
          onHover(null);
        }}
        onKeyDown={onKeyDown}
      />
      <div className="atlas-map__buttons">
        <button type="button" className="btn btn--quiet" aria-label="Zoom in" onClick={() => zoom(1.5)}>
          +
        </button>
        <button type="button" className="btn btn--quiet" aria-label="Zoom out" onClick={() => zoom(1 / 1.5)}>
          −
        </button>
        <button type="button" className="btn btn--quiet" onClick={showBuild}>
          BUILD
        </button>
        <button type="button" className="btn btn--quiet" onClick={() => move(fitView(treePoints(index.atlas), size.current))}>
          ALL
        </button>
      </div>
    </div>
  );
}
