// The test flight's core against the engine's own numbers on recorded fits (__fixtures__, recorded with
// scripts/record-sim-fixtures.mjs): the model's DPS, burst and time to scram match the engine's rows, and a
// flight held steady long enough deals the engine's DPS and scrams when the engine says it would.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { ASSUMPTIONS } from "./assumptions.ts";
import { stepFlight } from "./flight.ts";
import { buildSimShip, modelChecks, sustainedDps } from "./ship-model.ts";
import { hitChance, rangeFactor } from "./turrets.ts";
import { createWorld, distanceToDummy, recentDps, step, STEP, toggleGroup, toggleLock } from "./world.ts";

const fixture = (name) => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}.json`, import.meta.url), "utf8"));
const shipOf = (name) => {
  const recorded = fixture(name);
  return buildSimShip({ fit: recorded.fit, evaluation: recorded.evaluation, items: new Map(recorded.items.map((item) => [item.def, item])), hullName: recorded.hullName, facts: recorded.facts });
};
const near = (actual, expected, tolerance, message) => assert.ok(Math.abs(actual - expected) <= Math.abs(expected) * tolerance, `${message}: ${actual} vs ${expected}`);
const still = { turn: 0, thrust: false, drift: false };
const run = (world, seconds, input = still) => {
  for (let i = 0; i < Math.round(seconds / STEP); i++) step(world, input);
};
/** A world with the ship parked `distance` metres from the dummy and the dummy locked. */
const parked = (ship, distance, seed = 1) => {
  const world = createWorld(ship, seed);
  world.dummy.y = distance;
  toggleLock(world);
  assert.equal(world.locked, true);
  return world;
};
const withoutCrits = (ship) => ({ ...ship, modules: ship.modules.map((module) => (module.turret ? { ...module, turret: { ...module.turret, critChance: 0 } } : module)) });

test("the model's DPS, burst and time to scram match the engine's rows on every recorded fit", () => {
  for (const name of ["condor", "eidolon", "beltane"]) {
    const ship = shipOf(name);
    const checks = modelChecks(ship);
    near(checks.dps, ship.engine.dps, 0.001, `${name} DPS`);
    near(checks.burstDps, ship.engine.burstDps, 0.001, `${name} burst`);
    near(checks.timeToScram, ship.reactor.timeToScram, 0.001, `${name} time to scram`);
  }
});

test("the ship model reads the spec rows, groups modules under keys and keeps passive modules out", () => {
  const condor = shipOf("condor");
  assert.equal(condor.hullName, "CONDOR");
  near(condor.agility.maxSpeed, 400, 0.001, "max speed");
  near(condor.sensorRange, 4490, 0.01, "sensor range in metres");
  assert.deepEqual(condor.groups.map((group) => [group.key, group.kind, group.name, group.modules.length]), [
    ["1", "weapon", "AUTO-CANNON", 4],
    ["2", "active", "AUTO VENTING", 1],
    ["3", "active", "SMOKE PROJECTOR", 1],
    ["4", "active", "HEAVY REPAIRER", 1],
  ]);
  const venting = condor.modules.find((module) => module.name === "AUTO VENTING").active;
  assert.equal(venting.autoOnOverheat, true);
  assert.deepEqual(venting.effects, [
    { stat: "HeatDissipation", percent: 1200 },
    { stat: "TurnRate", percent: -50 },
  ]);
  const painter = shipOf("eidolon").modules.find((module) => module.name === "TARGET PAINTER").active;
  assert.equal(painter.target, "enemy");
  assert.deepEqual(painter.tags, ["MARKED"]);
});

test("flight reaches max speed and no more, turns no faster than turn rate, and drift keeps the velocity", () => {
  const limits = { acceleration: 100, maxSpeed: 400, turnRate: 30, turnAcceleration: 60 };
  const body = { x: 0, y: 0, vx: 0, vy: 0, heading: 0, spin: 0 };
  for (let i = 0; i < 600; i++) stepFlight(body, { turn: 1, thrust: true, drift: false }, limits, STEP);
  near(Math.hypot(body.vx, body.vy), 400, 0.001, "a steady turn keeps max speed");
  near(body.spin, (30 * Math.PI) / 180, 0.001, "spin");
  const course = Math.atan2(body.vx, body.vy);
  near(Math.cos(course - body.heading), 1, 0.01, "the velocity follows the nose");
  const before = { vx: body.vx, vy: body.vy };
  for (let i = 0; i < 60; i++) stepFlight(body, { turn: 1, thrust: false, drift: true }, limits, STEP);
  assert.deepEqual({ vx: body.vx, vy: body.vy }, before, "drift keeps the velocity while the nose turns");
  for (let i = 0; i < 300; i++) stepFlight(body, { turn: 0, thrust: false, drift: false }, limits, STEP);
  assert.equal(Math.hypot(body.vx, body.vy), 0, "without thrust it comes to a stop");
});

test("a parked ship inside optimal hits every volley and deals the engine's sustained turret DPS", () => {
  const ship = withoutCrits(shipOf("condor"));
  const world = parked(ship, 1000);
  run(world, 300);
  assert.equal(world.totals.hits, world.totals.volleys);
  near(world.totals.damage / world.t, ship.engine.turretDps, 0.03, "sustained DPS");
});

test("past optimal a volley does less, and nothing at max range; tracking past the turret's limit costs hits", () => {
  const turret = { optimal: 1000, maxRange: 3000 };
  assert.equal(rangeFactor(turret, 900), 1);
  assert.equal(rangeFactor(turret, 2000), 0.5);
  assert.equal(rangeFactor(turret, 3000), 0);
  assert.equal(hitChance(20, 15), 1);
  assert.equal(hitChance(20, 40), 0.25);
  const ship = withoutCrits(shipOf("condor"));
  const turret0 = ship.modules[0].turret;
  const far = parked(ship, (turret0.optimal + turret0.maxRange) / 2);
  run(far, 120);
  near(far.totals.damage / far.t, ship.engine.turretDps / 2, 0.05, "half damage halfway to max range");
});

test("a magazine empties, then reloads in full before the next volley", () => {
  const ship = shipOf("condor");
  const turret = ship.modules[0].turret;
  const world = parked(ship, 1000);
  run(world, turret.magazine * turret.cycle - STEP);
  assert.equal(world.modules[0].mag, 0, "empty after a magazine of volleys");
  assert.ok(world.modules[0].reloadLeft > 0, "reloading");
  const volleys = world.totals.volleys;
  run(world, turret.magazine * turret.reloadPerRound - 0.1);
  assert.equal(world.totals.volleys, volleys, "no volley while it reloads");
  run(world, 0.2);
  assert.ok(world.totals.volleys > volleys, "it fires again once reloaded");
});

test("one seed replays the same flight", () => {
  const ship = shipOf("beltane");
  const fly = () => {
    const world = parked(ship, 2500, 7);
    run(world, 30, { turn: 1, thrust: true, drift: false });
    return [world.totals, world.body.x, world.body.y, world.heat];
  };
  assert.deepEqual(fly(), fly());
});

test("missiles fly to the dummy and keep up the engine's missile DPS", () => {
  const ship = shipOf("eidolon");
  const world = parked(ship, 2000);
  run(world, 6);
  assert.ok(world.totals.missiles > 0, "missiles hit");
  assert.ok(recentDps(world) > 0);
  // The loaded salvo lands first; after that the launchers keep up their recharge rate.
  run(world, 894);
  near(world.totals.damage / world.t, ship.engine.missileDps, 0.05, "missile DPS");
});

test("ECM needs the lock and range, marks the dummy for its cycle, then cools down", () => {
  const ship = shipOf("eidolon");
  const world = createWorld(ship);
  const painter = ship.groups.findIndex((group) => group.name === "TARGET PAINTER");
  toggleGroup(world, painter);
  assert.match(world.notice.text, /NEEDS A LOCK/);
  toggleLock(world);
  toggleGroup(world, painter);
  assert.deepEqual(world.dummy.tags.map((tag) => tag.tag), ["MARKED"]);
  const spec = ship.modules[ship.groups[painter].modules[0]].active;
  run(world, spec.duration + 0.1);
  assert.deepEqual(world.dummy.tags, []);
  toggleGroup(world, painter);
  assert.match(world.notice.text, /COOLS DOWN/);
});

test("under full load the reactor scrams when the engine says, auto venting fires once unstable, and a scram resets at half heat", () => {
  const ship = shipOf("condor");
  const world = parked(ship, 1000);
  // Every active module running for good: the engine's full load.
  world.modules.forEach((state, i) => {
    if (ship.modules[i].active) {
      state.running = true;
      state.runLeft = Infinity;
      if (ship.modules[i].active.autoOnOverheat) state.running = false;
    }
  });
  let unstableAt = null;
  while (world.reactor !== "scram" && world.t < 60) {
    step(world, still);
    if (unstableAt === null && world.reactor === "unstable") unstableAt = world.t;
  }
  assert.ok(unstableAt !== null, "it went unstable first");
  const venting = ship.modules.findIndex((module) => module.name === "AUTO VENTING");
  assert.equal(world.modules[venting].cooldownLeft > 0 || world.modules[venting].running, true, "auto venting fired");
  assert.equal(world.reactor, "scram");
  // Venting at +1200% dissipation for 3 s delays the scram past the engine's figure, which assumes no vent.
  assert.ok(world.t > ship.reactor.timeToScram, `${world.t} > ${ship.reactor.timeToScram}`);
  assert.ok(world.modules.every((state) => !state.running), "a scram stops every module");
  while (world.reactor === "scram") step(world, still);
  assert.ok(world.heat <= ship.reactor.maxHeat * ASSUMPTIONS.scramResetAt + 1);
});

test("without venting, full load scrams at the engine's time to scram", () => {
  const ship = shipOf("condor");
  const noVent = { ...ship, modules: ship.modules.map((module) => (module.active ? { ...module, active: { ...module.active, autoOnOverheat: false } } : module)) };
  const world = parked(noVent, 1000);
  // Every module that makes heat, running for good; the vent stays off.
  world.modules.forEach((state, i) => {
    if (noVent.modules[i].active && noVent.modules[i].heat > 0) {
      state.running = true;
      state.runLeft = Infinity;
    }
  });
  while (world.reactor !== "scram" && world.t < 60) step(world, still);
  near(world.t, ship.reactor.timeToScram, 0.01, "time to scram");
});

test("the lock drops outside sensor range", () => {
  const ship = shipOf("condor");
  const world = parked(ship, 1000);
  world.dummy.y = ship.sensorRange + 500;
  step(world, still);
  assert.equal(world.locked, false);
  toggleLock(world);
  assert.equal(world.locked, false);
  assert.match(world.notice.text, /OUTSIDE SENSOR RANGE/);
  assert.ok(distanceToDummy(world) > ship.sensorRange);
});

test("sustainedDps counts a magazine and its full reload", () => {
  assert.equal(sustainedDps({ volley: 10, cycle: 1, magazine: 10, reloadPerRound: 1 }), 5);
  assert.equal(sustainedDps({ volley: 10, cycle: 0.5, magazine: null, reloadPerRound: null }), 20);
});
