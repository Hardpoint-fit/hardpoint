// The Atlas rules on the recorded tree, held to the API's own verdicts (atlas-oracle.json).
import assert from "node:assert/strict";
import test from "node:test";
import { FIXTURES } from "../../lib/engine/stub-engine.mjs";
import {
  atlasTag, budgetOf, choiceFor, choose, compareAtlas, effectsOf, giveBack, indexAtlas, landmarkOf, levelOf, loadExample, picksOf, problemOf, readProgression,
  returnedWith, routeTo, searchAtlas, setLevel, settle, summarize, take, topRegion,
} from "./atlas.ts";

const atlas = FIXTURES.catalog.atlas;
const index = indexAtlas(atlas);
const node = (id) => index.nodes.get(id);
const at = (level, nodes = [], more = {}) => ({ xp: atlas.levelXp[level - 1], atlasRevision: nodes.length > 0 ? atlas.revision : 0, nodes, sigilPoints: 0, sigilRegion: null, ...more });
const full = at(atlas.maxLevel);
const example = (i = 0) => at(atlas.maxLevel, atlas.examples[i].nodes);
const ids = (progression) => progression.nodes.map((held) => held.id);
const isValid = (progression) => assert.equal(problemOf(index, progression), null);
/** The node farthest from the start, and every node by distance from it. */
const byDistance = atlas.nodes.filter((each) => each.enabled).map((each) => ({ id: each.id, cost: routeTo(index, full, each.id).path.length })).sort((a, b) => a.cost - b.cost);

/** The tree with one node switched off, which the recorded one no longer has: a node next to the example's, so nothing else refuses it. */
const off = example().nodes.flatMap((held) => node(held.id).neighbours).find((id) => problemOf(index, at(atlas.maxLevel, [...example().nodes, { id, choice: choiceFor(node(id), {}) }])) === null);
const switchedOff = indexAtlas({ ...atlas, nodes: atlas.nodes.map((each) => (each.id === off ? { ...each, enabled: false } : each)) });

for (const { name, progression, valid, issues } of FIXTURES.atlasOracle.cases) {
  test(`problemOf agrees with the API on ${name}`, () => {
    assert.equal(problemOf(index, progression) === null, valid, issues.join());
  });
}

test("levels and points: two a level, up to the tree's most", () => {
  assert.equal(levelOf(atlas, 0), 1);
  assert.equal(levelOf(atlas, atlas.levelXp[9]), 10);
  assert.equal(levelOf(atlas, atlas.levelXp[9] - 1), 9);
  assert.equal(levelOf(atlas, 1e12), atlas.maxLevel);
  assert.equal(budgetOf(index, at(10)).total, 20);
  assert.equal(budgetOf(index, full).anywhere, atlas.maxPoints);
});

test("every enabled node can be reached, by a path of joined nodes with no rival or disabled node on it", () => {
  for (const { id, cost } of byDistance) {
    if (id === atlas.startNode) continue;
    const { path, refusal } = routeTo(index, full, id);
    assert.ok(cost > 0 && path.at(-1) === id, `node ${id}`);
    if (refusal === null) isValid(at(atlas.maxLevel, path.map((each) => ({ id: each, choice: choiceFor(node(each), {}) }))));
  }
});

test("a route is the shortest from anything held", () => {
  const far = byDistance.at(-1).id;
  const taken = take(index, full, far);
  const half = ids(taken)[Math.floor(taken.nodes.length / 2)];
  const next = node(half).neighbours.find((id) => !ids(taken).includes(id) && node(id).enabled) ?? null;
  if (next !== null) assert.equal(routeTo(index, taken, next).path.length, 1);
  assert.deepEqual(routeTo(index, taken, far), { path: [], refusal: null }, "a held node costs nothing");
});

test("refusals: points, a held rival, a disabled node", () => {
  const far = byDistance.at(-1);
  const poor = routeTo(index, at(1), far.id);
  assert.deepEqual(poor.refusal, { reason: "points", short: far.cost - 2, sigilOnly: false });
  assert.equal(poor.path.length, far.cost, "the way is still shown");
  assert.equal(take(index, at(1), far.id).nodes.length, 0);
  assert.equal(routeTo(index, full, off).refusal, null);
  assert.deepEqual(routeTo(switchedOff, full, off).refusal, { reason: "disabled" });
  assert.deepEqual(routeTo(index, full, 999999).refusal, { reason: "unreachable" });
  for (const rival of atlas.nodes.filter((each) => each.rivals.length > 0)) {
    const held = take(index, full, rival.id);
    assert.ok(ids(held).includes(rival.id), `node ${rival.id}`);
    for (const other of rival.rivals) assert.deepEqual(routeTo(index, held, other).refusal, { reason: "rival", rival: rival.id });
  }
});

