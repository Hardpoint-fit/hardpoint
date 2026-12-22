// The test flight's world: the ship, the stationary dummy, missiles, mines, drones, the reactor and the
// damage log, advanced in fixed steps by `step`. Pure and deterministic: the only randomness is the
// seeded hit and crit rolls. The page calls `step` at 60 Hz and draws the result.
import { ASSUMPTIONS } from "./assumptions";
import { DEG, stepFlight, type Body, type FlightInput } from "./flight";
import { createRng, nextRandom, type Rng } from "./rng";
import type { SimModule, SimShip } from "./ship-model";
import { angularSpeed, hitChance, inArc, rangeFactor } from "./turrets";

export const STEP = 1 / 60;
/** Where the dummy sits, metres north of the ship's start. */
export const DUMMY_DISTANCE = 2000;
/** How long a tracer stays drawn, in seconds. */
export const TRACER_LIFE = 0.25;
/** The window the live DPS readout averages over, in seconds. */
export const DPS_WINDOW = 5;

export type ReactorState = "stable" | "unstable" | "scram";

export type ModuleState = {
  /** Turret: rounds left, the reload still to run, the idle refill clock and the time to the next volley. */
  mag: number;
  reloadLeft: number;
  idleRefill: number;
  nextShot: number;
  /** Guided: missiles loaded, the recharge clock and the time to the next launch. */
  loaded: number;
  rechargeLeft: number;
  nextLaunch: number;
  /** Active: running, for how long yet, its cooldown and charges left. */
  running: boolean;
  runLeft: number;
  cooldownLeft: number;
  charges: number;
  /** Barrier: its hit points. */
  barrierHp: number;
};

export type Missile = { x: number; y: number; heading: number; speed: number; homing: number; travelled: number; range: number; damage: number };
export type Mine = { x: number; y: number; armedIn: number; expiresIn: number; triggerRadius: number; damage: number };
export type Tracer = { fromX: number; fromY: number; toX: number; toY: number; hit: boolean; crit: boolean; age: number };
export type Blast = { x: number; y: number; age: number };
export type DamageEvent = { t: number; amount: number; source: "turret" | "missile" | "mine"; crit: boolean };

export type World = {
  ship: SimShip;
  rng: Rng;
  t: number;
  body: Body;
  heat: number;
  reactor: ReactorState;
  locked: boolean;
  /** Each group switched on or not (weapons start on). */
  groupsOn: boolean[];
  modules: ModuleState[];
  dummy: { x: number; y: number; tags: { tag: string; left: number }[] };
  missiles: Missile[];
  mines: Mine[];
  tracers: Tracer[];
  blasts: Blast[];
  /** Drones out, and where they are on their orbit. */
  drones: { count: number; angle: number };
  armor: number;
  totals: { damage: number; volleys: number; hits: number; crits: number; missiles: number; mines: number };
  recent: DamageEvent[];
  /** Why the last switch did nothing, shown for a moment. */
  notice: { text: string; left: number } | null;
};

const freshModule = (module: SimModule): ModuleState => ({
  mag: module.turret?.magazine ?? 0,
  reloadLeft: 0,
  idleRefill: 0,
  nextShot: 0,
  loaded: module.guided?.count ?? 0,
  rechargeLeft: 0,
  nextLaunch: 0,
  running: false,
  runLeft: 0,
  cooldownLeft: 0,
  charges: module.active?.repair?.charges ?? 0,
  barrierHp: module.active?.barrier?.hp ?? 0,
});

export function createWorld(ship: SimShip, seed = 1): World {
  return {
    ship,
    rng: createRng(seed),
    t: 0,
    body: { x: 0, y: 0, vx: 0, vy: 0, heading: 0, spin: 0 },
    heat: 0,
    reactor: "stable",
    locked: false,
    groupsOn: ship.groups.map((group) => group.kind === "weapon"),
    modules: ship.modules.map(freshModule),
    dummy: { x: 0, y: DUMMY_DISTANCE, tags: [] },
    missiles: [],
    mines: [],
    tracers: [],
    blasts: [],
    drones: { count: 0, angle: 0 },
    armor: ship.maxArmor,
    totals: { damage: 0, volleys: 0, hits: 0, crits: 0, missiles: 0, mines: 0 },
    recent: [],
    notice: null,
  };
}

export const distanceToDummy = (world: World) => Math.hypot(world.dummy.x - world.body.x, world.dummy.y - world.body.y);

function notice(world: World, text: string): void {
  world.notice = { text, left: 2.5 };
}

