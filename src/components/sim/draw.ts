// Draws one frame of the test flight on a 2D canvas: a grid floor in metres, range rings round the ship,
// the dummy with its lock brackets and status marks, tracers, missiles, mines, drones, the barrier and the
// ship (its top-down sprite when there is one, else a chevron). The camera follows the ship; north is up.
import { DEG } from "#/lib/sim/flight";
import { ASSUMPTIONS } from "#/lib/sim/assumptions";
import { TRACER_LIFE, type World } from "#/lib/sim/world";

export type Palette = {
  bg: string;
  grid: string;
  gridStrong: string;
  text: string;
  muted: string;
  ship: string;
  hit: string;
  miss: string;
  crit: string;
  missile: string;
  mine: string;
  ecm: string;
  barrier: string;
  ring: string;
  lock: string;
  /** The page's font, for labels (a canvas can't read CSS variables). */
  font: string;
};

/** The game's tokens, read off the page so the arena wears the site's colours. */
export function readPalette(element: Element): Palette {
  const css = getComputedStyle(element);
  const token = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    bg: token("--page-bg", "#0d0e10"),
    grid: "rgba(107, 122, 122, 0.12)",
    gridStrong: "rgba(107, 122, 122, 0.28)",
    text: token("--text-primary", "#e6e6e6"),
    muted: token("--text-secondary", "#8a9494"),
    ship: token("--tier-standard-base", "#c8c8c8"),
    hit: token("--accent-orange", "#f59a23"),
    miss: "rgba(200, 200, 200, 0.35)",
    crit: token("--state-negative", "#ff4040"),
    missile: token("--tier-prototype-base", "#b14cff"),
    mine: token("--tier-heretical-base", "#e0303a"),
    ecm: token("--accent-blue", "#3aa0ff"),
    barrier: token("--tier-augmented-base", "#2fb8c4"),
    ring: "rgba(245, 154, 35, 0.35)",
    lock: token("--state-positive", "#3ad16a"),
    font: `11px ${css.fontFamily || "monospace"}`,
  };
}

export type View = { width: number; height: number; zoom: number };