test("take adds the whole way and gives each choice node the region's last pick, else its default", () => {
  const region = atlas.regions.find((each) => each.choices.length > 1 && each.moduleType !== "None");
  const target = byDistance.find(({ id }) => node(id).region === region.moduleType && node(id).choices.length > 0).id;
  const plain = take(index, full, target);
  isValid(plain);
  assert.equal(plain.atlasRevision, atlas.revision);
  assert.equal(plain.nodes.at(-1).choice, region.choices[0]);
  const picked = take(index, full, target, { [region.moduleType]: region.choices[1] });
  assert.equal(picked.nodes.at(-1).choice, region.choices[1]);
  assert.equal(take(index, full, target, { [region.moduleType]: 5 }).nodes.at(-1).choice, region.choices[0], "a pick the node lacks is ignored");
  assert.equal(picksOf(index, picked)[region.moduleType], region.choices[1]);
  const changed = choose(index, plain, target, region.choices[1]);
  assert.equal(changed.nodes.at(-1).choice, region.choices[1]);
  isValid(changed);
  assert.equal(choose(index, plain, target, region.choices[0]), plain, "no change");
  assert.equal(choose(index, plain, target, 5), plain);
});

test("returning a node returns what only it joins to the start, and nothing else", () => {
  const held = example();
  for (const id of ids(held)) {
    const gone = returnedWith(index, held, id);
    assert.equal(gone[0], id);
    const rest = giveBack(index, held, id);
    isValid(rest);
    assert.equal(rest.nodes.length, held.nodes.length - gone.length);
    for (const other of gone.slice(1)) assert.notEqual(problemOf(index, { ...rest, nodes: [...rest.nodes, held.nodes.find((each) => each.id === other)] }), null);
  }
  const [first] = ids(take(index, full, byDistance[1].id));
  const none = giveBack(index, take(index, full, first), first);
  assert.deepEqual([none.nodes, none.atlasRevision], [[], 0], "no nodes, no revision");
  assert.equal(giveBack(index, held, 999999), held);
});

test("a level sets the XP; a lower one returns the newest nodes nothing depends on until the rest fit", () => {
  const held = example();
  for (const level of [59, 40, 20, 5, 1]) {
    const lower = setLevel(index, held, level);
    isValid(lower);
    assert.equal(lower.nodes.length, Math.min(held.nodes.length, level * 2));
    assert.equal(levelOf(atlas, lower.xp), level);
    assert.ok(lower.nodes.every((each) => held.nodes.includes(each)), "what stays is what was held");
  }
  assert.equal(setLevel(index, held, atlas.maxLevel), held);
  assert.equal(setLevel(index, held, NaN), held);
  assert.equal(levelOf(atlas, setLevel(index, held, 9999).xp), atlas.maxLevel);
});

test("an example replaces the nodes and raises the level only when it must", () => {
  for (const each of atlas.examples) {
    const loaded = loadExample(index, at(1), each.id);
    isValid(loaded);
    assert.deepEqual(loaded.nodes, each.nodes);
    assert.equal(levelOf(atlas, loaded.xp), Math.ceil(each.nodes.length / 2));
    assert.equal(loadExample(index, full, each.id).xp, full.xp);
  }
  assert.equal(loadExample(index, full, "nope"), full);
});

test("Sigil points count in the Sigil's region alone, and never past the tree's most", () => {
  const sigil = at(10, [], { sigilPoints: 10, sigilRegion: "Mining" });
  assert.deepEqual(budgetOf(index, sigil), { earned: 20, sigil: 10, sigilRegion: "Utility", total: 30, spent: 0, anywhere: 20, sigilOnly: 10 });
  assert.equal(budgetOf(index, at(60, [], { sigilPoints: 10, sigilRegion: "Turret" })).sigil, 0);
  assert.equal(budgetOf(index, at(10, [], { sigilPoints: 10, sigilRegion: null })).total, 20);
  // Spend it all: outside the region first, then the rest only fits inside it.
  let held = sigil;
  for (const { id } of byDistance) {
    if (node(id).region === "Utility" || budgetOf(index, held).anywhere === 0) continue;
    held = take(index, held, id);
  }
  const outside = byDistance.map(({ id }) => id).find((id) => node(id).region !== "Utility" && id !== atlas.startNode && !ids(held).includes(id) && routeTo(index, held, id).path.length === 1);
  const refused = routeTo(index, held, outside).refusal;
  assert.equal(refused.reason, "points");
  assert.equal(refused.sigilOnly, true);
  isValid(held);
  // With the Sigil's points spent too, a lower level takes back nodes outside the region first when those are over.
  const utility = byDistance.filter(({ id }) => node(id).region === "Utility");
  for (const { id } of utility) held = take(index, held, id);
  assert.ok(held.nodes.length > 20);
  for (const level of [9, 5, 1]) isValid(setLevel(index, held, level));
});

