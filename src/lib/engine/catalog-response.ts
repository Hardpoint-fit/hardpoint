// The /api/catalog response, and /api/atlas's, which is the Atlas alone: the catalog the server holds, compressed for the browser (~800 KB of JSON
// is ~60 KB as brotli) and revalidated by build. Each build's bodies are compressed once and kept until
// the next build replaces them.
import { createHash } from "node:crypto";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import type { Catalog, CatalogAtlas } from "./types.ts";

type Encoding = "br" | "gzip" | "identity";
type Bodies = { identity: Buffer; hash?: string; gzip?: Buffer; br?: Buffer };

/** By the object sent: a new build brings new objects, and the old ones' bodies go with them. */
const held = new WeakMap<object, Bodies>();

function bodies(value: object): Bodies {
  let entry = held.get(value);
  if (!entry) held.set(value, (entry = { identity: Buffer.from(JSON.stringify(value)) }));
  return entry;
}

function encoded(entry: Bodies, encoding: Encoding): Buffer {
  if (encoding === "br") {
    return (entry.br ??= brotliCompressSync(entry.identity, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: entry.identity.length },
    }));
  }
  if (encoding === "gzip") return (entry.gzip ??= gzipSync(entry.identity, { level: 9 }));
  return entry.identity;
}

/** The best encoding the request accepts: brotli, then gzip, else none. A q=0 refuses one. */
export function pickEncoding(acceptEncoding: string | null): Encoding {
  const accepted = new Map<string, number>();
  for (const part of (acceptEncoding ?? "").split(",")) {
    const [name, ...params] = part.trim().toLowerCase().split(";");
    if (!name) continue;
    const q = params.map((param) => param.trim()).find((param) => param.startsWith("q="));
    accepted.set(name, q ? Number(q.slice(2)) || 0 : 1);
  }
  const ok = (name: string) => (accepted.get(name) ?? accepted.get("*") ?? 0) > 0;
  return ok("br") ? "br" : ok("gzip") ? "gzip" : "identity";
}

/** Whether If-None-Match names this etag (weak or strong), or is "*". */
export function matchesEtag(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch.split(",").some((tag) => {
    const value = tag.trim();
    return value === "*" || value.replace(/^W\//, "") === etag;
  });
}

/**
 * `apiEtag` is the tag the client derived for this catalog from the API's tags for its parts, so browsers drop
 * their copy whenever the API's catalog changes, not only when the game build does. Without one, the tag is a hash
 * of the body this server sends.
 */
export function catalogResponse(catalog: Catalog | CatalogAtlas, request: Request, apiEtag: string | null = null): Response {
  const entry = bodies(catalog);
  const etag = apiEtag?.replace(/^W\//, "") ?? `"${(entry.hash ??= createHash("sha256").update(entry.identity).digest("hex"))}"`;
  const headers: Record<string, string> = { etag, "cache-control": "no-cache", vary: "accept-encoding" };
  if (matchesEtag(request.headers.get("if-none-match"), etag)) return new Response(null, { status: 304, headers });
  const encoding = pickEncoding(request.headers.get("accept-encoding"));
  const body = encoded(entry, encoding);
  if (encoding !== "identity") headers["content-encoding"] = encoding;
  return new Response(new Uint8Array(body), {
    headers: { ...headers, "content-type": "application/json", "content-length": String(body.length) },
  });
}
