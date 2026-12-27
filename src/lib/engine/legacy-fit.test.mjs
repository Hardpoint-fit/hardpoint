// Converting fits from before the Atlas, on the recorded catalog and a real version 1 fit.
import assert from "node:assert/strict";
import test from "node:test";
import { conversionNote, currentFit, isLegacyFit } from "./legacy-fit.ts";
import { isEditableFit, isEditableStoredFit } from "./open-fit.ts";
import { FP_ONE, clampToRange, invertValue, poolEntries, rangeOf } from "./roll-ranges.ts";
import { FIXTURES } from "./stub-engine.mjs";

const { catalog, fitLegacy } = FIXTURES;
const integers = new Set(catalog.stats.filter((stat) => stat.integer).map((stat) => stat.id));
const isInteger = (stat) => integers.has(stat);
const pools = new Map(catalog.modifierPools.map((pool) => [pool.moduleType, pool.modifiers]));
const item = (name) => catalog.items.find((each) => each.name === name);

/** A version 1 fit holding one item with these lines. */
const holding = (def, roll) => {
  const fit = structuredClone(fitLegacy);
  fit.modules = [{ ...fit.modules[0], item: { def, patina: 0, roll: { ...fit.hull.roll, rarity: "Augmented", ...roll } } }];
  return fit;
};
const line = (option, tier, value, extra = {}) => ({ ...fitLegacy.modules.flatMap((each) => each.item.roll.modifiers)[0], stat: option.entry.stat, operation: option.entry.operation, slot: option.slot, tier, value: String(value), isInverted: false, ...extra });
const REPAIR = item("REPAIR BEAM");
/** A pool line of the item whose first tier is a range with room inside, of a stat no other entry of the pool gives. */
const only = poolEntries(REPAIR, null, pools, isInteger).find((option, _, all) => all.filter((other) => other.entry.stat === option.entry.stat && other.entry.operation === option.entry.operation).length === 1 && option.entry.operation === "Multiply" && option.entry.tiers[0].allowed && Number(option.entry.tiers[0].max) - Number(option.entry.tiers[0].min) > 10);
const tierOf = (option) => option.entry.tiers.find((tier) => tier.tier === 1);

test("a current fit comes back as the same object", () => {
  const result = currentFit(FIXTURES.fit, catalog);
  assert.equal(result.fit, FIXTURES.fit);
  assert.equal(result.conversion, null);
});

test("the recorded version 1 fit converts to the fit the API calls valid", () => {
  const before = structuredClone(fitLegacy);
  const { fit, conversion } = currentFit(fitLegacy, catalog);
  assert.deepEqual(fitLegacy, before, "the stored fit isn't touched");
  assert.deepEqual(fit.progression, { xp: fitLegacy.progression.affinityXp, atlasRevision: 0, nodes: [], sigilPoints: 0, sigilRegion: null });
  // fit.json is this conversion against the whole catalog, and evaluate-valid.json the API's verdict on it.
  assert.deepEqual({ ...fit, progression: FIXTURES.fit.progression }, FIXTURES.fit);
  assert.deepEqual(conversion, { hadPoints: true, adjustedRolls: 1, changedAmmo: 0 });
  assert.equal(isLegacyFit(fitLegacy), true);
  assert.equal(isLegacyFit(fit), false);
  assert.equal(isEditableFit(fit), true);
  assert.equal(isEditableFit(fitLegacy), false, "the save action takes only the current format");
  assert.equal(isEditableStoredFit(fitLegacy), true);
});

test("a value moves only when no tier range holds it, and then to the nearest end", () => {
  const { min, max } = tierOf(only);
  const inside = Math.round((Number(min) + Number(max)) / 2);
  const convert = (value, extra) => currentFit(holding(REPAIR.def, { modifiers: [line(only, 1, value, extra)] }), catalog);
  const same = convert(inside);
  assert.equal(same.conversion.adjustedRolls, 0);
  assert.equal(same.fit.modules[0].item.roll.modifiers[0].value, String(inside));
  assert.equal(convert(Math.max(Number(min), Number(max)) + 500).fit.modules[0].item.roll.modifiers[0].value, String(Math.max(Number(min), Number(max))));
  assert.equal(convert(Math.min(Number(min), Number(max)) - 500).fit.modules[0].item.roll.modifiers[0].value, String(Math.min(Number(min), Number(max))));
});

test("an inverted line is judged by the value it rolled, and stays inverted", () => {
  const top = Math.max(Number(tierOf(only).min), Number(tierOf(only).max));
  const { fit } = currentFit(holding(REPAIR.def, { modifiers: [line(only, 1, invertValue("Multiply", top + 500), { isInverted: true })] }), catalog);
  const [modifier] = fit.modules[0].item.roll.modifiers;
  assert.equal(modifier.isInverted, true);
  assert.equal(modifier.value, String(invertValue("Multiply", top)));
});