test("settle keeps what is legal of nodes from another revision or damaged JSON", () => {
  const held = example();
  assert.equal(settle(index, held), held, "nothing to do");
  assert.deepEqual(settle(index, { ...held, atlasRevision: 99 }), held);
  const [gap] = held.nodes;
  const damaged = { ...held, atlasRevision: 0, nodes: [{ id: 999999, choice: 0 }, { id: atlas.startNode, choice: 0 }, ...held.nodes, gap, { id: off, choice: choiceFor(node(off), {}) }] };
  assert.deepEqual(settle(switchedOff, damaged), held);
  isValid(settle(index, { ...held, nodes: held.nodes.slice(1) }));
  isValid(settle(index, { ...held, xp: 0 }));
  isValid(settle(index, { ...held, nodes: held.nodes.map((each) => ({ ...each, choice: 3 })) }));
  // An edit on an old revision keeps what is legal and makes the edit.
  const edited = giveBack(index, { ...held, atlasRevision: 99 }, held.nodes.at(-1).id);
  isValid(edited);
  assert.ok(edited.nodes.length < held.nodes.length);
});

test("a build reads as points by region, the named nodes, and small nodes added up", () => {
  const summary = summarize(index, atlas.examples[0].nodes);
  assert.equal(summary.regions.reduce((sum, region) => sum + region.points, 0), atlas.examples[0].nodes.length);
  assert.deepEqual(summary.regions.map((region) => region.points), summary.regions.map((region) => region.points).toSorted((a, b) => b - a));
  assert.equal(summary.named.length + summary.small.reduce((sum, stat) => sum + stat.count, 0), atlas.examples[0].nodes.length);
  assert.ok(summary.named.findLastIndex((each) => each.kind === "Keystone") < summary.named.findIndex((each) => each.kind === "Notable"));
  assert.equal(summary.regions.find((region) => region.moduleType === "None")?.modifiers ?? null, null);
  const stat = index.stats.get(1605808505);
  const small = atlas.nodes.filter((each) => each.stat === stat.id).slice(0, 3).map((each) => ({ id: each.id, choice: 0 }));
  assert.equal(summarize(index, small).small[0].text, stat.text.replace(String(stat.amount), String(Math.round(stat.amount * 300) / 100)));
  assert.deepEqual(summarize(index, [{ id: 999999, choice: 0 }]), { regions: [], named: [], small: [] });
});

test("added-up text multiplies the amount, not another number beside it", () => {
  const tricky = atlas.stats.find((stat) => stat.amount === 0.5 && / 5s /.test(stat.text));
  const nodes = atlas.nodes.filter((each) => each.stat === tricky.id || each.choices.includes(tricky.id)).slice(0, 2).map((each) => ({ id: each.id, choice: each.choices.length > 0 ? tricky.id : 0 }));
  assert.equal(nodes.length, 2);
  assert.equal(summarize(index, nodes).small[0].text, tricky.text.replace("0.5s", "1s"));
});

test("a node's words are its own, or its choice's", () => {
  const choosing = atlas.nodes.find((each) => each.choices.length > 1);
  assert.deepEqual(effectsOf(index, choosing, choosing.choices[1]), [index.stats.get(choosing.choices[1]).text]);
  assert.deepEqual(effectsOf(index, choosing, 0), []);
  const keystone = atlas.nodes.find((each) => each.kind === "Keystone");
  assert.equal(effectsOf(index, keystone, 0), keystone.effects);
});

test("search matches every word, in names, regions and text; keystones and notables first", () => {
  assert.deepEqual(searchAtlas(index, "  "), []);
  assert.deepEqual(searchAtlas(index, "zzzz"), []);
  const found = searchAtlas(index, "turret keystone");
  assert.ok(found.length > 0 && found.every((each) => each.enabled));
  const some = searchAtlas(index, "heat");
  assert.ok(some.length > 3);
  const ranks = some.map((each) => ["Keystone", "Notable", "Small"].indexOf(each.kind));
  assert.deepEqual(ranks, ranks.toSorted((a, b) => a - b));
});

