// Undo and redo over the builder's reducer.
import assert from "node:assert/strict";
import test from "node:test";
import { FIXTURES } from "../../lib/engine/stub-engine.mjs";
import { HISTORY_LIMIT, reduceHistory, startHistory } from "./history.ts";
import { indexCatalog } from "./rules.ts";
import { initialState } from "./state.ts";
import { SCARAB, SERAPH, itemNamed, richCatalog } from "./test-catalog.mjs";

const catalog = richCatalog();
const cat = indexCatalog(catalog);
const TURRET = itemNamed(catalog, "REPAIR BEAM").def;
const run = (history, ...actions) => actions.reduce((current, action) => reduceHistory(cat, current, action), history);
const started = () => run(startHistory(initialState()), { type: "start", hull: SCARAB });
const place = [{ type: "pickUp", def: TURRET }, { type: "hover", cell: { row: 3, col: 6 } }, { type: "drop" }];
const UNDO = { type: "undo" };
const REDO = { type: "redo" };

test("undo and redo step through changes to the fit, not through selecting, holding or typing a title", () => {
  const empty = started();
  assert.equal(empty.past.length, 0, "picking the first hull is nothing to undo");
  const placed = run(empty, ...place, { type: "select", target: "hull" }, { type: "meta", patch: { title: "Picket" } });
  assert.equal(placed.past.length, 1);
  const undone = run(placed, UNDO);
  assert.equal(undone.state.fit, empty.state.fit);
  assert.equal(undone.state.meta.title, "Picket", "the title stays");
  assert.ok(undone.state.revision > placed.state.revision);
  const redone = run(undone, REDO);
  assert.equal(redone.state.fit, placed.state.fit);
  assert.equal(run(redone, REDO), redone, "nothing left to redo");
  assert.equal(run(empty, UNDO), empty, "nothing to undo");
});

test("a new change drops what could be redone", () => {
  const history = run(started(), ...place, UNDO, { type: "level", level: 5 });
  assert.equal(history.future.length, 0);
});

test("undo puts down what is held and keeps the selection only on the same module", () => {
  const placed = run(started(), ...place);
  assert.equal(placed.state.selected, 0);
  const undone = run(placed, { type: "pickUpModule", index: 0 }, UNDO);
  assert.equal(undone.state.held, null);
  assert.equal(undone.state.selected, null);
});

test("dragging a slider is one step; another control starts a new one", () => {
  const history = run(started(), { type: "level", level: 3 }, { type: "level", level: 4 }, { type: "level", level: 5 });
  assert.equal(history.past.length, 1);
  const more = run(history, ...place, { type: "level", level: 6 });
  assert.equal(more.past.length, 3);
});

test("START OVER and an import can be undone, credit included", () => {
  const credit = { id: "Abc1234567", title: "Scarab brawler" };
  const copy = startHistory(initialState(FIXTURES.fit), credit);
  const over = run(copy, { type: "reset" });
  assert.equal(over.credit, null);
  const next = run(over, { type: "start", hull: SERAPH });
  assert.equal(next.credit, null);
  for (const history of [over, next, run(copy, { type: "load", fit: FIXTURES.fitShowcase })]) {
    const back = run(history, UNDO);
    assert.equal(back.state.fit, FIXTURES.fit);
    assert.deepEqual(back.credit, credit);
  }
});

test("the history is bounded", () => {
  let history = started();
  for (let i = 0; i < HISTORY_LIMIT + 10; i++) history = run(history, { type: "changeHull", hull: i % 2 ? SCARAB : SERAPH });
  assert.equal(history.past.length, HISTORY_LIMIT);
});
