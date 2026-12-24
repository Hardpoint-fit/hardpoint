// "Sign in with Citadel" end to end against a local fake game: the /auth/* handlers, the cookies they set, and
// what auth-core reads back from the session.
import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { createAuth } from "./auth-core.ts";
import { canonicalRedirect, handleCallback, handleSignIn, handleSignOut, refreshedSessionCookie } from "./auth-routes.ts";
import { parseConfig } from "./config.ts";
import { startFakeIdp } from "./fake-idp.mjs";
import { forgetProviders, safeReturnTo } from "./oidc.ts";
import { SESSION_COOKIE, SIGN_IN_COOKIE, openSession, readCookie, sealSession } from "./session.ts";

const DAY = 24 * 3600;

const SITE = "https://fits.test";
const SESSION_SECRET = Buffer.alloc(48, 7).toString("base64");

let idp;
let config;
before(async () => {
  idp = await startFakeIdp();
});
after(() => idp.close());
beforeEach(() => {
  forgetProviders();
  idp.account = { id: "gameAccount1", callsign: "AHAB" };
  idp.idTokenClaims = {};
  idp.signWithOtherKey = false;
  idp.tokenStatus = null;
  idp.tokenBody = null;
  idp.tokenRequests = 0;
  config = siteConfig();
});

const siteConfig = (env = {}) =>
  parseConfig({ CITADEL_OAUTH_ISSUER: idp.issuer, CITADEL_OAUTH_CLIENT_ID: idp.clientId, CITADEL_OAUTH_CLIENT_SECRET: idp.clientSecret, SESSION_SECRET, SITE_URL: SITE, ...env });

const get = (path, { host = "fits.test", cookie } = {}) =>
  new Request(`${SITE}${path}`, { headers: { host, ...(cookie ? { cookie } : {}) } });

/** Every Set-Cookie of a response as { name: { value, attributes } }. */
function setCookies(response) {
  const out = {};
  for (const line of response.headers.getSetCookie()) {
    const [pair, ...attributes] = line.split(";").map((part) => part.trim());
    const at = pair.indexOf("=");
    out[pair.slice(0, at)] = { value: pair.slice(at + 1), attributes };
  }
  return out;
}

/** /auth/signin -> the game: where the game sends the browser back to, and the cookie the browser kept. */
async function visitGame(returnTo = "/fits/abc?x=1", options) {
  const start = await handleSignIn(get(`/auth/signin?returnTo=${encodeURIComponent(returnTo)}`), config);
  assert.equal(start.status, 302);
  return { back: idp.authorize(start.headers.get("location"), options), cookie: `${SIGN_IN_COOKIE}=${setCookies(start)[SIGN_IN_COOKIE].value}` };
}

const callback = ({ back, cookie }, hooks, options) => handleCallback(get(`${back.pathname}${back.search}`, { cookie }), config, hooks, options);

const signIn = async ({ returnTo, hooks, options } = {}) => callback(await visitGame(returnTo), hooks, options);

async function sessionOf(response) {
  const cookie = setCookies(response)[SESSION_COOKIE];
  return cookie?.value ? openSession(config.sessionSecret, cookie.value) : null;
}

/** What the server logged while the test ran, so a refusal can be checked for what it says and what it leaves out. */
function captureErrors(t) {
  const lines = [];
  t.mock.method(console, "error", (...args) => void lines.push(args.join(" ")));
  return lines;
}

/**
 * A callback that must be refused: no session, the transaction cleared, and a link to start again. `keepsSignIn`: the
 * callback wasn't for the sign-in this browser has in progress, so that one is left alone.
 */
