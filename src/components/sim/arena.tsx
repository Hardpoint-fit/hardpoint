"use client";

// The test flight's arena: a canvas the world is drawn on every frame, stepped at a fixed 60 Hz from the
// keys held while the arena has focus, and the panels beside it, refreshed ten times a second.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Panel } from "#/components/ui";
import { ASSUMPTION_NOTES } from "#/lib/sim/assumptions";
import { modelChecks, type SimShip } from "#/lib/sim/ship-model";
import { createWorld, step, STEP, toggleGroup, toggleLock, type World } from "#/lib/sim/world";
import { drawWorld, readPalette, type Palette } from "./draw";
import { readHud, type HudState } from "./hud-state";
import { spriteFor } from "./sprites";

const ZOOM_MIN = 0.03;
const ZOOM_MAX = 0.6;
const DIGITS = ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0"];
/** Keys the arena takes for itself while it has focus, so they don't scroll the page or move focus. */
const TAKEN = new Set(["Space", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyA", "KeyS", "KeyD", "ShiftLeft", "ShiftRight", "Escape", ...DIGITS]);

const fmt = (value: number, digits = 0) => value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function Arena({ ship }: { ship: SimShip }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const worldRef = useRef<World>(createWorld(ship));
  const keysRef = useRef(new Set<string>());
  const zoomRef = useRef(0.12);
  const pausedRef = useRef(false);
  const [paused, setPaused] = useState(false);
  const [focused, setFocused] = useState(false);
  const [hud, setHud] = useState<HudState>(() => readHud(worldRef.current));

  const reset = useCallback(() => {
    worldRef.current = createWorld(ship);
    setHud(readHud(worldRef.current));
    wrapRef.current?.focus();
  }, [ship]);

  useEffect(() => reset(), [reset]);

  const togglePause = useCallback(() => {
    pausedRef.current = !pausedRef.current;
    setPaused(pausedRef.current);
  }, []);

  // The loop: fixed steps for the time that passed (at most a quarter second after a stall), one draw.
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const palette: Palette = readPalette(canvas);
    const sprite = spriteFor(ship.hullDef);
    let frame = 0;
    let last = performance.now();
    let carry = 0;
    let lastHud = 0;
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      const keys = keysRef.current;
      carry += Math.min(0.25, (now - last) / 1000);
      last = now;
      if (pausedRef.current) carry = 0;
      const input = {
        turn: (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) - (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0),
        thrust: keys.has("KeyW") || keys.has("ArrowUp") || keys.has("ShiftLeft") || keys.has("ShiftRight"),
        drift: keys.has("Space"),
      };
      while (carry >= STEP) {
        step(worldRef.current, input);
        carry -= STEP;
      }
      const dpr = window.devicePixelRatio || 1;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawWorld(ctx, worldRef.current, { width, height, zoom: zoomRef.current }, palette, sprite);
      if (now - lastHud > 100) {
        lastHud = now;
        setHud(readHud(worldRef.current));
      }
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [ship]);

  // Zoom with the wheel, toward or away from the ship.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      zoomRef.current = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoomRef.current * Math.exp(-event.deltaY * 0.0015)));
    };
    canvas.addEventListener("wheel", wheel, { passive: false });
    return () => canvas.removeEventListener("wheel", wheel);
  }, []);

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || !TAKEN.has(event.code)) return;
    event.preventDefault();
    if (event.repeat) return;
    keysRef.current.add(event.code);
    const world = worldRef.current;
    if (event.code === "Tab") toggleLock(world);
    else if (event.code === "Escape") togglePause();
    else if (DIGITS.includes(event.code)) toggleGroup(world, DIGITS.indexOf(event.code));
  };
  const onKeyUp = (event: ReactKeyboardEvent) => keysRef.current.delete(event.code);
  const onBlur = () => {
    keysRef.current.clear();
    setFocused(false);
  };

  const checks = modelChecks(ship);
  const heatShare = hud.maxHeat > 0 ? hud.heat / hud.maxHeat : 0;
  const hitRate = hud.volleys > 0 ? hud.hits / hud.volleys : null;

  return (
    <div className="flight-layout">
      <div className="flight-layout__main">
        <div
          ref={wrapRef}
          className={`arena ${focused ? "arena--focused" : ""}`}
          tabIndex={0}
          role="application"
          aria-label="Test flight arena. A and D turn, W or Shift thrusts, Space drifts, Tab locks the dummy, number keys switch modules, Escape pauses."
          onKeyDown={onKeyDown}
          onKeyUp={onKeyUp}
          onFocus={() => setFocused(true)}
          onBlur={onBlur}
        >
          <canvas ref={canvasRef} className="arena__canvas" />
          {!focused && (
            <button type="button" className="arena__overlay" onClick={() => wrapRef.current?.focus()}>
              CLICK TO FLY
            </button>
          )}
          {focused && paused && <div className="arena__overlay arena__overlay--quiet">PAUSED · ESC RESUMES</div>}
          {hud.notice && <div className="arena__notice">{hud.notice}</div>}
          <div className="arena__readout">
            <span>
              {fmt(hud.speed)} / {fmt(hud.maxSpeed)} M/S
            </span>
            <span>{fmt(hud.heading)}°</span>
            <span className={hud.locked ? "tone-positive" : ""}>{hud.locked ? `LOCKED · ${fmt(hud.distance / 1000, 2)} KM` : `${fmt(hud.distance / 1000, 2)} KM`}</span>
            {hud.band && <span>{hud.band}</span>}
          </div>
        </div>
        <div className="arena__bar">
          <p className="note">
            A/D TURN · W OR SHIFT THRUST · SPACE DRIFT · TAB LOCK · 1-0 MODULES · ESC PAUSE · WHEEL ZOOM
          </p>
          <span className="flex gap-1">
            <button type="button" className="btn btn--quiet btn--small" onClick={togglePause}>
              {paused ? "RESUME" : "PAUSE"}
            </button>
            <button type="button" className="btn btn--quiet btn--small" onClick={reset}>
              RESET
            </button>
          </span>
        </div>
      </div>

      <div className="flight-layout__side">
        <Panel title="REACTOR" aside={<span className={hud.reactor === "stable" ? "" : "tone-negative"}>{hud.reactor.toUpperCase()}</span>}>
          <div className="heat" role="meter" aria-label="Heat" aria-valuemin={0} aria-valuemax={hud.maxHeat} aria-valuenow={Math.round(hud.heat)}>
            <div className={`heat__fill heat__fill--${hud.reactor}`} style={{ width: `${Math.min(100, heatShare * 100)}%` }} />
            <span className="heat__mark" style={{ left: "80%" }} title="UNSTABLE" />
          </div>
          <div className="plate__row">
            HEAT
            <b>
              {fmt(hud.heat)} / {fmt(hud.maxHeat)} GJ
            </b>
          </div>
        </Panel>

        <Panel title="MODULES" aside={String(hud.groups.length)}>
          <ul className="flight-modules">
            {hud.groups.map((group, i) => (
              <li key={i}>
                <button
                  type="button"
                  className={`flight-module flight-module--${group.tone}`}
                  onClick={() => {
                    toggleGroup(worldRef.current, i);
                    wrapRef.current?.focus();
                  }}
                >
                  <span className="flight-module__key">{group.key ?? "·"}</span>
                  <span className="flight-module__name">
                    {group.name}
                    {group.count > 1 ? ` ×${group.count}` : ""}
                  </span>
                  <span className="flight-module__status">{group.status}</span>
                </button>
              </li>
            ))}
            {hud.groups.length === 0 && <li className="note">NOTHING TO SWITCH: THIS FIT HAS NO WEAPONS OR ACTIVE MODULES.</li>}
          </ul>
          {ship.modules.some((module) => module.ability) && (
            <p className="note">ABILITIES ({[...new Set(ship.modules.flatMap((module) => (module.ability ? [module.ability] : [])))].join(", ")}) AREN&apos;T SIMULATED YET.</p>
          )}
        </Panel>

        <Panel title="DAMAGE" aside={`${fmt(hud.t)} S`}>
          <div className="plate__row">
            TOTAL <b>{fmt(hud.damage)}</b>
          </div>
          <div className="plate__row">
            DPS, LAST 5 S <b className="tone-positive">{fmt(hud.dps, 1)}</b>
          </div>
          <div className="plate__row">
            DPS, WHOLE FLIGHT <b>{fmt(hud.average, 1)}</b>
          </div>
          <div className="plate__row">
            TURRET HITS <b>{hitRate === null ? "-" : `${hud.hits}/${hud.volleys} · ${fmt(hitRate * 100)}%`}</b>
          </div>
          <div className="plate__row">
            CRITS <b>{hud.crits}</b>
          </div>
          {(hud.missiles > 0 || ship.modules.some((module) => module.guided)) && (
            <div className="plate__row">
              MISSILE HITS <b>{hud.missiles}</b>
            </div>
          )}
          {(hud.mines > 0 || ship.modules.some((module) => module.guided?.laid)) && (
            <div className="plate__row">
              BOMB HITS <b>{hud.mines}</b>
            </div>
          )}
        </Panel>

        <Panel title="AGAINST THE ENGINE">
          <p className="note">THE SIMULATOR&apos;S NUMBERS AT FULL HITS, BESIDE THE ENGINE&apos;S FOR THIS FIT.</p>
          <div className="plate__row">
            DPS
            <b>
              {fmt(checks.dps, 1)} · ENGINE {ship.engine.dps === null ? "-" : fmt(ship.engine.dps, 1)}
            </b>
          </div>
          <div className="plate__row">
            BURST DPS
            <b>
              {fmt(checks.burstDps, 1)} · ENGINE {ship.engine.burstDps === null ? "-" : fmt(ship.engine.burstDps, 1)}
            </b>
          </div>
          <div className="plate__row">
            TIME TO SCRAM
            <b>
              {checks.timeToScram === null ? "STABLE" : `${fmt(checks.timeToScram, 1)} S`} · ENGINE {ship.reactor.timeToScram === null ? "STABLE" : `${fmt(ship.reactor.timeToScram, 1)} S`}
            </b>
          </div>
        </Panel>

        <Panel title="HOW THIS IS SIMULATED">
          <p className="note">
            SPEED, TURNING, HEAT, SENSOR RANGE AND EVERY MODULE&apos;S NUMBERS ARE THE ENGINE&apos;S FOR THIS FIT. THE GAME DOESN&apos;T PUBLISH THESE RULES, SO THEY ARE BEST GUESSES:
          </p>
          <ul className="flight-notes">
            {ASSUMPTION_NOTES.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  );
}
