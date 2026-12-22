// The map's view maths, and the markup of the panels around it (the canvas itself is checked in a browser).
import assert from "node:assert/strict";
import test from "node:test";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FIXTURES } from "../../lib/engine/stub-engine.mjs";
import { indexAtlas } from "./atlas.ts";
import { AtlasEditor, refusalText } from "./atlas-editor.tsx";
import { MAX_SCALE, REACH, clampView, fitView, nodeAt, panBy, toScreen, toTree, treePoints, zoomAt } from "./view.ts";

const { atlas } = FIXTURES.catalog;
const index = indexAtlas(atlas);
const SIZE = { width: 700, height: 500 };
const PHONE = { width: 343, height: 420 };
const near = (a, b, within = 1e-6) => assert.ok(Math.abs(a.x - b.x) < within && Math.abs(a.y - b.y) < within, JSON.stringify([a, b]));

test("screen and tree points convert both ways", () => {
  const view = { x: 120, y: -80, scale: 0.3 };
  near(toTree(view, SIZE, toScreen(view, SIZE, { x: 500, y: 700 })), { x: 500, y: 700 });
  assert.deepEqual(toScreen(view, SIZE, view), { x: 350, y: 250 });
});

test("the fitted view shows every node and label, at desktop and phone sizes", () => {
  for (const size of [SIZE, PHONE]) {
    const view = fitView(treePoints(atlas), size);
    for (const point of treePoints(atlas)) {
      const { x, y } = toScreen(view, size, point);
      assert.ok(x >= 27 && y >= 27 && x <= size.width - 27 && y <= size.height - 27);
    }
  }
  assert.ok(Number.isFinite(fitView([], SIZE).scale));
  assert.ok(Number.isFinite(fitView([{ x: 5, y: 5 }], SIZE).scale));
});

test("zooming keeps the point under the pointer, and stops at both ends", () => {
  const view = fitView(treePoints(atlas), SIZE);
  const at = { x: 420, y: 210 };
  const under = toTree(view, SIZE, at);
  const closer = zoomAt(view, atlas, SIZE, at, 2);
  assert.ok(closer.scale > view.scale);
  near(toTree(closer, SIZE, at), under, 1e-6);
  assert.equal(zoomAt(view, atlas, SIZE, at, 1e6).scale, MAX_SCALE);
  assert.ok(zoomAt(view, atlas, SIZE, at, 1e-6).scale >= view.scale * 0.79);
});

test("a drag moves the tree with the pointer, and can't lose it", () => {
  const view = { x: 0, y: 0, scale: 0.5 };
  assert.deepEqual(panBy(view, 100, -50), { x: -200, y: 100, scale: 0.5 });
  const far = clampView(panBy(view, 1e7, 1e7), atlas, SIZE);
  assert.ok(Math.abs(far.x) <= 5000 && Math.abs(far.y) <= 5000);
});

test("the pointer hits the nearest node within reach, and nothing far from any", () => {
  for (const scale of [0.06, 0.4]) {
    for (const node of atlas.nodes.filter((_, i) => i % 97 === 0)) {
      const view = { x: node.x, y: node.y, scale };
      assert.equal(nodeAt(atlas, view, SIZE, { x: 350, y: 250 }, REACH.mouse), node);
      assert.equal(nodeAt(atlas, view, SIZE, { x: 351, y: 251 }, REACH.touch), node);
    }
  }
  assert.equal(nodeAt(atlas, { x: 9000, y: 9000, scale: 0.4 }, SIZE, { x: 350, y: 250 }, REACH.touch), null);
});

const editor = (progression) => renderToStaticMarkup(h(AtlasEditor, { atlas, progression, dispatch() {} }));
const example = { xp: atlas.levelXp[59], atlasRevision: atlas.revision, nodes: atlas.examples[0].nodes, sigilPoints: 0, sigilRegion: null };

test("the editor offers the level, the examples, a search, the map, and a button and choice per held node", () => {
  const html = editor(example);
  assert.match(html, new RegExp(`${example.nodes.length}/120 POINTS`));
  assert.equal(html.split("<option").length - 1 >= 60 + 1 + atlas.examples.length, true);
  assert.match(html, /type="search"/);
  assert.match(html, /<canvas[^>]*tabindex="0"[^>]*aria-label="Atlas map/i);
  assert.equal(html.split('aria-label="Return ').length - 1, example.nodes.length);
  const choices = example.nodes.filter((held) => index.nodes.get(held.id).choices.length > 0).length;
  assert.ok(choices > 0);
  assert.equal(html.split('aria-label="Stat of ').length - 1, choices);
  assert.doesNotMatch(html, /THE ATLAS CHANGED|SIGIL/);
});

test("an empty build has no list; an old revision and a Sigil are named", () => {
  assert.doesNotMatch(editor({ ...example, nodes: [], atlasRevision: 0 }), /ALL NODES HELD|aria-label="Return /);
  assert.match(editor({ ...example, atlasRevision: 9 }), /THE ATLAS CHANGED SINCE THESE NODES WERE PICKED[\s\S]*KEEP WHAT STILL WORKS/);
  assert.match(editor({ ...example, nodes: [], xp: 0, sigilPoints: 6, sigilRegion: "Mining" }), /A SIGIL GIVES 6 OF THESE POINTS, FOR UTILITY ONLY/);
});

test("refusals read as a cost or a rival", () => {
  assert.equal(refusalText(index, example, { reason: "points", short: 1, sigilOnly: false }), "1 POINT SHORT.");
  assert.equal(refusalText(index, example, { reason: "points", short: 7, sigilOnly: false }), "7 POINTS SHORT.");
  const rival = atlas.nodes.find((node) => node.rivals.length > 0);
  assert.equal(refusalText(index, example, { reason: "rival", rival: rival.id }), `CAN'T BE HELD WITH ${rival.name}.`);
  const sigil = { ...example, nodes: [], xp: 0, sigilPoints: 6, sigilRegion: "Turret" };
  assert.match(refusalText(index, sigil, { reason: "points", short: 1, sigilOnly: true }), /FOR TURRET ONLY/);
});