/** The product of the running self modules' changes to a stat (HeatDissipation, TurnRate, MaxSpeed, Thrust). */
export function selfMultiplier(world: World, stat: string): number {
  let product = 1;
  for (const [i, module] of world.ship.modules.entries()) {
    const active = module.active;
    if (!active || active.target !== "self" || !world.modules[i]!.running) continue;
    for (const effect of active.effects) if (effect.stat === stat) product *= 1 + effect.percent / 100;
  }
  return product;
}

/** Locks the dummy when it is inside sensor range, or drops the lock. */
export function toggleLock(world: World): void {
  if (world.locked) {
    world.locked = false;
    return;
  }
  if (distanceToDummy(world) > world.ship.sensorRange) return notice(world, "THE DUMMY IS OUTSIDE SENSOR RANGE");
  world.locked = true;
}

/** The heat a module makes at once when it starts or launches; the next reactor step acts on it. */
function addActivationHeat(world: World, module: SimModule): void {
  world.heat = Math.min(world.ship.reactor.maxHeat, world.heat + module.activationHeat);
}

/** Starts an active module, or says why it can't. */
function start(world: World, index: number): void {
  const module = world.ship.modules[index]!;
  const state = world.modules[index]!;
  const active = module.active!;
  if (state.running) return;
  if (world.reactor === "scram") return notice(world, "THE REACTOR IS SCRAMMED");
  if (state.cooldownLeft > 0) return notice(world, `${module.name} COOLS DOWN FOR ${Math.ceil(state.cooldownLeft)} S`);
  if (active.mode === "charge" && state.charges <= 0) return notice(world, `${module.name} HAS NO CHARGES LEFT`);
  if (active.target === "enemy") {
    if (!world.locked) return notice(world, `${module.name} NEEDS A LOCK`);
    if (active.range !== null && distanceToDummy(world) > active.range) return notice(world, `THE DUMMY IS OUT OF ${module.name} RANGE`);
  }
  if (active.inert) notice(world, `${module.name}: ${active.inert}`);
  state.running = true;
  state.runLeft = active.duration;
  addActivationHeat(world, module);
  if (active.mode === "charge") state.charges -= 1;
  if (active.barrier) state.barrierHp = active.barrier.hp;
  if (active.target === "enemy") for (const tag of active.tags) world.dummy.tags.push({ tag, left: active.duration });
}

function stop(world: World, index: number): void {
  const state = world.modules[index]!;
  if (!state.running) return;
  state.running = false;
  state.cooldownLeft = world.ship.modules[index]!.active!.cooldown;
}

/** A group's key: weapons and drones switch on and off; active modules start (or a toggle stops). */
export function toggleGroup(world: World, groupIndex: number): void {
  const group = world.ship.groups[groupIndex];
  if (!group) return;
  if (group.kind !== "active") {
    world.groupsOn[groupIndex] = !world.groupsOn[groupIndex];
    return;
  }
  const states = group.modules.map((i) => world.modules[i]!);
  const toggles = world.ship.modules[group.modules[0]!]!.active!.mode === "toggle";
  if (toggles && states.some((state) => state.running)) {
    for (const i of group.modules) stop(world, i);
    return;
  }
  // A group of pulse or charge modules starts the first that is ready, so repeated presses use them in turn.
  const ready = group.modules.find((i) => !world.modules[i]!.running && world.modules[i]!.cooldownLeft <= 0);
  if (toggles) for (const i of group.modules) start(world, i);
  else start(world, ready ?? group.modules[0]!);
}

function deal(world: World, amount: number, source: DamageEvent["source"], crit: boolean): void {
  world.totals.damage += amount;
  world.recent.push({ t: world.t, amount, source, crit });
}

