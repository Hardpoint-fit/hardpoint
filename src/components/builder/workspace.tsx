"use client";

// The builder: the reducer's state drawn as the game's fitting panel. The palette feeds the grid by a click
// or tap on an item and then on the grid, by drag, or by Enter and the arrow keys; while an item is held the grid lights the empty
// hardpoints it needs and shows where it would land, green where the game would take it and red, with the
// reason, where it wouldn't (placement.ts); a refused drop changes nothing. Every change is evaluated live
// by the engine, and the result draws issues, conduit links, regalia groups, stats and rating. The fit
// autosaves to this browser; saving to the site needs sign-in. A bar at the foot of the window keeps undo,
// saving and what to do with the item in hand in reach wherever the page is scrolled.
//
// Touch: a finger down may be the start of a scroll, so nothing acts until it lifts in place (a "tap" drag),
// and a module is dragged only once it is selected (builder.css gives just that one touch-action: none).
import Link from "next/link";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { FittingGrid, ModifiedCellsLegend, gridBounds } from "#/components/grid/fitting-grid";
import { buildGridModel, type GridModule } from "#/components/grid/model";
import { Panel, buildLabel } from "#/components/ui";
import { Modifiers } from "#/components/fit/stats-table";
import { HullSpecs } from "#/components/fit/hull-specs";
import type { EvaluationResponse, GridModResult, OpenFit } from "#/lib/engine/types";
import { useEngine } from "#/lib/engine/use-engine";
import { CopyFitString } from "#/components/fit/copy-fit-string";
import type { BuilderStart } from "#/lib/site/loaders";
import { AtlasEditor } from "#/components/atlas/atlas-editor";
import { conversionNote, currentFit, type Conversion } from "#/lib/engine/legacy-fit";
import { autosave, bootDraft, browserStorage, clearDraft, draftSlot, writeTestFlight } from "./draft-storage";
import { SetBonusList } from "#/components/grid/module-special";
import { setSummaries, type SetSummary } from "#/components/grid/specials";
import { GridModPanel, REVERT, type GridModChoice, type GridTool } from "./grid-mod-panel";
import { createGridModsFetcher, currentAnswer, targetsOf, type GridModsFetcher, type GridModsState } from "./grid-mods";
import { BuilderBar } from "./builder-bar";
import { saveHandover } from "./save-handover";
import { FitDetails, ImportFit, useSaving, type BuilderAuth, type Navigate, type SavedState } from "./fit-details";
import { reduceHistory, startHistory, type History as FitHistory, type HistoryAction } from "./history";
import { HullPicker } from "./hull-picker";
import { Inspector } from "./inspector";
import { enumWords, roleName } from "./labels";
import { IDLE, createLiveEvaluator, fitKey, type LiveEvaluation, type LiveEvaluator } from "./live-evaluation";
import { Palette } from "./palette";
import { dropPreview, hardpointTargets, heldDef, heldModule, fitsAnywhere, nowhereReason } from "./placement";
import type { BuilderCatalog } from "./rules";
import { initialState, type BuilderState } from "./state";


type Boot = { state: BuilderState; notice: string | null; conversion: Conversion | null; restored: boolean };

/** The start the server chose, or this browser's autosave of it when that is newer work on the same fit. */
function boot(cat: BuilderCatalog, start: BuilderStart): Boot {
  const draft = bootDraft(browserStorage(), start);
  const from = draft ?? start;
  // Either may be from before the Atlas. The converted fit differs from what is saved, so it counts as unsaved.
  const converted = from.fit ? currentFit(from.fit, cat.catalog) : null;
  const conversion = converted?.conversion ?? draft?.conversion ?? null;
  const notes = [draft ? "RESTORED THE UNSAVED CHANGES KEPT IN THIS BROWSER." : start.note, conversion ? conversionNote(conversion) : null].filter((note) => note !== null);
  return { state: initialState(converted?.fit ?? null, from.meta), notice: notes.length > 0 ? notes.join(" ") : null, conversion, restored: draft !== null };
}

const snapshot = (state: Pick<BuilderState, "meta"> & { fit: unknown }) => JSON.stringify({ fit: state.fit, meta: state.meta });

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

const onControl = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.closest("button, a, input, select, textarea, [contenteditable]") !== null;
const isPaletteItem = (target: EventTarget | null) => target instanceof HTMLElement && target.closest("[data-palette-item]") !== null;

type Drag =
  /** An item on the move with the pointer. */
  | { mode: "palette" | "module" }
  /** Pressed, and not moved yet: a click so far. */
  | { mode: "pressedItem"; def: string; touch: boolean; x: number; y: number }
  | { mode: "pressedModule"; index: number; x: number; y: number; cell: { row: number; col: number } | null }
  /** A finger down on the grid: `act` runs if it lifts where it went down. */
  | { mode: "tap"; act: () => void; x: number; y: number };