async function assertRefused(response, status = 400, { keepsSignIn = false } = {}) {
  assert.equal(response.status, status);
  const cookies = setCookies(response);
  assert.equal(cookies[SESSION_COOKIE], undefined, "no session is set");
  if (keepsSignIn) assert.equal(cookies[SIGN_IN_COOKIE], undefined, "the browser's own sign-in stays in progress");
  else assert.equal(cookies[SIGN_IN_COOKIE].value, "", "the transaction is cleared");
  const body = await response.text();
  assert.match(body, status === 503 ? /Sign-in is unavailable right now/ : /Sign-in didn&#39;t complete/);
  assert.match(body, /href="\/auth\/signin\?returnTo=/);
  return body;
}

test("returnTo: same-site relative paths only", () => {
  assert.equal(safeReturnTo("/fits/abc?sort=new#c1"), "/fits/abc?sort=new#c1");
  assert.equal(safeReturnTo("/"), "/");
  for (const attack of [
    "https://evil.example/",
    "//evil.example/x",
    "/\\evil.example",
    "\\\\evil.example",
    "/%5Cevil.example".replace("%5C", "\\"),
    "javascript:alert(1)",
    "evil.example",
    "/\tevil",
    "/x\nSet-Cookie: a=b",
    "http:/evil.example",
    // Normalising these yields "//evil.com".
    "/.//evil.com",
    "/%2e//evil.com",
    "/a/..//evil.com",
    "/auth/signin?returnTo=//evil",
    "/auth/callback",
    "",
    null,
    undefined,
    `/${"a".repeat(3000)}`,
  ]) {
    assert.equal(safeReturnTo(attack), "/", JSON.stringify(attack));
  }
});

test("sign-in sends the browser to the game with PKCE, a state and a nonce, kept in an encrypted host-only cookie", async () => {
  const response = await handleSignIn(get("/auth/signin?returnTo=%2Ffits%2Fabc"), config);
  assert.equal(response.status, 302);
  const location = new URL(response.headers.get("location"));
  assert.equal(`${location.origin}${location.pathname}`, `${idp.issuer}/api/auth/oauth2/authorize`);
  const { state, nonce, code_challenge, ...asked } = Object.fromEntries(location.searchParams);
  assert.deepEqual(asked, {
    response_type: "code",
    client_id: idp.clientId,
    redirect_uri: `${SITE}/auth/callback`,
    scope: "openid profile",
    code_challenge_method: "S256",
  });
  for (const random of [state, nonce, code_challenge]) assert.match(random, /^[\w-]{43}$/);
  const cookie = setCookies(response)[SIGN_IN_COOKIE];
  assert.deepEqual(cookie.attributes, ["Path=/", "Max-Age=600", "HttpOnly", "Secure", "SameSite=Lax"]);
  assert.equal(cookie.value.split(".").length, 5, "a compact JWE");
  assert.ok(!cookie.value.includes(state), "the state is not readable in the cookie");
  const again = new URL((await handleSignIn(get("/auth/signin"), config)).headers.get("location")).searchParams;
  for (const [name, value] of Object.entries({ state, nonce, code_challenge })) assert.notEqual(again.get(name), value, `every sign-in has its own ${name}`);
});

test("sign-in begun on another host restarts on the canonical one, keeping only a safe returnTo", async () => {
  for (const host of ["www.fits.test", "fits.alpha.thecitadel.com", "site-production-ed67.up.railway.app"]) {
    const response = await handleSignIn(get("/auth/signin?returnTo=%2Fu%2Fuser_a", { host }), config);
    assert.equal(response.status, 307);
    assert.equal(response.headers.get("location"), `${SITE}/auth/signin?returnTo=%2Fu%2Fuser_a`);
    assert.equal(setCookies(response)[SIGN_IN_COOKIE], undefined);
  }
  const evil = await handleSignIn(get("/auth/signin?returnTo=https%3A%2F%2Fevil.example", { host: "www.fits.test" }), config);
  assert.equal(evil.headers.get("location"), `${SITE}/auth/signin?returnTo=%2F`);
});

test("good sign-in: a 30-day session cookie, then currentAuthor is the game account's id and callsign", async () => {
  const response = await signIn();
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), `${SITE}/fits/abc?x=1`);
  const cookies = setCookies(response);
  assert.deepEqual(cookies[SESSION_COOKIE].attributes, ["Path=/", "Max-Age=2592000", "HttpOnly", "Secure", "SameSite=Lax"]);
  assert.equal(cookies[SIGN_IN_COOKIE].value, "", "the sign-in transaction is cleared");
  const { session } = await sessionOf(response);
  const auth = createAuth({ authEnabled: true, adminUserIds: [] }, { session: async () => session });
  assert.deepEqual(await auth.currentAuthor(), { userId: "gameAccount1", name: "AHAB" });
});