function stepTurret(world: World, module: SimModule, state: ModuleState, on: boolean, dt: number): void {
  const turret = module.turret!;
  const body = world.body;
  const dummy = world.dummy;
  const distance = distanceToDummy(world);
  const canFire = on && world.locked && world.reactor !== "scram" && distance <= turret.maxRange && inArc(turret, body, dummy);
  if (state.reloadLeft > 0) {
    state.reloadLeft -= dt;
    if (state.reloadLeft <= 0) {
      state.reloadLeft = 0;
      state.mag = turret.magazine ?? 0;
    }
    return;
  }
  if (!canFire) {
    state.nextShot = Math.max(0, state.nextShot - dt);
    if (turret.magazine !== null && turret.reloadPerRound && state.mag < turret.magazine) {
      state.idleRefill += dt;
      while (state.idleRefill >= turret.reloadPerRound && state.mag < turret.magazine) {
        state.idleRefill -= turret.reloadPerRound;
        state.mag += 1;
      }
    } else state.idleRefill = 0;
    return;
  }
  state.idleRefill = 0;
  state.nextShot -= dt;
  while (state.nextShot <= 0 && (turret.magazine === null || state.mag >= turret.rounds)) {
    const chance = hitChance(turret.tracking, angularSpeed(body, { ...dummy, vx: 0, vy: 0 }));
    const hit = nextRandom(world.rng) < chance;
    const crit = hit && nextRandom(world.rng) < turret.critChance;
    world.totals.volleys += 1;
    if (hit) {
      const amount = turret.volley * rangeFactor(turret, distance) * (crit ? ASSUMPTIONS.critMultiplier : 1);
      world.totals.hits += 1;
      if (crit) world.totals.crits += 1;
      deal(world, amount, "turret", crit);
    }
    // A miss lands beside the dummy, to the side the roll picks.
    const side = hit ? 0 : (nextRandom(world.rng) < 0.5 ? -1 : 1) * (ASSUMPTIONS.dummyRadius * 2.5);
    const nx = (dummy.x - body.x) / distance;
    const ny = (dummy.y - body.y) / distance;
    world.tracers.push({ fromX: body.x, fromY: body.y, toX: dummy.x - ny * side, toY: dummy.y + nx * side, hit, crit, age: 0 });
    state.nextShot += turret.cycle;
    if (turret.magazine !== null) {
      state.mag -= turret.rounds;
      if (state.mag < turret.rounds) {
        // The last volley's cycle runs out before the reload, as the engine counts a magazine.
        state.reloadLeft = (turret.reloadPerRound ?? 0) * (turret.magazine - state.mag) + state.nextShot;
        state.nextShot = 0;
        break;
      }
    }
  }
}

function stepLauncher(world: World, module: SimModule, state: ModuleState, on: boolean, dt: number): void {
  const launcher = module.guided!;
  if (state.loaded < launcher.count) {
    if (state.rechargeLeft <= 0) state.rechargeLeft = launcher.recharge;
    state.rechargeLeft -= dt;
    if (state.rechargeLeft <= 0) {
      state.loaded += 1;
      state.rechargeLeft = state.loaded < launcher.count ? launcher.recharge + state.rechargeLeft : 0;
    }
  }
  state.nextLaunch = Math.max(0, state.nextLaunch - dt);
  const canLaunch = on && world.locked && world.reactor !== "scram" && (launcher.laid !== null || distanceToDummy(world) <= launcher.range);
  if (!canLaunch || state.loaded <= 0 || state.nextLaunch > 0) return;
  state.loaded -= 1;
  state.nextLaunch = launcher.fireInterval;
  addActivationHeat(world, module);
  if (launcher.laid) {
    const { triggerRadius, armingTime, lifetime } = launcher.laid;
    world.mines.push({ x: world.body.x, y: world.body.y, armedIn: armingTime, expiresIn: lifetime, triggerRadius, damage: launcher.damage });
    return;
  }
  world.missiles.push({ x: world.body.x, y: world.body.y, heading: world.body.heading, speed: launcher.speed, homing: launcher.homing * DEG, travelled: 0, range: launcher.range, damage: launcher.damage });
}

function stepMissiles(world: World, dt: number): void {
  const dummy = world.dummy;
  world.missiles = world.missiles.filter((missile) => {
    const bearing = Math.atan2(dummy.x - missile.x, dummy.y - missile.y);
    let turn = bearing - missile.heading;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    missile.heading += Math.max(-missile.homing * dt, Math.min(missile.homing * dt, turn));
    const move = missile.speed * dt;
    missile.x += Math.sin(missile.heading) * move;
    missile.y += Math.cos(missile.heading) * move;
    missile.travelled += move;
    if (Math.hypot(dummy.x - missile.x, dummy.y - missile.y) <= ASSUMPTIONS.dummyRadius) {
      world.totals.missiles += 1;
      deal(world, missile.damage, "missile", false);
      world.blasts.push({ x: missile.x, y: missile.y, age: 0 });
      return false;
    }
    return missile.travelled < missile.range;
  });
}

function stepMineField(world: World, dt: number): void {
  const dummy = world.dummy;
  world.mines = world.mines.filter((mine) => {
    mine.armedIn -= dt;
    mine.expiresIn -= dt;
    if (mine.armedIn <= 0 && Math.hypot(dummy.x - mine.x, dummy.y - mine.y) <= Math.max(mine.triggerRadius, ASSUMPTIONS.dummyRadius)) {
      world.totals.mines += 1;
      deal(world, mine.damage, "mine", false);
      world.blasts.push({ x: mine.x, y: mine.y, age: 0 });
      return false;
    }
    return mine.expiresIn > 0;
  });
}