test("the tag names the region with most nodes and the level; the core never names it, ties go by module type", () => {
  const some = (region, count) => atlas.nodes.filter((each) => each.region === region && each.kind === "Small").slice(0, count).map((each) => each.id);
  assert.equal(atlasTag(atlas, [...some("None", 9), ...some("Propulsion", 2), ...some("Drone", 1)], atlas.levelXp[29]), "AGILITY 30");
  assert.equal(topRegion(index, [...some("Armor", 2), ...some("Shield", 2)]).moduleType, "Shield");
  assert.equal(atlasTag(atlas, some("None", 3), 0), null);
  assert.equal(atlasTag(atlas, [], 0), null);
  assert.equal(atlasTag(atlas, null, null), null);
  assert.equal(atlasTag(null, some("Drone", 3), 0), null);
  assert.equal(atlasTag(atlas, [999999], 0), null);
});

test("reading a stored progression: null for what can't be read, bounded, never a throw", () => {
  assert.deepEqual(readProgression({ progression: example() }), example());
  for (const progression of [undefined, null, 5, {}, { xp: "1", nodes: [] }, { xp: 1, nodes: {} }, { xp: 1, nodes: [null] }, { xp: 1, nodes: [{ id: "1", choice: 0 }] }, FIXTURES.fitLegacy.progression]) {
    assert.equal(readProgression({ progression }), null);
  }
  assert.equal(readProgression(null), null);
  assert.equal(readProgression({ progression: { xp: 1, nodes: Array.from({ length: 10_000 }, (_, id) => ({ id, choice: 0 })) } }).nodes.length, 120);
});

test("comparing two builds: level, points by region, and named nodes only one of them holds", () => {
  assert.deepEqual(compareAtlas(atlas, at(1), at(1)), []);
  assert.deepEqual(compareAtlas(atlas, null, null), []);
  const same = compareAtlas(atlas, example(), example());
  assert.ok(same.every((row) => !row.differs && !row.id.startsWith("node:")));
  const rows = compareAtlas(atlas, example(0), at(1));
  assert.deepEqual(rows[0], { id: "level", label: "SHIP LEVEL", a: "60", b: "1", differs: true });
  assert.ok(rows.some((row) => row.id.startsWith("node:") && row.a === "HELD" && row.b === "NO"));
  assert.equal(compareAtlas(atlas, null, example())[0].a, "—");
});

test("a Sigil's points shorten what is missing, and a way through its region is found when the shortest costs too much", () => {
  const inside = (id) => index.nodes.get(id).region === "Turret";
  let mixed = 0;
  for (const target of atlas.nodes.filter((node) => node.enabled && node.region === "Turret")) {
    for (const [level, sigilPoints] of [[1, 4], [3, 10], [6, 20]]) {
      const hull = at(level, [], { sigilPoints, sigilRegion: "Turret" });
      const budget = budgetOf(index, hull);
      const { path, refusal } = routeTo(index, hull, target.id);
      const pays = (nodes) => nodes.filter((id) => !inside(id)).length <= budget.earned && nodes.length <= budget.total;
      if (!refusal) {
        assert.ok(pays(path));
      } else if (refusal.reason === "points") {
        assert.ok(!pays(path));
        const paid = Math.min(path.filter(inside).length, budget.sigilOnly);
        assert.equal(refusal.short, Math.max(1, path.length - paid - budget.anywhere));
        if (paid > 0 && paid < path.length) mixed++;
      }
    }
  }
  assert.ok(mixed > 0, "some ways are part inside the region and part outside");
});

test("search lists the nearest of many like nodes first, and tells them apart by the named node beside each", () => {
  const { path } = routeTo(index, at(60), atlas.nodes.find((node) => node.kind === "Keystone" && node.region === "Shield").id);
  const held = path.map((id) => ({ id, choice: index.nodes.get(id).choices[0] ?? 0 }));
  const found = searchAtlas(index, "shield small", held);
  const costs = found.map((node) => routeTo(index, at(60, held), node.id)).filter((route) => !route.refusal || route.refusal.reason === "points").map((route) => route.path.length);
  assert.deepEqual(costs, [...costs].sort((a, b) => a - b));
  assert.ok(["Keystone", "Notable"].includes(landmarkOf(index, found[0]).kind));
  assert.equal(landmarkOf(index, atlas.nodes.find((node) => node.kind === "Notable")), null);
});