const moving = (drag: Drag) => drag.mode === "palette" || drag.mode === "module";
const TAP_SLOP = 10;

/** Brings a part of the builder into view, unless enough of it already is. */
function bringIntoView(element: HTMLElement | null, always = false) {
  if (!element) return;
  const rect = element.getBoundingClientRect();
  // What the bar at the foot covers isn't in view. In one column nearly all of the grid must be: the spot
  // an item is offered may be anywhere on it. Beside the list, most of it is there already.
  const bottom = window.innerHeight - (document.querySelector<HTMLElement>(".builder-bar")?.offsetHeight ?? 0);
  const visible = Math.min(rect.bottom, bottom) - Math.max(rect.top, 0);
  if (!always && visible >= Math.min(rect.height, bottom) * (window.innerWidth <= 900 ? 0.95 : 0.6)) return;
  element.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

export function Workspace({ cat, start, auth, navigate }: { cat: BuilderCatalog; start: BuilderStart; auth: BuilderAuth; navigate: Navigate }) {
  const engine = useEngine();
  const [{ state: bootState, notice: bootNotice, conversion: bootConversion, restored }] = useState(() => boot(cat, start));
  // The credit is the fit this one was copied from, named on its first save. Importing a fit string or
  // starting over replaces what was copied, so either one drops it (history.ts), and undo brings it back.
  const [history, dispatch] = useReducer(
    (current: FitHistory, action: HistoryAction) => reduceHistory(cat, current, action),
    null,
    () => ({ ...startHistory(bootState, start.copiedFrom), ...saveHandover.read(start.fitId)?.steps }),
  );
  const { state, credit: copiedFrom } = history;
  const [saved, setSaved] = useState<SavedState>({ fitId: start.fitId, status: start.status, updatedAt: start.updatedAt });
  const [clean, setClean] = useState(() => snapshot(start));
  // A fit from before the Atlas is converted as it opens, so it can be saved at once; until something is
  // edited that is all it differs by, and there is nothing of the pilot's to keep in this browser.
  const [untouched, setUntouched] = useState(() => (restored ? null : snapshot(bootState)));
  const [conversion, setConversion] = useState(bootConversion);
  const [notice, setNotice] = useState<string | null>(bootNotice);
  const [picking, setPicking] = useState(false);
  const [importing, setImporting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [ghost, setGhost] = useState<{ x: number; y: number; name: string } | null>(null);
  // MODIFY GRID: the mode, its tool and a SKULD use waiting for its outcome. Presentation only: what a
  // tool may do comes from the engine (gridMods), what it did goes into the fit through the reducer.
  const [modifying, setModifying] = useState(false);
  const [tool, setTool] = useState<GridTool | null>(null);
  const [choice, setChoice] = useState<GridModChoice | null>(null);

  const fit = state.fit;
  const current = snapshot(state);
  const dirty = current !== clean;
  // The slot this session autosaves to: the unsaved one until the first save, then the fit's own.
  const [unsavedSlot] = useState(() => draftSlot(start.fitId, start.copiedFrom?.id ?? null));
  const slot = saved.fitId ?? unsavedSlot;

  // ---- Autosave to this browser ---------------------------------------------------------------
  useEffect(() => {
    const timer = setTimeout(() => autosave(browserStorage(), slot, { fit, meta: state.meta, dirty: dirty && current !== untouched, base: saved.updatedAt, conversion }), 400);
    return () => clearTimeout(timer);
  }, [fit, state.meta, dirty, current, untouched, conversion, saved, slot]);

  // ---- Live evaluation --------------------------------------------------------------------------
  const [evaluation, setEvaluation] = useState<LiveEvaluation>(IDLE);
  const evaluator = useRef<LiveEvaluator | null>(null);
  useEffect(() => {
    const created = createLiveEvaluator({ evaluate: (sent, signal) => engine.evaluate(sent, { signal }), onChange: setEvaluation });
    evaluator.current = created;
    return () => created.dispose();
  }, [engine]);
  useEffect(() => {
    evaluator.current?.request(fit);
  }, [fit, engine]);
  const key = useMemo(() => (fit ? fitKey(fit) : null), [fit]);

  // ---- MODIFY GRID: the engine's answer for the fit as it is now -------------------------------
  const [gridMods, setGridMods] = useState<GridModsState>({ status: "idle" });
  const gridModsFetcher = useRef<GridModsFetcher | null>(null);
  useEffect(() => {
    const created = createGridModsFetcher({ ask: (sent, signal) => engine.gridMods(sent, { signal }), onChange: setGridMods });
    gridModsFetcher.current = created;
    return () => created.dispose();
  }, [engine]);
  useEffect(() => {
    gridModsFetcher.current?.request(modifying ? fit : null);
    setChoice(null);
  }, [fit, modifying, engine]);
  const gridAnswer = modifying ? currentAnswer(gridMods, fit) : null;
  const gridConsumables = cat.catalog.gridConsumables ?? [];
  const result = evaluation.result && evaluation.result.key === key ? evaluation.result.response : null;

  // ---- The grid ---------------------------------------------------------------------------------
  const hull = fit ? cat.hulls.get(fit.hull.def) : undefined;
  const model = useMemo(
    () =>
      fit && hull
        ? buildGridModel({ hull, items: cat.items, regaliaSets: cat.regaliaSets, artifacts: cat.artifacts, ciphers: cat.ciphers, specials: cat.specials }, fit, result ? { issues: result.issues, conduits: result.conduits, regaliaSets: result.regaliaSets } : null)
        : null,
    [fit, hull, cat, result],
  );
  const preview = fit && state.held ? dropPreview(cat, fit, state.held) : null;
  const held = state.held;
  const heldItem = fit && held ? heldDef(fit, held) : null;
  const targets = useMemo(() => (fit && held && heldItem ? hardpointTargets(cat, fit, heldItem, heldModule(held)) : []), [cat, fit, held, heldItem]);
  const toolTargets = useMemo(() => (tool && tool !== REVERT ? targetsOf(gridAnswer, tool) : new Map()), [gridAnswer, tool]);
  const gridCols = hull?.cols ?? 1;
  const asCell = (index: number) => ({ row: Math.floor(index / gridCols), col: index % gridCols });
  const lit = !modifying
    ? targets
    : choice
      ? choice.results.map((result) => asCell(result.cell))
      : tool === REVERT
        ? (model?.modified ?? []).map(asCell)
        : [...toolTargets.keys()].map(asCell);
  /** A click on a grid cell while MODIFY GRID is open: apply the tool there, or ask SKULD's outcome. */
  const modifyAt = (cell: { row: number; col: number }) => {
    const index = cell.row * gridCols + cell.col;
    if (tool === REVERT) {
      if (model?.modified.includes(index)) dispatch({ type: "revertCell", cell: index });
      return;
    }
    const target = toolTargets.get(index);
    if (!target) return setChoice(null);
    if (target.results.length === 1) dispatch({ type: "modifyCell", cell: target.results[0]!.cell, slotType: target.results[0]!.slotType });
    else setChoice({ cell: index, results: target.results });
  };
  const chooseOutcome = (result: GridModResult) => {
    setChoice(null);
    dispatch({ type: "modifyCell", cell: result.cell, slotType: result.slotType });
  };
  const toggleModifying = () => {
    if (!modifying) dispatch({ type: "cancel" });
    setModifying(!modifying);
    setTool(null);
    setChoice(null);
  };
  const moduleName = useCallback((index: number) => (model?.modules[index]?.name ?? null), [model]);

  const gridRef = useRef<HTMLDivElement>(null);
  const itemsRef = useRef<HTMLDivElement>(null);
  const inspectorRef = useRef<HTMLDivElement>(null);
  const detailsRef = useRef<HTMLDivElement>(null);
  // An item taken by a click follows the mouse without a button down, until it is put down or cancelled.
  const carried = useRef(false);
  useEffect(() => {
    if (held) return;
    carried.current = false;
    setGhost(null);
  }, [held]);
  const live = useRef({ model, held: state.held, selected: state.selected, drag: null as Drag | null, modifying, choice: choice !== null });
  live.current.model = model;
  live.current.modifying = modifying;
  live.current.choice = choice !== null;
  live.current.held = state.held;
  live.current.selected = state.selected;

  const cellAt = useCallback((x: number, y: number) => {
    const element = gridRef.current?.querySelector<HTMLElement>(".fg");
    const current = live.current.model;
    if (!element || !current) return null;
    const rect = element.getBoundingClientRect();
    if (x < rect.left || y < rect.top || x >= rect.right || y >= rect.bottom) return null;
    const view = gridBounds(current, true);
    return {
      row: view.minRow + Math.floor(((y - rect.top) * view.rows) / rect.height),
      col: view.minCol + Math.floor(((x - rect.left) * view.cols) / rect.width),
    };
  }, []);

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const drag = live.current.drag;
      if (!drag) {
        if (!carried.current || !live.current.held || event.pointerType === "touch") return;
        // Off the grid it stays where it was last shown, which the bar's PLACE then uses.
        const cell = cellAt(event.clientX, event.clientY);
        if (cell) dispatch({ type: "hover", cell });
        setGhost((ghost) => (ghost ? { ...ghost, x: event.clientX, y: event.clientY } : ghost));
        return;
      }
      if (drag.mode === "tap") return;
      if (drag.mode === "pressedItem") {
        const across = Math.abs(event.clientX - drag.x);
        const down = Math.abs(event.clientY - drag.y);
        // A finger moving up or down is scrolling the list; the browser takes that over.
        if (Math.hypot(across, down) < (drag.touch ? TAP_SLOP : 4) || (drag.touch && down >= across)) return;
        live.current.drag = { mode: "palette" };
        dispatch({ type: "pickUp", def: drag.def });
        setGhost({ x: event.clientX, y: event.clientY, name: cat.items.get(drag.def)?.name ?? "" });
      }
      if (drag.mode === "pressedModule") {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 4) return;
        live.current.drag = { mode: "module" };
        dispatch({ type: "pickUpModule", index: drag.index, cell: drag.cell ?? undefined });
        setGhost({ x: event.clientX, y: event.clientY, name: live.current.model?.modules[drag.index]?.name ?? "" });
      }
      dispatch({ type: "hover", cell: cellAt(event.clientX, event.clientY) });
      setGhost((ghost) => (ghost ? { ...ghost, x: event.clientX, y: event.clientY } : ghost));
    };
    const up = (event: PointerEvent) => {
      const drag = live.current.drag;
      live.current.drag = null;
      if (!drag) return;
      if (drag.mode === "tap" || drag.mode === "pressedItem") {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) >= TAP_SLOP) return;
        if (drag.mode === "tap") return drag.act();
        const inHand = live.current.held?.source;
        if (inHand?.kind === "palette" && inHand.def === drag.def) return dispatch({ type: "cancel" });
        carried.current = true;
        dispatch({ type: "offer", def: drag.def });
        setGhost(drag.touch ? null : { x: event.clientX, y: event.clientY, name: cat.items.get(drag.def)?.name ?? "" });
        bringIntoView(gridRef.current);
        return;
      }
      setGhost(null);
      if (moving(drag)) dispatch({ type: "release" });
    };
    const cancel = () => {
      if (live.current.drag && moving(live.current.drag)) dispatch({ type: "cancel" });
      live.current.drag = null;
      setGhost(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
    };
  }, [cellAt, cat]);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      const letter = event.key.toLowerCase();
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !isTyping(event.target) && (letter === "z" || (letter === "y" && !event.shiftKey))) {
        dispatch({ type: letter === "y" || event.shiftKey ? "redo" : "undo" });
        event.preventDefault();
        return;
      }
      if (isTyping(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      // On a control, these keys are the control's own (press, delete text): never remove or drop.
      // A palette item is the exception for Enter and Space, which place what it put in hand.
      if (onControl(event.target) && ["Backspace", "Delete", " ", "Enter"].includes(event.key) && !(isPaletteItem(event.target) && event.key !== "Backspace" && event.key !== "Delete")) return;
      const held = live.current.held;
      const arrows: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
      if (event.key === "r" || event.key === "R") {
        dispatch({ type: "rotate" });
        event.preventDefault();
      } else if (event.key === "Escape" && live.current.choice) {
        setChoice(null);
      } else if (event.key === "Escape" && live.current.modifying && !held) {
        setModifying(false);
        setTool(null);
      } else if (event.key === "Escape") {
        dispatch({ type: "cancel" });
      } else if (held && arrows[event.key]) {
        const [rows, cols] = arrows[event.key]!;
        dispatch({ type: "moveCursor", rows, cols });
        event.preventDefault();
      } else if (held && (event.key === "Enter" || event.key === " ")) {
        dispatch({ type: "drop" });
        event.preventDefault();
      } else if (!held && event.key === "Enter" && event.target instanceof HTMLElement && event.target.dataset.module) {
        dispatch({ type: "pickUpModule", index: Number(event.target.dataset.module) });
        event.preventDefault();
      } else if (!held && (event.key === "Delete" || event.key === "Backspace") && typeof live.current.selected === "number") {
        dispatch({ type: "remove", index: live.current.selected });
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const onPalettePointer = (def: string, event: ReactPointerEvent<HTMLElement>) => {
    event.preventDefault();
    // preventDefault also keeps focus where it was, often the search field, which would then take R and
    // the other keys meant for the module in hand.
    if (isTyping(document.activeElement)) (document.activeElement as HTMLElement).blur();
    setModifying(false);
    live.current.drag = { mode: "pressedItem", def, touch: event.pointerType === "touch", x: event.clientX, y: event.clientY };
  };
  /** Runs `act` now for a mouse or pen, and for a finger when it lifts in place. */
  const press = (event: ReactPointerEvent<HTMLElement>, act: () => void) => {
    if (event.pointerType === "touch") live.current.drag = { mode: "tap", act, x: event.clientX, y: event.clientY };
    else act();
  };
  /** The held item, by click exactly where it is drawn, by tap over the cell touched. */
  const placeAt = (cell: { row: number; col: number }, event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === "touch") return press(event, () => dispatch({ type: "dropOver", cell }));
    dispatch({ type: "hover", cell });
    dispatch({ type: "drop" });
  };
  const onModulePointerDown = (module: GridModule, event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || live.current.drag) return;
    const cell = cellAt(event.clientX, event.clientY);
    if (state.held) {
      if (cell) placeAt(cell, event);
      return;
    }
    if (modifying) {
      // A module lies over its cells: in MODIFY GRID a click on it is a click on the cell beneath.
      if (cell) press(event, () => modifyAt(cell));
      return;
    }
    if (event.pointerType === "touch" && state.selected !== module.index) return press(event, () => dispatch({ type: "select", target: module.index }));
    dispatch({ type: "select", target: module.index });
    live.current.drag = { mode: "pressedModule", index: module.index, x: event.clientX, y: event.clientY, cell };
  };

  // ---- Starting points --------------------------------------------------------------------------
  const startOver = () => {
    if (!confirmReset) return setConfirmReset(true);
    setConfirmReset(false);
    clearDraft(browserStorage(), slot);
    setConversion(null);
    dispatch({ type: "reset" });
  };
  const onImported = (imported: typeof fit) => {
    if (!imported) return;
    dispatch({ type: "load", fit: imported });
    setConversion(null);
    setImporting(false);
    setNotice("FIT STRING IMPORTED.");
  };

  const saving = useSaving({
    fit,
    meta: state.meta,
    forkedFrom: copiedFrom?.id ?? null,
    saved,
    dirty,
    onSaved: (next) => {
      if (saved.fitId === null) clearDraft(browserStorage(), unsavedSlot);
      saveHandover.begin(next.fitId!, { past: history.past, future: history.future });
      setSaved(next);
      setClean(current);
      setUntouched(null);
      setConversion(null);
    },
    navigate,
    onUntitled: () => {
      bringIntoView(detailsRef.current, true);
      detailsRef.current?.querySelector<HTMLElement>("[data-fit-title]")?.focus({ preventScroll: true });
    },
  });

  if (!fit || picking || !hull) {
    return (
      <main className="page builder">
        <BuilderTitle
          title={fit ? state.meta.title || "NEW FIT" : "NEW FIT"}
          eyebrow="FIT BUILDER"
          actions={
            !fit && history.past.length > 0 ? (
              <button type="button" className="btn btn--quiet" onClick={() => dispatch({ type: "undo" })}>
                BRING BACK THE LAST FIT
              </button>
            ) : undefined
          }
        />
        {notice && <p className="banner banner--quiet">{notice}</p>}
        {fit && !hull && <p className="banner">THIS FIT&apos;S HULL ISN&apos;T IN THE CURRENT BUILD. PICK ANOTHER; THE MODULES STAY.</p>}
        <div className="builder-start">
          <HullPicker
            cat={cat}
            current={fit?.hull.def ?? null}
            onPick={(def) => {
              setPicking(false);
              setNotice(null);
              dispatch(fit ? { type: "changeHull", hull: def } : { type: "start", hull: def });
            }}
            onCancel={fit && hull ? () => setPicking(false) : undefined}
          />
          {!fit && (
            <Panel title="IMPORT A FIT STRING">
              <ImportFit engine={engine} onImported={onImported} />
            </Panel>
          )}
        </div>
      </main>
    );
  }

  const status = statusOf(evaluation, result);
  const lonely = held?.source.kind === "palette" && !held.cursor && heldItem && !preview ? noSpot(cat, fit, heldItem) : null;
  return (
    <main className={`page builder ${state.held ? "builder--holding" : ""}`}>
      <BuilderTitle
        title={state.meta.title || "NEW FIT"}
        eyebrow={`${hull.name} · ${enumWords(hull.shipClass)} · ${roleName(hull.role)}`}
        actions={
          <>
            <button type="button" className="btn btn--quiet" onClick={() => setPicking(true)}>
              CHANGE HULL
            </button>
            <button type="button" className={`btn btn--quiet ${importing ? "btn--on" : ""}`} onClick={() => setImporting(!importing)} aria-expanded={importing}>
              IMPORT FIT STRING
            </button>
            <button type="button" className="btn btn--quiet" onClick={startOver} onBlur={() => setConfirmReset(false)}>
              {confirmReset ? "SURE? START OVER" : "START OVER"}
            </button>
          </>
        }
      />
      <p className="builder__narrow note">THE BUILDER IS BEST ON A WIDER SCREEN. EVERYTHING STILL WORKS HERE, ONE PANEL AFTER ANOTHER.</p>
      {notice && (
        <p className="banner banner--quiet" role="status">
          {notice}
        </p>
      )}
      {copiedFrom && saved.fitId === null && (
        <p className="note">
          COPIED FROM{" "}
          <Link className="link" href={`/fits/${copiedFrom.id}`}>
            {copiedFrom.title}
          </Link>
          . SAVING MAKES A NEW FIT OF YOUR OWN.
        </p>
      )}
      {importing && (
        <Panel title="IMPORT A FIT STRING">
          <p className="note">THE IMPORTED FIT REPLACES THE ONE ON THE GRID. TITLE, DESCRIPTION AND TAGS STAY.</p>
          <ImportFit engine={engine} onImported={onImported} onCancel={() => setImporting(false)} />
        </Panel>
      )}

      <div className="builder-layout">
        <div className="builder-layout__palette" ref={itemsRef}>
          <Palette
            cat={cat}
            fit={fit}
            heldDef={state.held ? heldDef(fit, state.held) : null}
            holding={state.held !== null}
            onPointerPick={onPalettePointer}
            onKeyboardPick={(def) => {
              setModifying(false);
              dispatch({ type: "pickUp", def, cursor: null });
            }}
          />
        </div>

        <div className="builder-layout__main">
          <Panel
            title="FIT"
            aside={
              <>
                <button
                  type="button"
                  className="btn btn--quiet btn--small"
                  title="Fly this fit, unsaved changes included, in a new tab"
                  onClick={() => {
                    // The new tab reads the hand-off from this browser's storage (/fly with no fit id).
                    writeTestFlight(browserStorage(), { fit, title: state.meta.title });
                    window.open("/fly", "_blank");
                  }}
                >
                  TEST FLIGHT
                </button>
                {gridConsumables.length > 0 && (
                  <button type="button" className={`btn btn--quiet btn--small ${modifying ? "btn--on" : ""}`} onClick={toggleModifying} aria-pressed={modifying}>
                    {modifying ? "DONE MODIFYING" : "MODIFY GRID"}
                  </button>
                )}
                <span className={`badge badge--${status.badge}`}>{status.label}</span>
              </>
            }
          >
            {modifying && (
              <GridModPanel
                consumables={gridConsumables}
                state={gridMods}
                answer={gridAnswer}
                tool={tool}
                modified={model?.modified.length ?? 0}
                cols={gridCols}
                slotAt={(cell) => model?.slots[cell] ?? "None"}
                choice={choice}
                onTool={(next) => {
                  setTool(next);
                  setChoice(null);
                }}
                onChoose={chooseOutcome}
                onCancelChoice={() => setChoice(null)}
              />
            )}
            {evaluation.outage === "down" && (
              <div className="banner" role="status">
                <span>CAN&apos;T EVALUATE RIGHT NOW.</span>
                <small>THE ENGINE ISN&apos;T ANSWERING. EDITING STILL WORKS AND THIS FIT IS KEPT IN THIS BROWSER.</small>
              </div>
            )}
            {evaluation.outage === "limited" && (
              <div className="banner banner--quiet" role="status">
                <span>CHECKING PAUSED — TOO MANY CHECKS, RETRYING.</span>
                <small>EDITING STILL WORKS. THE LATEST CHANGE IS CHECKED WHEN THE ENGINE ALLOWS.</small>
              </div>
            )}
            {evaluation.status === "rejected" && (
              <ul className="issues">
                <li className="tone-negative">THE ENGINE CAN&apos;T READ THIS FIT: {(evaluation.message ?? "").toUpperCase()}</li>
              </ul>
            )}
            {evaluation.status === "tooLarge" && (
              <ul className="issues">
                <li className="tone-negative">THIS FIT IS TOO LARGE TO CHECK.</li>
              </ul>
            )}
            {result && result.issues.length > 0 && (
              <ul className="issues" aria-label="Issues">
                {result.issues.map((issue, i) => (
                  <li key={i} className="tone-negative">
                    {issue.moduleIndex >= 0 ? (
                      <button type="button" className="issue-link" onClick={() => dispatch({ type: "select", target: issue.moduleIndex })}>
                        {moduleName(issue.moduleIndex) ?? "MODULE"}:
                      </button>
                    ) : null}{" "}
                    {issue.message.toUpperCase()}
                  </li>
                ))}
              </ul>
            )}
            <div
              className="fg-scroll builder-grid"
              ref={gridRef}
              onFocusCapture={(event) => {
                const index = (event.target as HTMLElement).dataset.module;
                if (index !== undefined && !state.held) dispatch({ type: "select", target: Number(index) });
              }}
            >
              {model && !cat.catalog.gridStyle && (
                <div className="empty-state">
                  <span>THE GRID CAN&apos;T BE DRAWN RIGHT NOW: THE ENGINE ISN&apos;T SERVING HOW TO DRAW IT.</span>
                </div>
              )}
              {model && cat.catalog.gridStyle && (
                <FittingGrid
                  model={model}
                  gridStyle={cat.catalog.gridStyle}
                  words={cat.words}
                  selected={typeof state.selected === "number" ? state.selected : null}
                  highlight={lit}
                  drop={
                    preview
                      ? preview.verdict.ok
                        ? { cells: preview.verdict.cells, valid: true }
                        : { cells: preview.verdict.cells, valid: false, offending: preview.verdict.offending, reason: preview.verdict.reason }
                      : null
                  }
                  tooltip={state.held || modifying ? () => null : undefined}
                  onModulePointerDown={onModulePointerDown}
                  onModuleContextMenu={(module, event) => {
                    event.preventDefault();
                    // A long press on a touch screen also asks for a context menu: it must not delete.
                    if (modifying || (event.nativeEvent as PointerEvent).pointerType === "touch") return;
                    dispatch({ type: "remove", index: module.index });
                  }}
                  onCellPointerDown={(cell, event) => {
                    if (event.button !== 0 || live.current.drag) return;
                    if (state.held) placeAt(cell, event);
                    else press(event, () => (modifying ? modifyAt(cell) : dispatch({ type: "select", target: null })));
                  }}
                  label={`${hull.name} fitting grid`}
                />
              )}
            </div>
            {model && <ModifiedCellsLegend cells={model.modified.length} />}
            {!modifying && !state.held && <p className="builder__touch note">TAP A MODULE TO EDIT IT. ONCE TAPPED, DRAG IT TO MOVE IT.</p>}
            <p className={`builder__keys note ${modifying ? "" : "builder__keys--keyboard"}`} aria-live="polite">
              {modifying
                ? choice
                  ? "PICK THE OUTCOME ABOVE · ESC CANCELS"
                  : "CLICK A LIT CELL · ESC LEAVES MODIFY GRID"
                : state.held
                ? preview
                  ? preview.verdict.ok
                    ? "CLICK, RELEASE OR ENTER PLACES IT · R ROTATES · ESC CANCELS"
                    : `${preview.verdict.reason} · R ROTATES · ESC CANCELS`
                  : targets.length > 0
                    ? "MOVE ONTO A LIT HARDPOINT, OR USE THE ARROW KEYS · ESC CANCELS"
                    : "MOVE ONTO THE GRID, OR USE THE ARROW KEYS · ESC CANCELS"
                : "CLICK A MODULE TO EDIT IT, DRAG TO MOVE · R ROTATES · DELETE OR RIGHT-CLICK REMOVES · CTRL OR CMD + Z UNDOES"}
            </p>
          </Panel>
          <AtlasEditor atlas={cat.catalog.atlas} progression={fit.progression} dispatch={dispatch} />
        </div>

        <div className="builder-layout__side">
          <div className="builder-section" ref={inspectorRef}>
            <Inspector
              cat={cat}
              fit={fit}
              target={state.selected}
              dispatch={dispatch}
              roller={engine}
              special={typeof state.selected === "number" ? (model?.modules[state.selected]?.special ?? null) : null}
            />
          </div>
          <StatsPanel cat={cat} evaluation={evaluation} result={result} moduleName={moduleName} sets={setSummaries(model?.modules.map((module) => module.special) ?? [])} />
          <div className="builder-section" ref={detailsRef}>
            <FitDetails meta={state.meta} dispatch={dispatch} auth={auth} saved={saved} saving={saving} moduleName={moduleName} navigate={navigate} />
          </div>
          <Panel title="FIT STRING">
            <CopyFitString fit={fit} label="EXPORT FIT STRING" quiet />
          </Panel>
        </div>
      </div>
      <BuilderBar
        holding={
          held && heldItem
            ? {
                name: cat.items.get(heldItem)?.name ?? "MODULE",
                hint: preview ? (preview.verdict.ok ? "FITS HERE" : preview.verdict.reason) : lonely ?? "PICK A SPOT ON THE GRID",
                fits: preview?.verdict.ok ?? false,
              }
            : null
        }
        status={status}
        rating={result?.valid ? result.rating : null}
        canUndo={history.past.length > 0}
        canRedo={history.future.length > 0}
        dispatch={dispatch}
        auth={auth}
        saved={saved}
        dirty={dirty}
        saving={saving}
        jumps={[
          { label: "ITEMS", go: () => bringIntoView(itemsRef.current, true) },
          { label: "GRID", go: () => bringIntoView(gridRef.current, true) },
          { label: "MODULE", go: () => bringIntoView(inspectorRef.current, true) },
          { label: "DETAILS", go: () => bringIntoView(detailsRef.current, true) },
        ]}
      />
      {ghost && (
        <div className="drag-ghost" style={{ left: ghost.x + 14, top: ghost.y + 10 }} aria-hidden="true">
          {ghost.name}
        </div>
      )}
    </main>
  );
}