function stepActive(world: World, module: SimModule, state: ModuleState, dt: number): void {
  const active = module.active!;
  state.cooldownLeft = Math.max(0, state.cooldownLeft - dt);
  if (!state.running) return;
  if (active.repair) world.armor = Math.min(world.ship.maxArmor, world.armor + (active.repair.amount / active.duration) * dt);
  if (active.barrier) state.barrierHp = Math.min(active.barrier.hp, state.barrierHp + active.barrier.regen * dt);
  if (active.mode === "toggle") return;
  state.runLeft -= dt;
  if (state.runLeft <= 0) {
    state.running = false;
    state.runLeft = 0;
    state.cooldownLeft = active.cooldown;
  }
}

function stepReactor(world: World, dt: number): void {
  const { ship } = world;
  let generation = ship.reactor.baseHeat;
  ship.modules.forEach((module, i) => {
    const state = world.modules[i]!;
    const group = ship.groups.findIndex((each) => each.modules.includes(i));
    const weaponOn = (module.turret || module.guided) && world.groupsOn[group] && world.locked && world.reactor !== "scram";
    if (state.running || weaponOn) generation += module.heat;
  });
  const dissipation = ship.reactor.dissipation * selfMultiplier(world, "HeatDissipation");
  world.heat = Math.max(0, world.heat + (generation - dissipation) * dt);
  const max = ship.reactor.maxHeat;
  if (max <= 0) return;
  if (world.reactor === "scram") {
    world.heat = Math.min(world.heat, max);
    if (world.heat <= max * ASSUMPTIONS.scramResetAt) world.reactor = "stable";
    return;
  }
  if (world.heat >= max) {
    world.heat = max;
    world.reactor = "scram";
    ship.modules.forEach((module, i) => module.active && stop(world, i));
    return;
  }
  const unstable = world.heat >= max * ASSUMPTIONS.unstableAt;
  if (unstable && world.reactor !== "unstable") ship.modules.forEach((module, i) => module.active?.autoOnOverheat && start(world, i));
  world.reactor = unstable ? "unstable" : "stable";
}

export function step(world: World, input: FlightInput, dt = STEP): void {
  const { ship } = world;
  world.t += dt;
  stepFlight(
    world.body,
    input,
    {
      acceleration: ship.agility.acceleration * selfMultiplier(world, "Thrust"),
      maxSpeed: ship.agility.maxSpeed * selfMultiplier(world, "MaxSpeed"),
      turnRate: ship.agility.turnRate * selfMultiplier(world, "TurnRate"),
      turnAcceleration: ship.agility.turnAcceleration,
    },
    dt,
  );
  if (world.locked && distanceToDummy(world) > ship.sensorRange) world.locked = false;

  let drones = 0;
  ship.groups.forEach((group, g) => {
    for (const i of group.modules) {
      const module = ship.modules[i]!;
      const state = world.modules[i]!;
      const on = world.groupsOn[g] === true;
      if (module.turret) stepTurret(world, module, state, on, dt);
      if (module.guided) stepLauncher(world, module, state, on, dt);
      if (module.active) stepActive(world, module, state, dt);
      if (module.drones && on && world.reactor !== "scram") {
        drones += module.drones.count;
        world.armor = Math.min(ship.maxArmor, world.armor + module.drones.repairRate * dt);
      }
    }
  });
  world.drones.count = drones;
  world.drones.angle = (world.drones.angle + dt * 0.8) % (2 * Math.PI);
  stepMissiles(world, dt);
  stepMineField(world, dt);
  stepReactor(world, dt);

  for (const tag of world.dummy.tags) tag.left -= dt;
  world.dummy.tags = world.dummy.tags.filter((tag) => tag.left > 0);
  for (const tracer of world.tracers) tracer.age += dt;
  world.tracers = world.tracers.filter((tracer) => tracer.age < TRACER_LIFE);
  for (const blast of world.blasts) blast.age += dt;
  world.blasts = world.blasts.filter((blast) => blast.age < 0.5);
  world.recent = world.recent.filter((event) => world.t - event.t <= DPS_WINDOW);
  if (world.notice) {
    world.notice.left -= dt;
    if (world.notice.left <= 0) world.notice = null;
  }
}

/** Damage per second over the last DPS_WINDOW seconds. */
export const recentDps = (world: World) => world.recent.reduce((sum, event) => sum + event.amount, 0) / Math.min(DPS_WINDOW, Math.max(world.t, STEP));
