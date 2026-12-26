// What the palette lists, by its filters and by what still fits.
import assert from "node:assert/strict";
import test from "node:test";
import { paletteItems } from "./palette.tsx";
import { fitsAnywhere } from "./placement.ts";
import { indexCatalog } from "./rules.ts";
import { initialState, reduce } from "./state.ts";
import { SCARAB, itemNamed, richCatalog } from "./test-catalog.mjs";

const catalog = richCatalog();
const cat = indexCatalog(catalog);
const ALL = { query: "", slotType: "", moduleType: "", category: "", onlyFits: false };
const TURRET = itemNamed(catalog, "REPAIR BEAM");
const nowhereOn = (fit) => new Map(catalog.items.filter((item) => !fitsAnywhere(cat, fit, item.def)).map((item) => [item.def, "NO ROOM"]));
const names = (filters, fit) => paletteItems(catalog.items, { ...ALL, ...filters }, nowhereOn(fit)).map((item) => item.name);

test("ONLY WHAT FITS leaves out what has no spot left, and brings it back when one is freed", () => {
  const empty = reduce(cat, initialState(), { type: "start", hull: SCARAB });
  assert.ok(names({ onlyFits: true }, empty.fit).includes(TURRET.name));
  let full = empty;
  while (fitsAnywhere(cat, full.fit, TURRET.def)) full = reduce(cat, reduce(cat, full, { type: "offer", def: TURRET.def }), { type: "drop" });
  assert.ok(full.fit.modules.length > 0);
  assert.ok(!names({ onlyFits: true }, full.fit).includes(TURRET.name));
  assert.ok(names({}, full.fit).includes(TURRET.name), "listed, dimmed, without the filter");
  const freed = reduce(cat, full, { type: "remove", index: 0 });
  assert.ok(names({ onlyFits: true }, freed.fit).includes(TURRET.name));
});

test("ONLY WHAT FITS narrows the other filters", () => {
  const { fit } = reduce(cat, initialState(), { type: "start", hull: SCARAB });
  assert.deepEqual(names({ query: "repair beam", onlyFits: true }, fit), [TURRET.name]);
  assert.deepEqual(names({ query: "repair beam", slotType: "None", onlyFits: true }, fit), []);
});