test("only the callsign is shown: without one the pilot is PILOT, whatever else the game sends", async () => {
  idp.idTokenClaims = { given_name: "Ada", family_name: "Lovelace", email: "ada@example.com", picture: "https://example.com/ada.png" };
  const recorded = [];
  const hooks = { onSignedIn: async (pilot) => void recorded.push(pilot) };
  assert.equal((await sessionOf(await signIn({ hooks }))).session.name, "AHAB");
  idp.account = { id: "gameAccount1", callsign: null };
  assert.equal((await sessionOf(await signIn({ hooks }))).session.name, "PILOT");
  for (const preferred_username of [null, "", "  ", 7]) {
    idp.idTokenClaims = { ...idp.idTokenClaims, preferred_username };
    assert.equal((await sessionOf(await signIn({ hooks }))).session.name, "PILOT", JSON.stringify(preferred_username));
  }
  assert.deepEqual(recorded, [{ userId: "gameAccount1", name: "AHAB" }, ...Array(5).fill({ userId: "gameAccount1", name: "PILOT" })]);
});

test("a wrong or missing state, code, issuer or sign-in cookie is refused before the game is asked", async (t) => {
  captureErrors(t);
  const bend = {
    "wrong state": ({ back }) => back.searchParams.set("state", "A".repeat(43)),
    "no state": ({ back }) => back.searchParams.delete("state"),
    "no code": ({ back }) => back.searchParams.delete("code"),
    "empty code": ({ back }) => back.searchParams.set("code", ""),
    "another issuer": ({ back }) => back.searchParams.set("iss", "https://evil.example"),
    "no issuer": ({ back }) => back.searchParams.delete("iss"),
    "no cookie (another browser, or expired)": (visit) => (visit.cookie = ""),
    "garbage cookie": (visit) => (visit.cookie = `${SIGN_IN_COOKIE}=garbage`),
  };
  for (const [name, change] of Object.entries(bend)) {
    const visit = await visitGame();
    change(visit);
    await assertRefused(await callback(visit), 400, { keepsSignIn: name.endsWith(" state") });
    assert.equal(idp.tokenRequests, 0, name);
  }
});