/** Why a held item was offered no spot, or null when it has one somewhere. */
function noSpot(cat: BuilderCatalog, fit: OpenFit, def: string): string | null {
  return fitsAnywhere(cat, fit, def) ? null : nowhereReason(cat, fit, def);
}

function BuilderTitle({ title, eyebrow, actions }: { title: string; eyebrow: string; actions?: ReactNode }) {
  return (
    <div className="page-title builder__title">
      <div className="flex flex-col gap-1">
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
      </div>
      {actions && <div className="builder__actions">{actions}</div>}
    </div>
  );
}

function statusOf(evaluation: LiveEvaluation, result: { valid: boolean } | null): { label: string; badge: string } {
  if (evaluation.outage === "down") return { label: "CAN'T EVALUATE RIGHT NOW", badge: "outdated" };
  if (evaluation.outage === "limited") return { label: "CHECKING PAUSED", badge: "pending" };
  if (evaluation.status === "rejected") return { label: "UNREADABLE", badge: "invalid" };
  if (evaluation.status === "tooLarge") return { label: "TOO LARGE TO CHECK", badge: "invalid" };
  if (result) return result.valid ? { label: "VALID", badge: "current" } : { label: "NOT VALID", badge: "invalid" };
  return { label: "CHECKING", badge: "pending" };
}

