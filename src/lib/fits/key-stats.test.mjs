import test from "node:test";
import assert from "node:assert/strict";
import { keyStats } from "./key-stats.ts";

const value = (text, unit = "") => ({ text, unit, number: null });
const row = (id, primary, secondary = null) => ({ id, label: id.toUpperCase(), primary, secondary, primaryTone: "Neutral", secondaryTone: "Neutral", help: { title: "", text: "" } });

test("a card's key stats are the panel's headline rows, in the card's order, with the value now", () => {
  const sections = [
    { id: "agility", label: "AGILITY", rows: [row("mass", value("4T")), row("max-speed", value("300", "M/S"), value("353.7", "M/S"))] },
    { id: "defense", label: "DEFENSE", rows: [row("effective-health", value("3,718", "HP"))] },
    { id: "targeting", label: "TARGETING", rows: [row("sensor-range", value("5", "KM"))] },
  ];
  assert.deepEqual(keyStats(sections), [
    { id: "effective-health", short: "EHP", label: "EFFECTIVE-HEALTH", text: "3,718", unit: "HP" },
    { id: "max-speed", short: "SPEED", label: "MAX-SPEED", text: "353.7", unit: "M/S" },
  ]);
});

test("a fit with no hull specs, or a section without its headline row, has no such stat", () => {
  assert.deepEqual(keyStats(null), []);
  assert.deepEqual(keyStats([]), []);
  assert.deepEqual(keyStats([{ id: "offense", label: "OFFENSE", rows: [row("volley-damage", value("9"))] }]), []);
});