test("a pilot who doesn't allow it at the game is told so, and can start again", async (t) => {
  captureErrors(t);
  assert.match(await assertRefused(await callback(await visitGame("/fits/abc", { deny: true }))), /Access wasn&#39;t granted to hardpoint\.fit/);
  assert.equal(idp.tokenRequests, 0);
});

test("a code works once: replaying a finished sign-in is refused", async (t) => {
  captureErrors(t);
  const visit = await visitGame();
  assert.equal((await callback(visit)).status, 303);
  await assertRefused(await callback(visit));
  // Reloading the page: the browser has dropped the sign-in cookie by then.
  await assertRefused(await callback({ ...visit, cookie: "" }));
});

test("two sign-ins at once: the older tab is refused and offered a new start, and the newer one still works", async (t) => {
  captureErrors(t);
  // One browser, so one cookie: the newer tab's sign-in replaced the older's, and each answer may change it.
  const older = await visitGame("/fits/older");
  const newer = await visitGame("/fits/newer");
  let { cookie } = newer;
  const visit = async (back) => {
    const response = await callback({ back, cookie });
    const set = setCookies(response)[SIGN_IN_COOKIE];
    if (set) cookie = set.value ? `${SIGN_IN_COOKIE}=${set.value}` : "";
    return response;
  };
  await assertRefused(await visit(older.back), 400, { keepsSignIn: true });
  assert.equal((await visit(newer.back)).headers.get("location"), `${SITE}/fits/newer`);
  assert.equal(cookie, "", "and it is used up");
});

test("PKCE: a code from someone else's sign-in is refused, whatever state it comes with", async (t) => {
  captureErrors(t);
  const [mine, theirs] = [await visitGame(), await visitGame()];
  mine.back.searchParams.set("code", theirs.back.searchParams.get("code"));
  await assertRefused(await callback(mine));
  assert.equal(idp.tokenRequests, 1);
});

test("the site's key differs from the game's: a 503, and a log that names the settings but no key or code", async (t) => {
  const lines = captureErrors(t);
  const visit = await visitGame();
  config = siteConfig({ CITADEL_OAUTH_CLIENT_SECRET: "another-key" });
  await assertRefused(await callback(visit), 503);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /401.*CITADEL_OAUTH_CLIENT_ID.*CITADEL_OAUTH_CLIENT_SECRET/);
  for (const secret of ["another-key", visit.back.searchParams.get("code")]) assert.ok(!lines[0].includes(secret));
});

test("an ID token that isn't the game's, for this site and this sign-in, gives no session", async (t) => {
  const lines = captureErrors(t);
  const now = Math.floor(Date.now() / 1000);
  const cases = {
    "bad signature": () => (idp.signWithOtherKey = true),
    "another issuer": () => (idp.idTokenClaims = { iss: "https://evil.example" }),
    "another service's": () => (idp.idTokenClaims = { aud: "someone_else" }),
    expired: () => (idp.idTokenClaims = { iat: now - 7200, exp: now - 3600 }),
    "another sign-in's": () => (idp.idTokenClaims = { nonce: "replayed-nonce" }),
    "no nonce": () => (idp.idTokenClaims = { nonce: undefined }),
    "no account": () => (idp.idTokenClaims = { sub: undefined }),
    "an id that can't be stored": () => (idp.idTokenClaims = { sub: "a b" }),
    "an id too long": () => (idp.idTokenClaims = { sub: "a".repeat(101) }),
  };
  for (const [name, bend] of Object.entries(cases)) {
    idp.idTokenClaims = {};
    idp.signWithOtherKey = false;
    bend();
    const refused = await signIn();
    assert.equal(refused.status, 503, name);
    await assertRefused(refused, 503);
  }
  for (const line of lines) assert.ok(!line.includes("gameAccount1") && !line.includes("AHAB"), line);
});

test("added at the game as an outside service, the site takes no made-up ids, and the log says what to tick", async (t) => {
  const lines = captureErrors(t);
  idp.idTokenClaims = { sub: Buffer.alloc(32, 7).toString("base64") };
  await assertRefused(await signIn(), 503);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /"Our own site"/);
});

test("a game that fails, redirects or answers nonsense is an outage, not a sign-in", async (t) => {
  captureErrors(t);
  for (const status of [302, 404, 429, 500, 503]) {
    idp.tokenStatus = status;
    await assertRefused(await signIn(), 503);
  }
  idp.tokenStatus = null;
  for (const body of ["", "not json", "null", "[]", "{}", '{"access_token":"x","token_type":"Bearer"}', '{"access_token":"x","token_type":"Bearer","id_token":"y"}']) {
    idp.tokenBody = body;
    await assertRefused(await signIn(), 503);
  }
});

