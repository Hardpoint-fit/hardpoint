// The test flight's ship, built from what the engine says about a fit: its spec rows (agility, reactor,
// targeting, defense), its stat changes (EvaluationResponse.stats) and each module's rolled facts
// (POST /v1/items/facts). Pure. A module's facts are its own roll; the fit's changes multiply them stage by
// stage, which is how the engine's volley, burst and sustained DPS rows come out (checked in the tests
// against recorded fits). Guided weapons read the engine's own per-launcher rows instead.
import type { CatalogItem, EvaluationResponse, FactRow, OpenFit, SpecRow, StatLine } from "#/lib/engine/types";
import { ASSUMPTIONS, ROUNDS_PER_VOLLEY } from "./assumptions";

export type TurretSpec = {
  volley: number;
  /** Seconds between volleys. */
  cycle: number;
  /** Metres. */
  optimal: number;
  maxRange: number;
  /** Degrees per second. */
  tracking: number;
  /** 0 to 1. */
  critChance: number;
  /** Rounds, or null for a turret that never reloads. */
  magazine: number | null;
  /** Rounds a volley takes from the magazine. */
  rounds: number;
  /** Seconds to load one round; an empty magazine reloads in full (rounds × this). */
  reloadPerRound: number | null;
  /** Full width of the forward firing arc in degrees, or null for all around. */
  arc: number | null;
};

export type GuidedSpec = {
  damage: number;
  speed: number;
  homing: number;
  range: number;
  count: number;
  fireInterval: number;
  recharge: number;
  /** Set when it lays its bombs where the ship is instead of firing them at the target (CARPET BOMBS). */
  laid: LaidSpec | null;
};

export type LaidSpec = { triggerRadius: number; armingTime: number; lifetime: number };

export type DroneSpec = { count: number; repairRate: number };

/** A fact that changes a stat by a percentage while the module runs. */
export type EffectSpec = { stat: string; percent: number };

export type ActiveSpec = {
  /** pulse: runs `duration`, then cools down. toggle: runs until switched off. charge: each use spends a charge. */
  mode: "pulse" | "toggle" | "charge";
  duration: number;
  cooldown: number;
  /** self: its effects apply to the ship. enemy: it needs the lock and `range`, and marks the dummy. */
  target: "self" | "enemy";
  range: number | null;
  effects: EffectSpec[];
  /** What it does to its target, as the game words it (SUPPRESSED, TAUNTED). */
  tags: string[];
  autoOnOverheat: boolean;
  repair: { amount: number; charges: number } | null;
  barrier: { hp: number; regen: number; radius: number; arc: number | null } | null;
  /** Why running it does nothing here (a repair beam with no ally), or null. */
  inert: string | null;
};

export type SimModule = {
  /** Index in the open fit's modules. */
  index: number;
  def: string;
  name: string;
  moduleType: string;
  /** GJ per second while it runs (a weapon: while its group is on). */
  heat: number;
  /** GJ it makes at once each time it starts (a launcher: with each missile). */
  activationHeat: number;
  turret: TurretSpec | null;
  guided: GuidedSpec | null;
  drones: DroneSpec | null;
  active: ActiveSpec | null;
  /** The ability the game gives it, which the test flight doesn't simulate yet. */
  ability: string | null;
};

/** Modules of one kind switched together from one key. */
export type ModuleGroup = { key: string | null; def: string; name: string; kind: "weapon" | "active" | "support"; modules: number[] };

export type SimShip = {
  hullDef: string;
  hullName: string;
  agility: { mass: number; acceleration: number; maxSpeed: number; turnRate: number; turnAcceleration: number };
  reactor: { maxHeat: number; dissipation: number; baseHeat: number; fullLoadHeat: number; timeToScram: number | null };
  sensorRange: number;
  profile: number;
  maxArmor: number;
  maxHull: number;
  /** Simulated modules, by their position here; passive ones are already in the spec rows. */
  modules: SimModule[];
  groups: ModuleGroup[];
  /** The engine's own rows, for the self-checks. */
  engine: { dps: number | null; burstDps: number | null; turretDps: number | null; missileDps: number | null };
};

const HOTKEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];

