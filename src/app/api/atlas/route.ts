// The Atlas alone, for the map a fit page opens: a reader doesn't need the rest of the catalog. Served from
// the server's cached catalog like /api/catalog, revalidated by a hash of its own content.
import { catalogResponse } from "#/lib/engine/catalog-response";
import { pageEngine } from "#/lib/site/loaders";
import { siteDeps } from "#/lib/site/server";

export async function GET(request: Request) {
  const { catalog } = await pageEngine(siteDeps());
  if (!catalog) return Response.json({ error: "no_catalog", message: "The engine hasn't answered since this server started, so there is no Atlas yet." }, { status: 503, headers: { "cache-control": "no-store" } });
  return catalogResponse(catalog.atlas, request);
}
