import test from "node:test";
import assert from "node:assert/strict";
import { FIXTURES } from "../../lib/engine/stub-engine.mjs";
import { bareHullStats } from "../../lib/engine/hull-stats.ts";
import { hullGroups, hullRoles, hullShape, misfits, openCells, slotCounts } from "./hulls.ts";
import { indexCatalog } from "./rules.ts";

const catalog = FIXTURES.catalog;
const cat = indexCatalog(catalog);
const hull = (name) => catalog.hulls.find((each) => each.name === name);
const names = (groups) => groups.map((group) => [group.role, group.hulls.map((each) => each.name)]);
const ALL = { query: "", role: "", sort: "role" };

test("hulls group by role, and search and role narrow them", () => {
  assert.deepEqual(names(hullGroups(catalog.hulls, ALL, {})), [["Artillery", ["TALON"]], ["Destroyer", ["SCARAB"]], ["Interceptor", ["SERAPH"]]]);
  assert.deepEqual(names(hullGroups(catalog.hulls, { ...ALL, query: "ser" }, {})), [["Interceptor", ["SERAPH"]]]);
  assert.deepEqual(names(hullGroups(catalog.hulls, { ...ALL, query: "destroyer" }, {})), [["Destroyer", ["SCARAB"]]]);
  assert.deepEqual(names(hullGroups(catalog.hulls, { ...ALL, role: "Artillery" }, {})), [["Artillery", ["TALON"]]]);
  assert.deepEqual(hullGroups(catalog.hulls, { ...ALL, role: "Artillery", query: "scarab" }, {}), []);
  assert.deepEqual(hullRoles(catalog.hulls).map(({ role, count }) => `${role} ${count}`), ["Artillery 1", "Destroyer 1", "Interceptor 1"]);
});

test("sorting by a stat makes one list, highest first, a hull without the stat last", () => {
  const speed = (number) => [{ id: "max-speed", short: "SPEED", label: "MAX VELOCITY", text: String(number), unit: "M/S", number }];
  const stats = { [hull("SCARAB").def]: speed(271), [hull("SERAPH").def]: speed(343) };
  assert.deepEqual(names(hullGroups(catalog.hulls, { ...ALL, sort: "max-speed" }, stats)), [[null, ["SERAPH", "SCARAB", "TALON"]]]);
});

test("a hull's counts and drawing cover exactly its open cells", () => {
  for (const each of catalog.hulls) {
    const shape = hullShape(each);
    assert.equal(shape.cells.length, openCells(each));
    assert.equal(slotCounts(each).reduce((sum, { count }) => sum + count, 0), openCells(each), each.name);
    assert.ok(shape.cells.every((cell) => cell.x >= 0 && cell.x < shape.cols && cell.y >= 0 && cell.y < shape.rows));
  }
});

test("misfits counts the modules that can't stay, none on the fit's own hull", () => {
  const fit = FIXTURES.fit;
  assert.equal(misfits(cat, fit, fit.hull.def), 0);
  const other = catalog.hulls.find((each) => each.def !== fit.hull.def);
  assert.ok(misfits(cat, fit, other.def) > 0);
  assert.equal(misfits(cat, { ...fit, modules: [] }, other.def), 0);
});

test("the server asks the engine once per hull and catalog, and retries what failed after a while", async () => {
  const fresh = { ...catalog };
  let asked = [];
  let up = false;
  let time = 1_000;
  const engine = {
    evaluate: async (fit) => {
      asked.push(fit.hull.def);
      return up ? { ok: true, value: FIXTURES.evaluateValid } : { ok: false, error: { kind: "unreachable", message: "" } };
    },
  };
  assert.deepEqual(await bareHullStats(engine, fresh, () => time), {}, "engine down: nothing, but no error");
  asked = [];
  up = true;
  assert.deepEqual(await bareHullStats(engine, fresh, () => time), {}, "not asked again at once");
  assert.equal(asked.length, 0);
  time += 60_000;
  const [stats] = await Promise.all([bareHullStats(engine, fresh, () => time), bareHullStats(engine, fresh, () => time)]);
  assert.deepEqual(asked.toSorted(), catalog.hulls.map((each) => each.def).toSorted(), "two visitors, one question a hull");
  assert.deepEqual(stats[hull("TALON").def].map((stat) => stat.short), ["EHP", "HEAT", "SPEED", "SENSOR"]);
  assert.equal(typeof stats[hull("TALON").def][0].number, "number");
  await bareHullStats(engine, fresh, () => time + 60_000);
  assert.equal(asked.length, catalog.hulls.length, "then it is kept");
});
