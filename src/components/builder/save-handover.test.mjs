// What the builder that takes over after a save is handed.
import assert from "node:assert/strict";
import test from "node:test";
import { HANDOVER_MS, createSaveHandover } from "./save-handover.ts";

const steps = { past: [{ fit: null, credit: null }], future: [] };
const refused = { problem: { message: "This fit doesn't pass validation." }, notice: "SAVED." };

test("the undo steps are there at once, the outcome when the publish ends, for that fit only", () => {
  const handover = createSaveHandover();
  assert.equal(handover.read(null), null);
  handover.begin("Abc1234567", steps);
  assert.equal(handover.read("Abc1234567").steps, steps);
  assert.equal(handover.read("Abc1234567").result, null, "still publishing");
  assert.equal(handover.read("Other12345"), null);
  let told = 0;
  const stop = handover.subscribe(() => told++);
  handover.finish(refused);
  assert.equal(told, 1);
  assert.deepEqual(handover.read("Abc1234567").result, refused);
  handover.begin("Abc1234567", steps);
  assert.equal(handover.read("Abc1234567").result, null, "the next save doesn't show the last one's outcome");
  handover.finish({ problem: null, notice: "SAVED." });
  assert.equal(handover.read("Abc1234567").result.notice, "SAVED.");
  stop();
});

test("a later visit to the same fit starts clean", () => {
  let clock = 0;
  const handover = createSaveHandover(() => clock);
  handover.begin("Abc1234567", steps);
  clock = HANDOVER_MS;
  assert.equal(handover.read("Abc1234567"), null);
});
