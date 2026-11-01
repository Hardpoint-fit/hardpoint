// Re-records the test flight fixtures (src/lib/sim/__fixtures__/*.json) from a game data API: each file keeps
// its fit and note; the evaluation and every module's rolled facts are asked again.
// usage: node scripts/record-sim-fixtures.mjs <API URL>
import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const api = (process.argv[2] ?? "").replace(/\/+$/, "");
if (!api) throw new Error("usage: node scripts/record-sim-fixtures.mjs <API URL>");
const dir = new URL("../src/lib/sim/__fixtures__/", import.meta.url);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** POST with the identifying User-Agent the API asks for, waiting out its 429s. */
async function post(path, body) {
  for (;;) {
    const response = await fetch(`${api}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "user-agent": "hardpoint-fixtures (record-sim-fixtures.mjs)" },
      body: JSON.stringify(body),
    });
    if (response.status === 429) {
      await sleep(1000 * Number(response.headers.get("retry-after") ?? 2));
      continue;
    }
    if (!response.ok) throw new Error(`POST ${path}: ${response.status}`);
    return response.json();
  }
}

const get = async (path) => (await fetch(`${api}${path}`, { headers: { "user-agent": "hardpoint-fixtures (record-sim-fixtures.mjs)" } })).json();
const { items } = await get("/v1/items");
const { hulls } = await get("/v1/hulls");

for (const name of readdirSync(dir).filter((file) => file.endsWith(".json"))) {
  const recorded = JSON.parse(readFileSync(new URL(name, dir), "utf8"));
  const { fit, note } = recorded;
  const evaluation = await post("/v1/fits/evaluate", { fit });
  const facts = [];
  for (const module of fit.modules) facts.push((await post("/v1/items/facts", { item: module.item })).facts);
  // The catalog entries the fit uses, without the grid geometry the test flight doesn't read.
  const defs = new Set(fit.modules.map((module) => module.item.def));
  const used = items.filter((item) => defs.has(item.def)).map(({ shape, portRules, roll, art, ...rest }) => rest);
  const hullName = hulls.find((hull) => hull.def === fit.hull.def)?.name ?? "UNKNOWN HULL";
  writeFileSync(new URL(name, dir), JSON.stringify({ note, build: evaluation.buildSha, hullName, fit, evaluation, facts, items: used }, null, 1) + "\n");
  console.log(`recorded ${name} on build ${evaluation.buildSha.slice(0, 10)}`);
}