/** A fact's number: the API's `number`, or the shown value read as one (an older engine sends no number). */
export function factNumber(fact: FactRow | undefined): number | null {
  if (!fact) return null;
  if (typeof fact.number === "number") return fact.number;
  if (fact.value === null) return null;
  const parsed = Number(fact.value.replace(/[,+%]/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

const isPercent = (fact: FactRow) => fact.value !== null && fact.value.includes("%");
const findFact = (facts: readonly FactRow[], id: string) => facts.find((fact) => fact.id === id);

/** An absolute fact (not a percentage change), in base units: kilometres become metres. */
function absolute(facts: readonly FactRow[], id: string): number | null {
  const fact = findFact(facts, id);
  if (!fact || isPercent(fact)) return null;
  const value = factNumber(fact);
  if (value === null) return null;
  return fact.unit === "KM" ? value * 1000 : value;
}

/** The fit's multiplier on a stat: every stage's Multiply change compounded. */
export function statMultiplier(stats: readonly StatLine[], stat: string): number {
  return stats.filter((line) => line.stat === stat && line.operation === "Multiply").reduce((product, line) => product * (1 + line.total), 1);
}

/** A spec row's shown number in base units (kilometres as metres), the fitted value of a comparison. */
export function specNumber(evaluation: Pick<EvaluationResponse, "sections">, id: string): number | null {
  for (const section of evaluation.sections ?? []) {
    const row: SpecRow | undefined = section.rows.find((each) => each.id === id);
    if (!row) continue;
    const value = row.secondary ?? row.primary;
    if (value.number === null) return null;
    return value.unit === "KM" ? value.number * 1000 : value.number;
  }
  return null;
}

function burstOf(evaluation: Pick<EvaluationResponse, "sections">): number | null {
  const row = evaluation.sections?.flatMap((section) => section.rows).find((each) => each.id === "damage-per-second");
  const value = row?.help.statValue ? Number(row.help.statValue.replace(/,/g, "")) : NaN;
  return Number.isFinite(value) ? value : null;
}

/** Each guided launcher's rows, in module order (the engine names them guided-weapon-<item id>). */
function guidedRows(evaluation: Pick<EvaluationResponse, "sections">): Map<string, number>[] {
  return (evaluation.sections ?? [])
    .filter((section) => section.id.startsWith("guided-weapon-"))
    .map((section) => new Map(section.rows.map((row) => [row.id, row.primary.number === null ? NaN : row.primary.unit === "KM" ? row.primary.number * 1000 : row.primary.number])));
}

function turretOf(def: string, facts: readonly FactRow[], stats: readonly StatLine[]): TurretSpec | null {
  const volley = absolute(facts, "TurretVolleyDamage");
  const cycle = absolute(facts, "CycleDuration");
  const maxRange = absolute(facts, "TurretMaxRange");
  if (volley === null || cycle === null || maxRange === null) return null;
  const range = statMultiplier(stats, "TurretRange");
  const magazine = absolute(facts, "TurretMagazineSize");
  const reload = absolute(facts, "TurretReloadRateIdle");
  return {
    volley: volley * statMultiplier(stats, "TurretDamage"),
    cycle: cycle * statMultiplier(stats, "TurretCycleDuration"),
    optimal: (absolute(facts, "TurretOptimalRange") ?? maxRange) * range,
    maxRange: maxRange * range,
    tracking: (absolute(facts, "TurretTrackingSpeed") ?? 0) * statMultiplier(stats, "TurretRotationRate"),
    critChance: Math.min(1, ((absolute(facts, "TurretCritChance") ?? 0) / 100) * statMultiplier(stats, "TurretCritChance")),
    magazine: magazine === null ? null : Math.max(1, Math.round(magazine * statMultiplier(stats, "MaxAmmoCount"))),
    rounds: ROUNDS_PER_VOLLEY[def] ?? 1,
    reloadPerRound: reload === null ? null : reload * statMultiplier(stats, "TurretReloadTime"),
    arc: absolute(facts, "TurretForwardArc"),
  };
}

function laidOf(facts: readonly FactRow[], stats: readonly StatLine[]): LaidSpec | null {
  const trigger = absolute(facts, "MineTriggerRadius");
  if (trigger === null) return null;
  return {
    triggerRadius: trigger * statMultiplier(stats, "MineTriggerRadius"),
    armingTime: (absolute(facts, "MineArmingTime") ?? 0) * statMultiplier(stats, "MineArmingTime"),
    lifetime: absolute(facts, "GuidedFuse") ?? Infinity,
  };
}

const ENEMY_TARGETING = new Set(["SelectedEnemy", "WorldAim", "EnemyAreaAroundCaster"]);

function activeOf(item: CatalogItem | undefined, facts: readonly FactRow[], stats: readonly StatLine[], kind: { turret: boolean; guided: boolean }): ActiveSpec | null {
  if (kind.turret || kind.guided) return null;
  // The tactical stats change only tactical modules. A rolled one's own lines are in its facts and in the
  // fit's total, so the total scales the plain module's numbers.
  const isTactical = item?.moduleType === "Tactical";
  const scaled = isTactical ? item.facts : facts;
  const tactical = (stat: string) => (isTactical ? statMultiplier(stats, stat) : 1);
  const cooldown = absolute(scaled, "DeactivationCooldown");
  const cycle = absolute(scaled, "CycleDuration");
  const heat = absolute(facts, "HeatGeneration");
  const repairAmount = absolute(facts, "RepairAmount");
  const charges = absolute(facts, "ChargeCapacity");
  const barrierHp = absolute(facts, "BarrierHitPoints");
  const repairBeam = absolute(facts, "TurretVolleyDamage") !== null;
  if (cooldown === null && cycle === null && heat === null) return null;
  const range = absolute(scaled, "MaxRange");
  // TACTICAL DURATION changes only a module that holds a status.
  const status = facts.find((fact) => fact.label === "STATUS")?.value ?? null;
  const target = range !== null && ENEMY_TARGETING.has(item?.targeting ?? "") ? "enemy" : "self";
  const mode = barrierHp !== null || repairBeam ? "toggle" : repairAmount !== null && charges !== null ? "charge" : cooldown === null && heat !== null ? "toggle" : "pulse";
  return {
    mode,
    duration: (cycle ?? ASSUMPTIONS.defaultPulseSeconds) * (status === null ? 1 : tactical("TacticalDuration")),
    cooldown: (cooldown ?? 0) / tactical("TacticalCooldownRate"),
    target,
    range: range === null ? null : range * tactical("TacticalMaxRange"),
    effects: facts.filter((fact) => fact.id && isPercent(fact)).map((fact) => ({ stat: fact.id!, percent: factNumber(fact) ?? 0 })),
    tags: target === "enemy" && status !== null ? [status] : [],
    autoOnOverheat: item?.autoActivateOnOverheat === true,
    repair: repairAmount !== null && charges !== null ? { amount: repairAmount, charges } : null,
    barrier:
      barrierHp !== null
        ? { hp: barrierHp, regen: absolute(facts, "BarrierRegenRate") ?? 0, radius: absolute(facts, "BarrierRadius") ?? 60, arc: absolute(facts, "CoverageArc") }
        : null,
    inert: repairBeam ? "REPAIRS AN ALLY: THERE IS NONE HERE" : null,
  };
}

export type ShipInput = {
  fit: OpenFit;
  evaluation: Pick<EvaluationResponse, "sections" | "stats">;
  items: ReadonlyMap<string, CatalogItem>;
  hullName: string;
  /** Each fit module's rolled facts, by module index. */
  facts: readonly (readonly FactRow[])[];
};

export function buildSimShip({ fit, evaluation, items, hullName, facts }: ShipInput): SimShip {
  const stats = evaluation.stats ?? [];
  const guided = guidedRows(evaluation);
  let guidedSeen = 0;
  const modules: SimModule[] = [];
  let moduleHeat = 0;
  fit.modules.forEach((module, index) => {
    const item = items.get(module.item.def);
    const own = facts[index] ?? item?.facts ?? [];
    const heat = absolute(own, "HeatGeneration") ?? 0;
    moduleHeat += heat;
    const turret = item?.moduleType === "Turret" ? turretOf(module.item.def, own, stats) : null;
    let guidedSpec: GuidedSpec | null = null;
    if (absolute(own, "GuidedDamage") !== null) {
      const rows = guided[guidedSeen++];
      const read = (row: string, fact: string, stat: string) => {
        const engine = rows?.get(row);
        return engine !== undefined && Number.isFinite(engine) ? engine : (absolute(own, fact) ?? 0) * statMultiplier(stats, stat);
      };
      guidedSpec = {
        damage: read("missile-damage", "GuidedDamage", "MissileDamage"),
        speed: read("missile-speed", "GuidedSpeed", "MissileSpeed"),
        homing: read("missile-homing", "GuidedHomingStrength", "MissileHomingStrength"),
        range: read("missile-range", "GuidedRange", "MissileRange"),
        count: Math.max(1, Math.round(read("missile-count", "GuidedCount", "MaxMissiles"))),
        fireInterval: absolute(own, "GuidedFireRate") ?? absolute(own, "CycleDuration") ?? 1,
        recharge: read("missile-recharge", "GuidedRechargeTime", "MissileRechargeTime"),
        laid: laidOf(own, stats),
      };
    }
    const bandwidth = absolute(own, "DroneBandwidth");
    const drones = bandwidth !== null ? { count: Math.max(1, Math.round(bandwidth)), repairRate: absolute(own, "DroneRepairRate") ?? 0 } : null;
    const active = activeOf(item, own, stats, { turret: turret !== null, guided: guidedSpec !== null });
    if (!turret && !guidedSpec && !drones && !active) return;
    modules.push({
      index,
      def: module.item.def,
      name: item?.name ?? "UNKNOWN ITEM",
      moduleType: item?.moduleType ?? "None",
      heat,
      activationHeat: absolute(own, "ActivationHeat") ?? 0,
      turret,
      guided: guidedSpec,
      drones,
      active,
      ability: item?.ability?.name ?? null,
    });
  });

  // One group per kind of module: weapons first, then what you switch on, then drones.
  const groups: ModuleGroup[] = [];
  const kindOf = (module: SimModule): ModuleGroup["kind"] => (module.turret || module.guided ? "weapon" : module.drones && !module.active ? "support" : "active");
  for (const kind of ["weapon", "active", "support"] as const) {
    for (const [position, module] of modules.entries()) {
      if (kindOf(module) !== kind) continue;
      const group = groups.find((each) => each.def === module.def && each.kind === kind);
      if (group) group.modules.push(position);
      else groups.push({ key: null, def: module.def, name: module.name, kind, modules: [position] });
    }
  }
  groups.forEach((group, i) => (group.key = HOTKEYS[i] ?? null));

  const fullLoadHeat = specNumber(evaluation, "heat-generation") ?? moduleHeat;
  return {
    hullDef: fit.hull.def,
    hullName,
    agility: {
      mass: specNumber(evaluation, "mass") ?? 0,
      acceleration: specNumber(evaluation, "acceleration") ?? 0,
      maxSpeed: specNumber(evaluation, "max-speed") ?? 0,
      turnRate: specNumber(evaluation, "turn-rate") ?? 0,
      turnAcceleration: specNumber(evaluation, "turn-acceleration") ?? 0,
    },
    reactor: {
      maxHeat: specNumber(evaluation, "max-heat") ?? 0,
      dissipation: specNumber(evaluation, "heat-dissipation") ?? 0,
      baseHeat: Math.max(0, fullLoadHeat - moduleHeat),
      fullLoadHeat,
      timeToScram: specNumber(evaluation, "time-to-scram"),
    },
    sensorRange: specNumber(evaluation, "sensor-range") ?? 0,
    profile: specNumber(evaluation, "profile") ?? 0,
    maxArmor: specNumber(evaluation, "max-armor") ?? 0,
    maxHull: specNumber(evaluation, "max-hull") ?? 0,
    modules,
    groups,
    engine: {
      dps: specNumber(evaluation, "damage-per-second"),
      burstDps: burstOf(evaluation),
      turretDps: specNumber(evaluation, "turret-dps"),
      missileDps: specNumber(evaluation, "missile-dps"),
    },
  };
}

/** A turret's damage per second through reloads, as the engine reckons it: each volley's cycle, then reloading its rounds. */
export function sustainedDps(turret: Pick<TurretSpec, "volley" | "cycle" | "magazine" | "rounds" | "reloadPerRound">): number {
  if (turret.magazine === null || turret.reloadPerRound === null) return turret.volley / turret.cycle;
  return turret.volley / (turret.cycle + turret.rounds * turret.reloadPerRound);
}

/** What the model's numbers come to, beside the engine's rows (the page's self-checks). */
export function modelChecks(ship: SimShip) {
  const turrets = ship.modules.flatMap((module) => (module.turret ? [module.turret] : []));
  const guided = ship.modules.flatMap((module) => (module.guided ? [module.guided] : []));
  const turretDps = turrets.reduce((sum, turret) => sum + sustainedDps(turret), 0);
  const turretBurst = turrets.reduce((sum, turret) => sum + turret.volley / turret.cycle, 0);
  const missileDps = guided.reduce((sum, launcher) => sum + launcher.damage / launcher.recharge, 0);
  const missileBurst = guided.reduce((sum, launcher) => sum + launcher.damage / launcher.fireInterval, 0);
  const net = ship.reactor.fullLoadHeat - ship.reactor.dissipation;
  return {
    turretDps,
    missileDps,
    dps: turretDps + missileDps,
    burstDps: turretBurst + missileBurst,
    timeToScram: net > 0 ? ship.reactor.maxHeat / net : null,
  };
}