test("a line the game no longer rolls, an unknown item and a value that isn't a number stay as they are", () => {
  const gone = [line(only, 1, 70000, { stat: "NoSuchStat" }), line(only, 1, "abc"), line(only, 99, 70000)];
  const { fit, conversion } = currentFit(holding(REPAIR.def, { modifiers: gone }), catalog);
  assert.deepEqual(fit.modules[0].item.roll.modifiers, gone);
  assert.equal(conversion.adjustedRolls, 0);
  assert.deepEqual(currentFit(holding("12345", { modifiers: gone }), catalog).fit.modules[0].item.roll.modifiers, gone);
});

test("template lines and scaled strengths move into the template's ranges", () => {
  const artifact = catalog.artifacts.find((each) => each.scaledStat !== null);
  const [low, high] = [Number(artifact.scaledStat.min), Number(artifact.scaledStat.max)].sort((a, b) => a - b);
  const template = artifact.modifiers[0];
  const range = rangeOf(isInteger, template.stat, template.operation, template.min, template.max);
  const roll = {
    rarity: "Artifact",
    artifact: artifact.def,
    modifiers: [{ ...line(only, 1, range.max + 5 * FP_ONE), stat: template.stat, operation: template.operation }],
    scaledStat: { rule: artifact.scaledStat.rule, strength: String(high + 100) },
  };
  const { fit, conversion } = currentFit(holding(artifact.item, roll), catalog);
  assert.equal(fit.modules[0].item.roll.modifiers[0].value, String(range.max));
  assert.equal(fit.modules[0].item.roll.scaledStat.strength, String(high));
  assert.ok(low <= high);
  assert.equal(conversion.adjustedRolls, 2);
});

test("a Visage hull's lines are its artifact's too", () => {
  const talon = catalog.hulls.find((hull) => hull.name === "TALON");
  const artifact = catalog.artifacts.find((each) => each.item === talon.def);
  const modifiers = artifact.modifiers.map((each) => ({ ...line(only, each.tier, Number(each.max) + 500), stat: each.stat, operation: each.operation, slot: 0 }));
  const hull = { def: talon.def, patina: 0, roll: { ...fitLegacy.hull.roll, rarity: "Visage", artifact: artifact.def, modifiers } };
  const { fit, conversion } = currentFit({ ...structuredClone(fitLegacy), modules: [], ammo: [], hull }, catalog);
  assert.deepEqual(fit.hull.roll.modifiers.map((each) => each.value), artifact.modifiers.map((each) => each.max));
  assert.equal(conversion.adjustedRolls, 4);
});

test("without a catalog only the progression converts", () => {
  const { fit, conversion } = currentFit(fitLegacy, null);
  assert.equal(fit.version, 2);
  assert.deepEqual(fit.modules, fitLegacy.modules);
  assert.equal(conversion.adjustedRolls, 0);
});

test("damaged version 1 JSON converts without throwing", () => {
  for (const progression of [null, 7, {}, { affinityXp: -5, allocatedPoints: "x" }, { affinityXp: 1.5 }]) {
    assert.equal(currentFit({ ...fitLegacy, progression }, catalog).fit.progression.xp, 0);
  }
  for (const modules of [null, [null], [{}], [{ item: null }], [{ item: { def: "1", roll: { modifiers: [null] } } }]]) {
    assert.doesNotThrow(() => currentFit({ ...fitLegacy, modules }, catalog));
  }
});

test("a type override's pool is read at the item's size, inside the range the API computes", () => {
  const type = catalog.modifierPools.find((pool) => pool.moduleType === "Shield");
  const roll = { modifierPool: { prefix: [], suffix: [] }, modifierRange: "78643", typeOverrides: ["Shield"] };
  const scaled = poolEntries({ def: "1", roll }, "Shield", pools, isInteger);
  const base = [...type.modifiers.prefix, ...type.modifiers.suffix].filter((entry) => entry.onlyOnModule === null);
  assert.equal(scaled.length, base.length);
  for (const { entry } of scaled) {
    const from = base.find((each) => each.stat === entry.stat && each.operation === entry.operation && each.group === entry.group);
    entry.tiers.forEach((tier, i) => {
      const origin = entry.operation === "Multiply" ? FP_ONE : 0;
      const whole = entry.operation === "Add" && isInteger(entry.stat);
      const [low, high] = [from.tiers[i].min, from.tiers[i].max].map((value) => (whole ? Number(value) : origin + ((Number(value) - origin) * 78643) / FP_ONE)).sort((a, b) => a - b);
      const [min, max] = [Number(tier.min), Number(tier.max)].sort((a, b) => a - b);
      assert.ok(min >= low - 1 && max <= high + 1 && min - low < 6 && high - max < 6, `${entry.stat} ${low}..${high} gave ${min}..${max}`);
    });
  }
  assert.equal(poolEntries({ def: "1", roll }, null, pools, isInteger).length, 0, "no override, no other pool");
});

