// The game's site sign-in on this machine, for the sign-in tests and the smoke run: the two routes the site
// talks to, with the checks the game makes (the state's shape, the site's name and secret, a token that works
// once). `authorize()` is the signed-in pilot's browser visiting the first one. Knobs on the returned object
// bend one thing at a time, so each check can be shown to refuse.
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

const STATE = /^[A-Za-z0-9_-]{43}$/;

export async function startFakeGame({ secret = "fake-game-secret-for-tests-0123456789", siteOrigin = "https://fits.test" } = {}) {
  const tokens = new Set();

  const game = {
    origin: "",
    secret,
    /** Where the game sends the pilot back to: the origin it has on file, never one from the request. */
    siteOrigin,
    /** The signed-in game account. A callsign is null until the pilot chooses one. */
    account: { id: "gameAccount1", callsign: "AHAB" },
    /** More fields for the identity answer, which the site must not read. */
    extra: {},
    /** Answer every identity request with this status, or "hang" to never answer; null answers properly. */
    status: null,
    /** Send this text as the identity answer's body instead of the account. */
    body: null,
    identityRequests: 0,

    /** A signed-in pilot's browser follows the site's redirect: the address the game sends it back to. */
    async authorize(url) {
      const response = await fetch(url, { redirect: "manual" });
      if (response.status !== 302) throw new Error(`fake game: authorize answered ${response.status}`);
      return new URL(response.headers.get("location"));
    },
  };

  const answer = (res, status, body, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, game.origin);
    let sent = "";
    for await (const chunk of req) sent += chunk;

    if (req.method === "GET" && url.pathname === "/api/site-auth/authorize") {
      const state = url.searchParams.get("state");
      if (url.searchParams.get("for") !== "hardpoint") return answer(res, 400, { error: "invalid_site" });
      if (!state || !STATE.test(state)) return answer(res, 400, { error: "invalid_state" });
      const token = `hardpoint.${randomBytes(24).toString("base64url")}`;
      tokens.add(token);
      const back = new URL("/auth/callback", game.siteOrigin);
      back.searchParams.set("token", token);
      back.searchParams.set("state", state);
      return answer(res, 302, "", { location: back.href });
    }

    if (req.method === "POST" && url.pathname === "/api/site-auth/identity") {
      game.identityRequests++;
      if (game.status === "hang") return;
      if (game.status) return answer(res, game.status, { error: "bent" }, { location: `${game.origin}/elsewhere` });
      if (req.headers.authorization !== `Bearer ${game.secret}`) return answer(res, 401, { error: "unauthorized" });
      let body;
      try {
        body = JSON.parse(sent);
      } catch {}
      if (typeof body?.token !== "string" || body.token.length < 1 || body.token.length > 128 || Object.keys(body).length !== 1) {
        return answer(res, 400, { error: "invalid_request" });
      }
      if (!tokens.delete(body.token)) return answer(res, 400, { error: "invalid_token" });
      return answer(res, 200, game.body ?? { ...game.account, ...game.extra });
    }

    answer(res, 404, { error: "not_found" });
  });

  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  game.origin = `http://127.0.0.1:${server.address().port}`;
  game.close = () => {
    server.closeAllConnections();
    return new Promise((done) => server.close(done));
  };
  return game;
}
