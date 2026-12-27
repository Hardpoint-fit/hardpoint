// Every rarity the game has wears its own palette wherever the site draws one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { FIXTURES } from "../../lib/engine/stub-engine.mjs";
import { tierOf } from "./model.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const grid = read("./fitting-grid.css");
const text = read("../../app/game-ui.css");
const card = JSON.parse(read("../../app/card-tokens.generated.json"));
const rarities = [...new Set([...FIXTURES.catalog.items, ...FIXTURES.catalog.hulls].flatMap((each) => each.roll.rarities))];

test("every rarity in the catalog has its own palette: on the grid, in text and on the share card", () => {
  assert.ok(rarities.includes("Visage"));
  const tiers = rarities.map((rarity) => tierOf(rarity));
  assert.equal(new Set(tiers).size, rarities.length, tiers.join());
  for (const tier of tiers) {
    assert.ok(grid.includes(`.fg-module--${tier} {`), `the grid's ${tier}`);
    assert.ok(text.includes(`.accent-${tier} {`), `the text's ${tier}`);
    assert.ok(card.tiers[tier], `the share card's ${tier}`);
  }
});