test("whole-number stats clamp to whole numbers", () => {
  const range = rangeOf(() => true, "Any", "Add", String(1.5 * FP_ONE), String(4.5 * FP_ONE));
  assert.deepEqual(range, { min: 2 * FP_ONE, max: 4 * FP_ONE, step: FP_ONE });
  assert.equal(clampToRange(range, 9 * FP_ONE), 4 * FP_ONE);
  assert.equal(clampToRange(range, 2.6 * FP_ONE), 3 * FP_ONE);
});

test("the note says only what changed", () => {
  assert.equal(conversionNote({ hadPoints: false, adjustedRolls: 0, changedAmmo: 0 }), "MADE BEFORE THE ATLAS.");
  assert.equal(conversionNote({ hadPoints: true, adjustedRolls: 0, changedAmmo: 0 }), "MADE BEFORE THE ATLAS. ITS AFFINITY POINTS ARE GONE.");
  assert.equal(conversionNote({ hadPoints: true, adjustedRolls: 1, changedAmmo: 0 }), "MADE BEFORE THE ATLAS. ITS AFFINITY POINTS ARE GONE AND 1 ROLL WAS ADJUSTED TO THE CURRENT GAME.");
  assert.equal(conversionNote({ hadPoints: false, adjustedRolls: 3, changedAmmo: 0 }), "MADE BEFORE THE ATLAS. 3 ROLLS WERE ADJUSTED TO THE CURRENT GAME.");
  assert.equal(conversionNote({ hadPoints: true, adjustedRolls: 0, changedAmmo: 4 }), "MADE BEFORE THE ATLAS. ITS AFFINITY POINTS ARE GONE AND THE AMMO OF 4 MODULES WAS UPDATED.");
  assert.equal(conversionNote({ hadPoints: true, adjustedRolls: 2, changedAmmo: 1 }), "MADE BEFORE THE ATLAS. ITS AFFINITY POINTS ARE GONE, 2 ROLLS WERE ADJUSTED TO THE CURRENT GAME AND THE AMMO OF 1 MODULE WAS UPDATED.");
});

test("ammo the module no longer takes becomes its default, and goes where there is none to take", () => {
  // HighExplosive is what the published fits hold: the game has renamed it, and some weapons now fire Kinetic.
  const payloads = [["Explosive"], ["Kinetic"], ["Kinetic", "Explosive"], []];
  const [flak, cannon, both, none] = payloads.map((each, i) => ({ ...REPAIR, def: `90${i}`, payloads: each }));
  const armed = { ...catalog, items: [...catalog.items, flak, cannon, both, none] };
  const fit = structuredClone(fitLegacy);
  const defs = [flak.def, cannon.def, both.def, both.def, none.def, "12345", REPAIR.def];
  fit.modules = defs.map((def) => ({ ...fit.modules[0], item: { ...fit.modules[0].item, def, roll: { ...fit.modules[0].item.roll, modifiers: [] } } }));
  fit.ammo = ["HighExplosive", "HighExplosive", "HighExplosive", "Explosive", "HighExplosive", "HighExplosive", "ArmorRepairCharge"].map((ammoType, moduleIndex) => ({ moduleIndex, ammoType }));
  const before = structuredClone(fit);
  const converted = currentFit(fit, armed);
  assert.deepEqual(converted.fit.ammo, [
    { moduleIndex: 0, ammoType: "Explosive" },
    { moduleIndex: 1, ammoType: "Kinetic" },
    { moduleIndex: 2, ammoType: "Kinetic" },
    { moduleIndex: 3, ammoType: "Explosive" },
    { moduleIndex: 6, ammoType: "ArmorRepairCharge" },
  ]);
  assert.equal(converted.conversion.changedAmmo, 5);
  assert.deepEqual(fit, before, "the stored fit isn't touched");
  assert.deepEqual(currentFit(fit, null).fit.ammo, fit.ammo, "without a catalog there is nothing to go by");
  for (const ammo of [null, [null], [{}], [{ moduleIndex: 99, ammoType: "HighExplosive" }]]) {
    assert.deepEqual(currentFit({ ...fit, ammo }, armed).fit.ammo, ammo, "damaged entries stay for the engine to refuse");
  }
});
