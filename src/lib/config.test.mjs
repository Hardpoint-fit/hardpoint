import assert from "node:assert/strict";
import test from "node:test";
import { parseConfig, toPublicConfig } from "./config.ts";

test("an empty environment gives a usable, read-only config", () => {
  const config = parseConfig({});
  assert.equal(config.apiUrl, null);
  assert.equal(config.apiInternalUrl, null);
  assert.equal(config.databaseUrl, null);
  assert.equal(config.authEnabled, false);
  assert.deepEqual(config.adminUserIds, []);
});

test("blank values count as missing", () => {
  const config = parseConfig({ DATABASE_URL: "  ", GAME_DATA_API_URL: "", GAME_SERVICE_SECRET: " ", SESSION_SECRET: " " });
  assert.equal(config.databaseUrl, null);
  assert.equal(config.apiUrl, null);
  assert.equal(config.gameServiceSecret, null);
  assert.equal(config.sessionSecret, null);
});

test("present values are read, and URLs lose trailing slashes", () => {
  const config = parseConfig({
    GAME_DATA_API_URL: "https://engine.example.com//",
    GAME_DATA_API_INTERNAL_URL: "http://engine.railway.internal:8080/",
    DATABASE_URL: "postgres://u:p@db/fits",
  });
  assert.equal(config.apiUrl, "https://engine.example.com");
  assert.equal(config.apiInternalUrl, "http://engine.railway.internal:8080");
  assert.equal(config.databaseUrl, "postgres://u:p@db/fits");
});

test("the server falls back to the public API URL when no internal one is set", () => {
  const config = parseConfig({ GAME_DATA_API_URL: "https://engine.example.com" });
  assert.equal(config.apiInternalUrl, "https://engine.example.com");
});

const SESSION_SECRET = Buffer.alloc(48, 9).toString("base64");
const SIGN_IN = { GAME_SERVICE_SECRET: "s".repeat(32), SESSION_SECRET };

test("auth is enabled only when the game's secret and the session secret are both present", () => {
  assert.equal(parseConfig(SIGN_IN).authEnabled, true);
  for (const name of Object.keys(SIGN_IN)) {
    const env = { ...SIGN_IN };
    delete env[name];
    assert.equal(parseConfig(env).authEnabled, false, `without ${name}`);
  }
  // The retired Clerk client enables nothing.
  assert.equal(parseConfig({ CITADEL_OAUTH_CLIENT_ID: "client_x", CITADEL_OAUTH_CLIENT_SECRET: "secret_x", SESSION_SECRET }).authEnabled, false);
});

test("the game's secret is one word of 32 characters or more", () => {
  assert.equal(parseConfig(SIGN_IN).gameServiceSecret, "s".repeat(32));
  for (const bad of ["s".repeat(31), `${"s".repeat(20)} ${"s".repeat(20)}`]) {
    assert.equal(parseConfig({ ...SIGN_IN, GAME_SERVICE_SECRET: bad }).gameServiceSecret, null);
    assert.equal(parseConfig({ ...SIGN_IN, GAME_SERVICE_SECRET: bad }).authEnabled, false);
  }
});

test("the session secret must decode to at least 32 bytes of base64", () => {
  assert.equal(parseConfig({ ...SIGN_IN, SESSION_SECRET: Buffer.alloc(31).toString("base64") }).sessionSecret, null);
  assert.equal(parseConfig({ ...SIGN_IN, SESSION_SECRET: "not base64!" }).authEnabled, false);
  assert.equal(parseConfig(SIGN_IN).sessionSecret.length, 48);
  assert.equal(parseConfig({ ...SIGN_IN, SESSION_SECRET: Buffer.alloc(32, 1).toString("base64url") }).sessionSecret.length, 32);
});

test("game and site URL: the Citadel defaults, overridable, reduced to an origin", () => {
  const defaults = parseConfig({});
  assert.equal(defaults.gameOrigin, "https://beta.thecitadel.com");
  assert.equal(defaults.siteUrl, "https://hardpoint.fit");
  const set = parseConfig({ GAME_ORIGIN: "https://game.example/play/", SITE_URL: "http://localhost:3000/some/path" });
  assert.equal(set.gameOrigin, "https://game.example");
  assert.equal(set.siteUrl, "http://localhost:3000");
  assert.equal(parseConfig({ SITE_URL: "javascript:alert(1)" }).siteUrl, "https://hardpoint.fit");
});

test("the game is reached over https, or on this machine: the secret never crosses a network in the clear", () => {
  for (const local of ["http://localhost:3000", "http://127.0.0.1:8787", "http://[::1]:8787"]) assert.equal(parseConfig({ GAME_ORIGIN: local }).gameOrigin, local);
  for (const bad of ["http://game.example", "http://localhost.evil.example", "ftp://game.example", "game.example"]) {
    assert.equal(parseConfig({ GAME_ORIGIN: bad }).gameOrigin, "https://beta.thecitadel.com", bad);
  }
});

test("admin user ids are split on commas and trimmed", () => {
  const config = parseConfig({ SITE_ADMIN_USER_IDS: " user_1, user_2 ,,user_3" });
  assert.deepEqual(config.adminUserIds, ["user_1", "user_2", "user_3"]);
});

test("the public config carries no secret or server-only value", () => {
  const config = parseConfig({
    GAME_DATA_API_URL: "https://engine.example.com",
    GAME_DATA_API_INTERNAL_URL: "http://engine.railway.internal",
    DATABASE_URL: "postgres://u:p@db/fits",
    GAME_SERVICE_SECRET: "game_secret_game_secret_game_secret",
    SESSION_SECRET,
    SITE_ADMIN_USER_IDS: "user_1",
  });
  const publicConfig = toPublicConfig(config);
  assert.deepEqual(Object.keys(publicConfig).sort(), ["apiUrl", "authEnabled"]);
  assert.equal(publicConfig.authEnabled, true);
  assert.equal(JSON.stringify(publicConfig).includes("secret"), false);
  assert.equal(JSON.stringify(publicConfig).includes("postgres"), false);
});
