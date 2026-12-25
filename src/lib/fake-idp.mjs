// The game's sign-in for services on this machine, for the sign-in tests and the smoke run: an OpenID Connect
// provider with the game's addresses, claims and refusals. It serves discovery, keys and tokens on 127.0.0.1;
// `authorize()` stands in for a signed-in pilot's browser visiting the game. Knobs on the returned object bend one
// thing at a time (a wrong issuer, an expired token, another signing key) so each check can be shown to refuse.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { SignJWT, exportJWK, generateKeyPair } from "jose";

const b64url = (buffer) => Buffer.from(buffer).toString("base64url");

export async function startFakeIdp({ clientId = "fits_client", clientSecret = "fake-secret-for-tests" } = {}) {
  const { publicKey, privateKey } = await generateKeyPair("RS256", { extractable: true });
  const other = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "fake-1", alg: "RS256", use: "sig" };
  const codes = new Map();

  const idp = {
    issuer: "",
    clientId,
    clientSecret,
    /** The signed-in game account. A callsign is null until the pilot chooses one. */
    account: { id: "gameAccount1", callsign: "AHAB" },
    /** Claims to add to or override in the next ID tokens (e.g. { iss: "https://evil" }, { exp: 1 }). */
    idTokenClaims: {},
    /** Sign ID tokens with a key the provider doesn't publish. */
    signWithOtherKey: false,
    /** Answer every token request with this status (e.g. 503), or "hang" to never answer; null answers properly. */
    tokenStatus: null,
    /** Send this text as the token answer's body instead of the tokens. */
    tokenBody: null,
    tokenRequests: 0,

    /** What the game does once the pilot is signed in: the redirect back to the client. */
    authorize(authorizationUrl, { deny = false, state } = {}) {
      const url = new URL(authorizationUrl);
      const p = url.searchParams;
      if (p.get("client_id") !== clientId) throw new Error("fake idp: unknown client");
      if (p.get("code_challenge_method") !== "S256" || !p.get("code_challenge")) throw new Error("fake idp: PKCE S256 required");
      const back = new URL(p.get("redirect_uri"));
      back.searchParams.set("state", state ?? p.get("state"));
      back.searchParams.set("iss", idp.issuer);
      if (deny) {
        back.searchParams.set("error", "access_denied");
        return back;
      }
      const code = b64url(randomBytes(16));
      codes.set(code, { nonce: p.get("nonce"), challenge: p.get("code_challenge"), redirectUri: p.get("redirect_uri"), scope: p.get("scope") });
      back.searchParams.set("code", code);
      return back;
    },
  };

  async function idToken(nonce) {
    const now = Math.floor(Date.now() / 1000);
    const { id, callsign } = idp.account;
    const claims = { iss: idp.issuer, aud: clientId, sub: id, iat: now, exp: now + 600, nonce, ...(callsign === null ? {} : { name: callsign, preferred_username: callsign }), ...idp.idTokenClaims };
    return new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "fake-1", typ: "JWT" }).sign(idp.signWithOtherKey ? other.privateKey : privateKey);
  }

  const json = (res, status, body, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };
  const badCode = (res, why) => json(res, 400, { error: "invalid_grant", error_description: why });

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, idp.issuer);
    let body = "";
    for await (const chunk of req) body += chunk;
    if (url.pathname === "/.well-known/openid-configuration") {
      return json(res, 200, {
        issuer: idp.issuer,
        authorization_endpoint: `${idp.issuer}/api/auth/oauth2/authorize`,
        token_endpoint: `${idp.issuer}/api/auth/oauth2/token`,
        jwks_uri: `${idp.issuer}/api/auth/jwks`,
        response_types_supported: ["code"],
        id_token_signing_alg_values_supported: ["RS256"],
        token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
        code_challenge_methods_supported: ["S256"],
        authorization_response_iss_parameter_supported: true,
      });
    }
    if (url.pathname === "/api/auth/jwks") return json(res, 200, { keys: [jwk] });
    if (url.pathname === "/api/auth/oauth2/token" && req.method === "POST") {
      idp.tokenRequests++;
      if (idp.tokenStatus === "hang") return;
      if (idp.tokenStatus) return json(res, idp.tokenStatus, { error: "server_error" }, { location: `${idp.issuer}/elsewhere` });
      const basic = (req.headers.authorization ?? "").replace(/^Basic /, "");
      const [id, secret] = Buffer.from(basic, "base64").toString().split(":").map(decodeURIComponent);
      if (id !== clientId || secret !== clientSecret) return json(res, 401, { error: "invalid_client" }, { "www-authenticate": "Basic" });
      const form = new URLSearchParams(body);
      const grant = codes.get(form.get("code"));
      codes.delete(form.get("code"));
      if (form.get("grant_type") !== "authorization_code" || !grant) return badCode(res, "invalid code");
      if (form.get("redirect_uri") !== grant.redirectUri) return badCode(res, "redirect_uri mismatch");
      const verifier = form.get("code_verifier") ?? "";
      if (b64url(createHash("sha256").update(verifier).digest()) !== grant.challenge) return badCode(res, "code verification failed");
      if (idp.tokenBody !== null) return json(res, 200, idp.tokenBody);
      return json(res, 200, { access_token: b64url(randomBytes(24)), token_type: "Bearer", expires_in: 3600, scope: grant.scope, id_token: await idToken(grant.nonce) });
    }
    json(res, 404, { error: "not_found" });
  });

  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  idp.issuer = `http://127.0.0.1:${server.address().port}`;
  idp.close = () => {
    server.closeAllConnections();
    return new Promise((done) => server.close(done));
  };
  return idp;
}