test("a game that is down or never answers is a 503, soon", { timeout: 5_000 }, async (t) => {
  captureErrors(t);
  const visit = await visitGame();
  const up = config;
  config = { ...up, oauthIssuer: "http://127.0.0.1:9" };
  await assertRefused(await callback(visit), 503);
  const start = await handleSignIn(get("/auth/signin?returnTo=%2Ffits%2Fabc"), config);
  assert.equal(start.status, 503);
  assert.match(await start.text(), /Sign-in is unavailable right now[^]*href="\/auth\/signin\?returnTo=%2Ffits%2Fabc"/);
  assert.equal(setCookies(start)[SIGN_IN_COOKIE], undefined);

  config = up;
  idp.tokenStatus = "hang";
  const started = Date.now();
  await assertRefused(await signIn({ options: { gameTimeoutMs: 50 } }), 503);
  assert.ok(Date.now() - started < 2_000, "it didn't wait on the silent game");
});

test("the game is reached over https, or on this machine: the key never crosses a network in the clear", async (t) => {
  captureErrors(t);
  const fetched = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 500 }));
  for (const issuer of ["http://game.example", "http://localhost.evil.example"]) {
    assert.equal((await handleSignIn(get("/auth/signin"), { ...config, oauthIssuer: issuer })).status, 503);
  }
  assert.equal(fetched.mock.callCount(), 0);
  await handleSignIn(get("/auth/signin"), { ...config, oauthIssuer: "https://game.example" });
  assert.equal(fetched.mock.callCount(), 1);
});

test("once the game is back, sign-in works again without a restart", async (t) => {
  captureErrors(t);
  const { fetch } = globalThis;
  const broken = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  assert.equal((await handleSignIn(get("/auth/signin"), config)).status, 503);
  broken.mock.restore();
  assert.equal(globalThis.fetch, fetch);
  assert.equal((await signIn()).status, 303);
});

test("the site decides which pilot an account is: an old pilot keeps their id, with today's callsign", async () => {
  const asked = [];
  const recorded = [];
  const hooks = {
    pilotFor: async (accountId) => (asked.push(accountId), "user_2oldPilot"),
    onSignedIn: async (pilot) => void recorded.push(pilot),
  };
  const { session } = await sessionOf(await signIn({ hooks }));
  assert.deepEqual(asked, ["gameAccount1"]);
  assert.equal(session.userId, "user_2oldPilot");
  assert.equal(session.name, "AHAB");
  assert.deepEqual(recorded, [{ userId: "user_2oldPilot", name: "AHAB" }]);
});

test("not knowing which pilot an account is stops the sign-in, so an old pilot never becomes a new one", async (t) => {
  const lines = captureErrors(t);
  const recorded = [];
  const onSignedIn = async (pilot) => void recorded.push(pilot);
  const failing = async () => {
    throw Object.assign(new Error("lookup of gameAccount1 AHAB failed"), { code: "57P01" });
  };
  await assertRefused(await signIn({ hooks: { pilotFor: failing, onSignedIn } }), 503);
  await assertRefused(await signIn({ hooks: { pilotFor: () => new Promise(() => {}), onSignedIn }, options: { databaseTimeoutMs: 50 } }), 503);
  assert.deepEqual(recorded, []);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /57P01/);
  assert.match(lines[1], /timeout/);
  for (const line of lines) for (const who of ["gameAccount1", "AHAB"]) assert.ok(!line.includes(who), who);
});

test("recording the pilot fails open: sign-in still completes, and the log names no one", async (t) => {
  const lines = captureErrors(t);
  const failing = async () => {
    throw Object.assign(new Error("insert into pilots failed for gameAccount1 AHAB"), { code: "23514" });
  };
  const response = await signIn({ hooks: { onSignedIn: failing } });
  assert.equal(response.status, 303);
  assert.ok((await sessionOf(response))?.session.userId, "the session is set");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /23514/);
  for (const who of ["gameAccount1", "AHAB"]) assert.ok(!lines[0].includes(who), who);
});

test("a stalled pilot record times out: sign-in completes instead of hanging", async (t) => {
  const lines = captureErrors(t);
  const response = await signIn({ hooks: { onSignedIn: () => new Promise(() => {}) }, options: { databaseTimeoutMs: 50 } });
  assert.equal(response.status, 303);
  assert.ok((await sessionOf(response))?.session.userId, "the session is set");
  assert.equal(lines.length, 1);
  assert.match(lines[0], /timeout/);
});

