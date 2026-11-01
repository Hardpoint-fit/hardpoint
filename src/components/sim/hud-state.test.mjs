// The test flight's panels read off the world: speed and heading, the range band, and each module group's
// status as it fires, reloads, runs and cools down.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildSimShip } from "../../lib/sim/ship-model.ts";
import { createWorld, step, STEP, toggleGroup, toggleLock } from "../../lib/sim/world.ts";
import { readHud } from "./hud-state.ts";

const recorded = JSON.parse(readFileSync(new URL("../../lib/sim/__fixtures__/condor.json", import.meta.url), "utf8"));
const ship = buildSimShip({ fit: recorded.fit, evaluation: recorded.evaluation, items: new Map(recorded.items.map((item) => [item.def, item])), hullName: recorded.hullName, facts: recorded.facts });
const still = { turn: 0, thrust: false, drift: false };
const run = (world, seconds, input = still) => {
  for (let i = 0; i < Math.round(seconds / STEP); i++) step(world, input);
};

test("a fresh flight reads at rest, unlocked, weapons on and actives ready", () => {
  const hud = readHud(createWorld(ship));
  assert.equal(hud.speed, 0);
  assert.equal(hud.locked, false);
  assert.equal(hud.band, "FALLOFF", "the dummy starts 2 km out: past the auto-cannons' optimal, inside max range");
  assert.deepEqual(
    hud.groups.map((group) => [group.key, group.name, group.status]),
    [
      ["1", "AUTO-CANNON", "MAG 20/20"],
      ["2", "AUTO VENTING", "READY"],
      ["3", "SMOKE PROJECTOR", "READY"],
      ["4", "HEAVY REPAIRER", "READY · 4 CHARGES"],
    ],
  );
});

test("the panels follow the flight: thrust, firing, a reload and a module's run and cooldown", () => {
  const world = createWorld(ship);
  run(world, 2, { turn: 0, thrust: true, drift: false });
  assert.ok(readHud(world).speed > 0);
  toggleLock(world);
  run(world, 9);
  assert.match(readHud(world).groups[0].status, /^RELOADING/);
  assert.ok(readHud(world).damage > 0);
  toggleGroup(world, 1);
  assert.match(readHud(world).groups[1].status, /^RUNNING/);
  run(world, 3.1);
  assert.match(readHud(world).groups[1].status, /^COOLDOWN/);
  toggleGroup(world, 0);
  assert.equal(readHud(world).groups[0].status, "OFF");
});