function StatsPanel({
  cat,
  evaluation,
  result,
  moduleName,
  sets,
}: {
  cat: BuilderCatalog;
  evaluation: LiveEvaluation;
  result: EvaluationResponse | null;
  moduleName: (index: number) => string | null;
  /** The fit's regalia sets with their bonuses, from the grid model. */
  sets: readonly SetSummary[];
}) {
  const shown = result ?? evaluation.result?.response ?? null;
  const stale = shown !== null && result === null;
  return (
    <Panel
      title="HULL SPECS"
      className={stale ? "stats-panel--stale" : undefined}
      aside={
        shown ? (
          shown.valid ? (
            <span className="rating">
              {stale ? "LAST CHECK · " : ""}RATING {shown.rating}
            </span>
          ) : (
            <span className="tone-negative">NO RATING</span>
          )
        ) : undefined
      }
    >
      {evaluation.outage === "down" && <p className="note note--error">CAN&apos;T EVALUATE RIGHT NOW. STATS RETURN WHEN THE ENGINE DOES.</p>}
      {evaluation.outage === "limited" && <p className="note">CHECKING PAUSED — TOO MANY CHECKS, RETRYING.</p>}
      {!shown ? (
        <p className="note">{evaluation.outage ? "NO STATS YET." : "CHECKING THE FIT."}</p>
      ) : (
        <>
          {stale && !evaluation.outage && <p className="note">UPDATING</p>}
          {shown.valid ? null : <p className="note">AN INVALID FIT HAS NO STATS OR RATING. FIX THE ISSUES ON THE GRID.</p>}
          {shown.valid && Array.isArray(shown.sections) && shown.sections.length > 0 && <HullSpecs sections={shown.sections} />}
          {shown.valid && <div className="stats-panel__heading">MODIFIERS</div>}
          {sets.length > 0 && <SetBonusList sets={sets} />}
          {shown.conduits.length > 0 && (
            <ul className="set-list" aria-label="Conduit links">
              {shown.conduits.map((link) => (
                <li key={link.moduleIndex} className="plate__row">
                  <span>{moduleName(link.moduleIndex) ?? "CONDUIT"}</span>
                  <b>x{link.connectionCount}</b>
                </li>
              ))}
            </ul>
          )}
          <Modifiers groups={Array.isArray(shown.modifierGroups) ? shown.modifierGroups : null} stats={shown.stats} catalog={cat.catalog} />
          <span className="note">{buildLabel(shown.buildSha)}</span>
        </>
      )}
    </Panel>
  );
}