export function drawWorld(ctx: CanvasRenderingContext2D, world: World, view: View, palette: Palette, sprite: HTMLImageElement | null): void {
  const { width, height, zoom } = view;
  const cx = width / 2;
  const cy = height / 2;
  const camX = world.body.x;
  const camY = world.body.y;
  const sx = (x: number) => cx + (x - camX) * zoom;
  const sy = (y: number) => cy - (y - camY) * zoom;

  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, width, height);

  // Grid: a line every 250 m, stronger every kilometre.
  const spacing = 250;
  const left = camX - cx / zoom;
  const right = camX + cx / zoom;
  const bottom = camY - cy / zoom;
  const top = camY + cy / zoom;
  ctx.lineWidth = 1;
  for (let x = Math.floor(left / spacing) * spacing; x <= right; x += spacing) {
    ctx.strokeStyle = Math.round(x) % 1000 === 0 ? palette.gridStrong : palette.grid;
    ctx.beginPath();
    ctx.moveTo(Math.round(sx(x)) + 0.5, 0);
    ctx.lineTo(Math.round(sx(x)) + 0.5, height);
    ctx.stroke();
  }
  for (let y = Math.floor(bottom / spacing) * spacing; y <= top; y += spacing) {
    ctx.strokeStyle = Math.round(y) % 1000 === 0 ? palette.gridStrong : palette.grid;
    ctx.beginPath();
    ctx.moveTo(0, Math.round(sy(y)) + 0.5);
    ctx.lineTo(width, Math.round(sy(y)) + 0.5);
    ctx.stroke();
  }

  // Range rings: the first turret's optimal and max range, the first launcher's range, the sensor range.
  const ring = (radius: number, dashed: boolean, color: string, label: string) => {
    if (radius <= 0) return;
    ctx.strokeStyle = color;
    ctx.setLineDash(dashed ? [6, 6] : []);
    ctx.beginPath();
    ctx.arc(cx, cy, radius * zoom, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = palette.muted;
    ctx.font = palette.font;
    ctx.fillText(`${label} ${(radius / 1000).toFixed(radius < 10_000 ? 2 : 1)} KM`, cx + 4, cy - radius * zoom - 4);
  };
  const turret = world.ship.modules.find((module) => module.turret)?.turret;
  const launcher = world.ship.modules.find((module) => module.guided)?.guided;
  ring(world.ship.sensorRange, true, palette.grid.replace("0.12", "0.35"), "SENSOR");
  if (turret) {
    ring(turret.optimal, false, palette.ring, "OPTIMAL");
    ring(turret.maxRange, true, palette.ring, "MAX");
  }
  if (launcher) ring(launcher.range, true, palette.missile, "MISSILE");

  // Mines and their trigger radius.
  for (const mine of world.mines) {
    ctx.strokeStyle = palette.mine;
    ctx.globalAlpha = mine.armedIn > 0 ? 0.3 : 0.7;
    ctx.beginPath();
    ctx.arc(sx(mine.x), sy(mine.y), Math.max(4, mine.triggerRadius * zoom), 0, 2 * Math.PI);
    ctx.stroke();
    ctx.fillStyle = palette.mine;
    ctx.fillRect(sx(mine.x) - 3, sy(mine.y) - 3, 6, 6);
    ctx.globalAlpha = 1;
  }

  // The dummy: a target ring, lock brackets when locked, its status marks above.
  const dx = sx(world.dummy.x);
  const dy = sy(world.dummy.y);
  const dr = Math.max(10, ASSUMPTIONS.dummyRadius * zoom);
  ctx.strokeStyle = palette.text;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(dx, dy, dr, 0, 2 * Math.PI);
  ctx.moveTo(dx - dr * 1.4, dy);
  ctx.lineTo(dx + dr * 1.4, dy);
  ctx.moveTo(dx, dy - dr * 1.4);
  ctx.lineTo(dx, dy + dr * 1.4);
  ctx.stroke();
  if (world.locked) {
    const b = dr + 8;
    const l = 7;
    ctx.strokeStyle = palette.lock;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const [x, y, hx, vy] of [
      [-1, -1, 1, 1],
      [1, -1, -1, 1],
      [-1, 1, 1, -1],
      [1, 1, -1, -1],
    ] as const) {
      ctx.moveTo(dx + x * b + hx * l, dy + y * b);
      ctx.lineTo(dx + x * b, dy + y * b);
      ctx.lineTo(dx + x * b, dy + y * b + vy * l);
    }
    ctx.stroke();
  }
  ctx.lineWidth = 1;
  ctx.font = palette.font;
  ctx.fillStyle = palette.text;
  ctx.fillText("TEST DUMMY", dx + dr + 12, dy + 4);
  world.dummy.tags.forEach((tag, i) => {
    ctx.fillStyle = palette.ecm;
    ctx.fillText(tag.tag, dx + dr + 12, dy - 10 - i * 12);
  });

  // Beams from the ship to the dummy while a tactical module holds it.
  if (world.dummy.tags.length > 0) {
    ctx.strokeStyle = palette.ecm;
    ctx.globalAlpha = 0.5;
    ctx.setLineDash([2, 4]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(dx, dy);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  // Tracers fade over their short life; a crit is drawn heavier.
  for (const tracer of world.tracers) {
    ctx.globalAlpha = 1 - tracer.age / TRACER_LIFE;
    ctx.strokeStyle = tracer.crit ? palette.crit : tracer.hit ? palette.hit : palette.miss;
    ctx.lineWidth = tracer.crit ? 2.5 : 1.2;
    ctx.beginPath();
    ctx.moveTo(sx(tracer.fromX), sy(tracer.fromY));
    ctx.lineTo(sx(tracer.toX), sy(tracer.toY));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1;

  for (const missile of world.missiles) {
    const mx = sx(missile.x);
    const my = sy(missile.y);
    ctx.strokeStyle = palette.missile;
    ctx.beginPath();
    ctx.moveTo(mx, my);
    ctx.lineTo(mx - Math.sin(missile.heading) * 14, my + Math.cos(missile.heading) * 14);
    ctx.stroke();
    ctx.fillStyle = palette.missile;
    ctx.fillRect(mx - 2, my - 2, 4, 4);
  }

  for (const blast of world.blasts) {
    ctx.globalAlpha = 1 - blast.age / 0.5;
    ctx.strokeStyle = palette.hit;
    ctx.beginPath();
    ctx.arc(sx(blast.x), sy(blast.y), 6 + blast.age * 60, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  // Drones on their orbit.
  for (let i = 0; i < world.drones.count; i++) {
    const angle = world.drones.angle + (i / world.drones.count) * 2 * Math.PI;
    const r = Math.max(26, ASSUMPTIONS.droneOrbit * zoom);
    ctx.fillStyle = palette.barrier;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r, 3, 0, 2 * Math.PI);
    ctx.fill();
  }

  // Barriers: an arc in front of the ship (all round when it has no arc), brighter with more hit points.
  world.ship.modules.forEach((module, i) => {
    const barrier = module.active?.barrier;
    const state = world.modules[i]!;
    if (!barrier || !state.running) return;
    const r = Math.max(30, barrier.radius * zoom);
    const half = barrier.arc === null ? Math.PI : (barrier.arc / 2) * DEG;
    const facing = world.body.heading - Math.PI / 2;
    ctx.strokeStyle = palette.barrier;
    ctx.globalAlpha = 0.3 + 0.6 * (state.barrierHp / barrier.hp);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, cy, r, facing - half, facing + half);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1;
  });

  // The ship: the sprite turned to its heading, kept a readable size at any zoom.
  const size = Math.min(180, Math.max(64, 88 * Math.sqrt(zoom / 0.12)));
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(world.body.heading);
  if (sprite && sprite.complete && sprite.naturalWidth > 0) {
    ctx.drawImage(sprite, -size / 2, -size / 2, size, size);
  } else {
    ctx.fillStyle = palette.ship;
    ctx.beginPath();
    ctx.moveTo(0, -size * 0.45);
    ctx.lineTo(size * 0.3, size * 0.35);
    ctx.lineTo(0, size * 0.2);
    ctx.lineTo(-size * 0.3, size * 0.35);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // The ship's course: a short line along its velocity.
  const vx = world.body.vx;
  const vy = world.body.vy;
  if (Math.hypot(vx, vy) > 1) {
    ctx.strokeStyle = palette.muted;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + vx * zoom * 1.5, cy - vy * zoom * 1.5);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // A pointer at the window's edge when the dummy is off screen.
  if (dx < 0 || dx > width || dy < 0 || dy > height) {
    const angle = Math.atan2(dy - cy, dx - cx);
    const edge = Math.min(width, height) / 2 - 24;
    ctx.fillStyle = world.locked ? palette.lock : palette.text;
    ctx.save();
    ctx.translate(cx + Math.cos(angle) * edge, cy + Math.sin(angle) * edge);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(10, 0);
    ctx.lineTo(-6, -6);
    ctx.lineTo(-6, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}
