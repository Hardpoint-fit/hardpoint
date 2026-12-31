// The inspector on a hull: what the game makes in one rarity only, and a ship's own artifact.
import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PublicConfigProvider } from "../../lib/public-config.tsx";
import { Inspector } from "./inspector.tsx";
import { indexCatalog } from "./rules.ts";
import { initialState, reduce } from "./state.ts";
import { SCARAB, TALON, richCatalog } from "./test-catalog.mjs";

const inspectHull = (catalog, def, ...edits) => {
  const cat = indexCatalog(catalog);
  const { fit } = [{ type: "start", hull: def }, ...edits.map((edit) => ({ type: "roll", target: "hull", edit }))].reduce((state, action) => reduce(cat, state, action), initialState());
  return renderToStaticMarkup(h(PublicConfigProvider, { config: { apiUrl: "http://localhost:1", authEnabled: false } }, h(Inspector, { cat, fit, target: "hull", dispatch: () => {} })));
};

test("a Visage hull shows its one rarity, its artifact's lines and its ability", () => {
  const html = inspectHull(richCatalog(), TALON);
  assert.match(html, /inspector--visage/);
  assert.match(html, /accent-visage[^>]*>VISAGE</);
  assert.doesNotMatch(html, />(ARTIFACT|AUGMENTED|PROTOTYPE|REGALIA)</, "no other rarity, and no artifact to choose");
  for (const label of ["SENSOR RANGE", "TURRET PROJECTILE SPEED", "TURRET CRIT DAMAGE", "FIRE RATE"]) assert.ok(html.includes(label), label);
  assert.match(html, /accent-visage">DEADLOCK</);
});

test("a ship rolled as its artifact goes by the artifact's name and says what it does", () => {
  const catalog = richCatalog();
  const artifact = catalog.artifacts[0];
  const text = "UP TO +40% ARMOR REPAIR AT 5 SHIPS SHOOTING YOU";
  artifact.effects = [{ kind: "RuntimeStatRule", rule: "1", text, chance: "65536", strength: null, displayText: text, chanceNumber: 1 }];
  catalog.hulls.find((hull) => hull.def === SCARAB).roll.artifacts = [artifact.def];
  const plain = inspectHull(catalog, SCARAB);
  assert.match(plain, /inspector__name accent-standard">SCARAB</);
  assert.equal(plain.includes(text), false);
  const rolled = inspectHull(catalog, SCARAB, { kind: "rarity", rarity: "Artifact" });
  assert.match(rolled, new RegExp(`inspector__name accent-artifact">${artifact.name}<`));
  assert.match(rolled, /SCARAB · HULL/);
  assert.ok(rolled.includes(`<li>${text}</li>`));
});