test("a session cookie can't be forged or altered, and one sealed with another secret is ignored", async () => {
  const opened = await sessionOf(await signIn());
  const sealed = await sealSession(config.sessionSecret, opened.session);
  assert.ok(await openSession(config.sessionSecret, sealed));
  const flipped = sealed.slice(0, -3) + (sealed.endsWith("A") ? "BBB" : "AAA");
  assert.equal(await openSession(config.sessionSecret, flipped), null);
  assert.equal(await openSession(new Uint8Array(32).fill(1), sealed), null);
  // A sign-in transaction is not a session, even under the same secret.
  const transaction = setCookies(await handleSignIn(get("/auth/signin"), config))[SIGN_IN_COOKIE].value;
  assert.equal(await openSession(config.sessionSecret, transaction), null);
});

test("rolling expiry: a cookie a day old is re-issued, keeping its sign-in time; a fresh one isn't", async () => {
  const opened = await sessionOf(await signIn());
  const now = Math.floor(Date.now() / 1000);
  const signedInAt = now - 2 * DAY;
  const old = await sealSession(config.sessionSecret, { ...opened.session, issuedAt: signedInAt }, now - 2 * DAY);
  const refreshed = await refreshedSessionCookie(get("/", { cookie: `${SESSION_COOKIE}=${old}` }), config, now);
  // The cookie lives only until 30 days after sign-in, not 30 days from now.
  assert.match(refreshed, new RegExp(`^__Host-citadel-session=.+; Path=/; Max-Age=${28 * DAY}; HttpOnly; Secure; SameSite=Lax$`));
  const reopened = await openSession(config.sessionSecret, readCookie(refreshed.split(";")[0], SESSION_COOKIE), now);
  assert.equal(reopened.refreshedAt, now);
  assert.equal(reopened.session.issuedAt, signedInAt, "refreshing never moves the sign-in time");
  const fresh = await sealSession(config.sessionSecret, opened.session, now - 60);
  assert.equal(await refreshedSessionCookie(get("/", { cookie: `${SESSION_COOKIE}=${fresh}` }), config, now), null);
  assert.equal(await refreshedSessionCookie(get("/"), config, now), null);
});

/** A session cookie the site set before it signed in through the game, by a moderator, dated 2100 so it never expires here. */
const OLD_COOKIE =
  "eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIiwidHlwIjoic2Vzc2lvbiJ9..AMMG_ayRewwwpnWD.WjNqI7nFZrh31wuQzZl2k6TTRD-PzmDv1Qe_oDqgaCsuFuFxcbclM_ptPU7a6hBG_7_TPyTcwMBq2XuzCtXHTP28DjmryC9SWizaLYQ-tfLEj87kP0ZO9CAre8uhYB1Bke5qHnFzZA.JJlbO62M4mnWzvaz4ucoXQ";

test("a session from before the change still opens as the same pilot, and its old admin mark grants nothing", async () => {
  const at = 4102444800 + 60;
  const opened = await openSession(config.sessionSecret, OLD_COOKIE, at);
  assert.deepEqual(opened.session, { userId: "user_2oldPilot", name: "flobnox", issuedAt: 4102444800 });
  const auth = createAuth({ authEnabled: true, adminUserIds: [] }, { session: async () => opened.session });
  assert.equal((await auth.currentAuthor()).userId, "user_2oldPilot");
  await assert.rejects(auth.requireAdmin(), (e) => e.status === 403);
});

