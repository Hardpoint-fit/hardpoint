// Each hull's stats with nothing fitted, for the builder's hull picker. Extra to the catalog: the picker
// works without them, so they are asked for apart and an engine that is down leaves them out.
import { bareHullStats } from "#/lib/engine/hull-stats";
import { getEngine } from "#/lib/engine/server";
import { pageEngine } from "#/lib/site/loaders";
import { siteDeps } from "#/lib/site/server";

export async function GET() {
  const { catalog } = await pageEngine(siteDeps());
  return Response.json(catalog ? await bareHullStats(getEngine(), catalog) : {}, { headers: { "cache-control": "no-store" } });
}