test("a session ends 30 days after sign-in however often it was renewed, and its cookie is cleared", async () => {
  const opened = await sessionOf(await signIn());
  const now = Math.floor(Date.now() / 1000);
  // Renewed an hour ago, signed in 30 days and a minute ago.
  const stale = await sealSession(config.sessionSecret, { ...opened.session, issuedAt: now - 30 * DAY - 60 }, now - 3600);
  assert.equal(await openSession(config.sessionSecret, stale, now), null, "read as signed out");
  const cleared = await refreshedSessionCookie(get("/", { cookie: `${SESSION_COOKIE}=${stale}` }), config, now);
  assert.match(cleared, /^__Host-citadel-session=; Path=\/; Max-Age=0;/);
  // Just inside the limit it still opens.
  const inside = await sealSession(config.sessionSecret, { ...opened.session, issuedAt: now - 30 * DAY + 60 }, now - 3600);
  assert.ok(await openSession(config.sessionSecret, inside, now));
  // A tampered cookie is cleared too.
  assert.match(await refreshedSessionCookie(get("/", { cookie: `${SESSION_COOKIE}=garbage` }), config, now), /Max-Age=0/);
});

const post = (headers, body = new URLSearchParams({ returnTo: "/fits/abc" })) =>
  new Request(`${SITE}/auth/signout`, { method: "POST", headers: { host: "fits.test", "content-type": "application/x-www-form-urlencoded", ...headers }, body });

test("sign-out from the site clears the session cookie and returns to the page", async () => {
  for (const headers of [{ origin: SITE }, { "sec-fetch-site": "same-origin" }]) {
    const response = await handleSignOut(post(headers), config);
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), `${SITE}/fits/abc`);
    const cleared = setCookies(response)[SESSION_COOKIE];
    assert.equal(cleared.value, "");
    assert.ok(cleared.attributes.includes("Max-Age=0"));
  }
  for (const returnTo of ["//evil.example", "/.//evil.com", "/%2e//evil.com", "/a/..//evil.com"]) {
    const evil = await handleSignOut(post({ origin: SITE }, new URLSearchParams({ returnTo })), config);
    assert.equal(evil.headers.get("location"), `${SITE}/`, returnTo);
  }
});

test("sign-out is CSRF-safe: a cross-site or unlabelled POST is refused and clears nothing", async () => {
  for (const headers of [{ origin: "https://evil.example" }, { origin: "null" }, { "sec-fetch-site": "cross-site" }, {}]) {
    const response = await handleSignOut(post(headers), config);
    assert.equal(response.status, 403, JSON.stringify(headers));
    assert.equal(setCookies(response)[SESSION_COOKIE], undefined);
  }
});

test("auth disabled: the auth routes answer 503 and writes still refuse with 503", async () => {
  const off = parseConfig({ SITE_URL: SITE });
  for (const handler of [handleSignIn, handleCallback]) {
    const response = await handler(get("/auth/signin"), off);
    assert.equal(response.status, 503);
    assert.match(await response.text(), /Sign-in isn&#39;t configured on this site yet/);
  }
  const auth = createAuth(off, { session: async () => ({ userId: "user_a", name: "a" }) });
  await assert.rejects(auth.requireAuthor(), (e) => e.status === 503 && e.message === "Sign-in isn't configured on this site yet");
  assert.equal(await auth.currentAuthor(), null);
  assert.equal(await refreshedSessionCookie(get("/"), off), null);
});

test("www.<canonical host> redirects to the canonical origin with path and query; other hosts don't", () => {
  const apex = parseConfig({ SITE_URL: "https://hardpoint.fit/" });
  const at = (host, path) => canonicalRedirect(new Request(`http://internal:3000${path}`, { headers: { host } }), apex);
  assert.equal(at("www.hardpoint.fit", "/x?y=1"), "https://hardpoint.fit/x?y=1");
  assert.equal(at("WWW.HARDPOINT.FIT", "/"), "https://hardpoint.fit/");
  assert.equal(at("www.hardpoint.fit", "/art/a.webp"), "https://hardpoint.fit/art/a.webp");
  assert.equal(at("hardpoint.fit", "/x"), null);
  assert.equal(at("fits.alpha.thecitadel.com", "/x"), null);
  assert.equal(at("site-production-ed67.up.railway.app", "/x"), null);
});
