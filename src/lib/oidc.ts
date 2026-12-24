// "Sign in with Citadel": an OpenID Connect authorization-code flow (PKCE S256, state, nonce) against
// the game, which knows this site as one of its services (ID and key from the game's console).
// Pure (no server-only or Next import) so node --test can drive it against a local fake provider.
//
// oauth4webapi does the protocol checks (state, RFC 9207 `iss`, token response, ID token iss, aud,
// exp, iat, nonce, azp); jose verifies the ID token's signature against the provider's JWKS, which
// oauth4webapi leaves out for a token fetched straight from the token endpoint.

import * as oauth from "oauth4webapi";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { FALLBACK_AUTHOR_NAME } from "./auth-core.ts";
import type { SignInTransaction } from "./session.ts";

export const SCOPES = "openid profile";
export const CALLBACK_PATH = "/auth/callback";

/** How long the game may take to answer one request. */
export const GAME_TIMEOUT_MS = 10_000;

/** What a game account id may look like: it is stored as a pilot id and written into /u/ links. */
const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** `name` is the callsign, or PILOT for an account that hasn't chosen one. */
export type GameAccount = { id: string; name: string };

export type OidcClientConfig = {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** The canonical origin; the redirect URI is `${siteUrl}/auth/callback`. */
  siteUrl: string;
};

export function redirectUri(siteUrl: string): string {
  return `${siteUrl}${CALLBACK_PATH}`;
}

/**
 * Why a sign-in was refused. "expired", "mismatch" (not the sign-in this browser has in progress), "denied" and
 * "invalid" are the pilot's to retry; "outage" (the game, or this site's key for it) and "lookup" (this site's
 * database) are not their doing. The message is only logged, so it never quotes the code, the key or the account.
 */
export class SignInError extends Error {
  readonly kind: "expired" | "mismatch" | "denied" | "invalid" | "outage" | "lookup";
  constructor(kind: SignInError["kind"], message: string) {
    super(message);
    this.name = "SignInError";
    this.kind = kind;
  }
}

/** Plain http is accepted only for a game on this machine (local play, the tests' fake): the key is sent there. */
function isLoopback(issuer: URL): boolean {
  return issuer.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(issuer.hostname);
}

function requestOptions(issuer: URL, timeoutMs: number) {
  return { signal: AbortSignal.timeout(timeoutMs), ...(isLoopback(issuer) ? { [oauth.allowInsecureRequests]: true } : {}) };
}

type Provider = { as: oauth.AuthorizationServer; jwks: ReturnType<typeof createRemoteJWKSet> };
const providers = new Map<string, Promise<Provider>>();

/** The provider's metadata, fetched once per process; a failed fetch is forgotten so the next sign-in retries. */
function provider(issuer: string, timeoutMs: number): Promise<Provider> {
  let pending = providers.get(issuer);
  if (!pending) {
    const url = new URL(issuer);
    pending = (async () => {
      const as = await oauth.processDiscoveryResponse(url, await oauth.discoveryRequest(url, { algorithm: "oidc", ...requestOptions(url, timeoutMs) }));
      if (!as.jwks_uri) throw new Error("the provider publishes no jwks_uri");
      return { as, jwks: createRemoteJWKSet(new URL(as.jwks_uri)) };
    })();
    pending.catch(() => providers.delete(issuer));
    providers.set(issuer, pending);
  }
  return pending;
}

/** For tests: forget every provider's cached metadata and keys. */
export function forgetProviders(): void {
  providers.clear();
}

/**
 * Where to go after signing in: a path on this site, or "/". Absolute URLs, scheme-relative `//host`,
 * backslashes (browsers read `/\host` as `//host`), control characters and the auth routes themselves
 * are all refused.
 */
export function safeReturnTo(value: string | null | undefined): string {
  if (!value || value.length > 2048 || !value.startsWith("/") || value.startsWith("//")) return "/";
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return "/";
  try {
    const base = "https://return-to.invalid";
    const parsed = new URL(value, base);
    if (parsed.origin !== base) return "/";
    if (parsed.pathname === "/auth" || parsed.pathname.startsWith("/auth/")) return "/";
    const path = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    // Normalising can make a scheme-relative path ("/.//evil" -> "//evil"); check the result too.
    return path.startsWith("//") || path.startsWith("/\\") ? "/" : path;
  } catch {
    return "/";
  }
}

/** Starts a sign-in: the game's URL to send the browser to, and the transaction to keep in a cookie. */
export async function beginSignIn(config: OidcClientConfig, returnTo: string): Promise<{ url: URL; transaction: SignInTransaction }> {
  const { as } = await provider(config.issuer, GAME_TIMEOUT_MS);
  if (!as.authorization_endpoint) throw new Error("the provider publishes no authorization_endpoint");
  const transaction: SignInTransaction = {
    state: oauth.generateRandomState(),
    nonce: oauth.generateRandomNonce(),
    codeVerifier: oauth.generateRandomCodeVerifier(),
    returnTo: safeReturnTo(returnTo),
  };
  const url = new URL(as.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: redirectUri(config.siteUrl),
    scope: SCOPES,
    state: transaction.state,
    nonce: transaction.nonce,
    code_challenge: await oauth.calculatePKCECodeChallenge(transaction.codeVerifier),
    code_challenge_method: "S256",
  }).toString();
  return { url, transaction };
}

/** What is logged of a refused exchange: a wrong ID or key is this site's to fix, so the settings are named. */
function describeRefusal(error: unknown): string {
  const { status, error: code, cause, message } = error as { status?: number; error?: string; cause?: unknown; message?: string };
  if (status === 401) return "the game answered 401 (are CITADEL_OAUTH_CLIENT_ID and CITADEL_OAUTH_CLIENT_SECRET this site's at the game?)";
  const answered = status ?? (cause instanceof Response ? cause.status : undefined);
  return answered === undefined ? String(message) : `the game answered ${answered} ${code ?? ""}`.trim();
}

/**
 * Finishes a sign-in from the game's redirect back to /auth/callback: which game account it is, or a
 * SignInError. `transaction` is what the sign-in cookie held (null when it was missing or expired); it is
 * single-use, and the caller clears the cookie unless the error is a "mismatch".
 */
export async function completeSignIn(
  config: OidcClientConfig,
  callbackUrl: URL,
  transaction: SignInTransaction | null,
  timeoutMs = GAME_TIMEOUT_MS,
): Promise<{ account: GameAccount; returnTo: string }> {
  if (!transaction) throw new SignInError("expired", "no sign-in in progress (cookie missing or expired)");
  // The state ties the answer to this browser: without it, someone could be signed in to another pilot's account.
  if (callbackUrl.searchParams.get("state") !== transaction.state) throw new SignInError("mismatch", "the state isn't this browser's sign-in");
  let provided: Provider;
  try {
    provided = await provider(config.issuer, timeoutMs);
  } catch (error) {
    throw new SignInError("outage", `discovery failed: ${(error as Error).message}`);
  }
  const { as, jwks } = provided;
  const client: oauth.Client = { client_id: config.clientId, id_token_signed_response_alg: "RS256" };

  let params: URLSearchParams;
  try {
    // Checks the `iss` parameter too, as the game advertises RFC 9207; an `error` response throws.
    params = oauth.validateAuthResponse(as, client, callbackUrl, transaction.state);
  } catch (error) {
    const denied = error instanceof oauth.AuthorizationResponseError && error.error === "access_denied";
    throw new SignInError(denied ? "denied" : "invalid", `authorization response refused: ${(error as Error).message}`);
  }
  if (!params.get("code")) throw new SignInError("invalid", "the game sent no code");

  let tokens: oauth.TokenEndpointResponse;
  try {
    const response = await oauth.authorizationCodeGrantRequest(
      as,
      client,
      oauth.ClientSecretBasic(config.clientSecret),
      params,
      redirectUri(config.siteUrl),
      transaction.codeVerifier,
      requestOptions(new URL(config.issuer), timeoutMs),
    );
    tokens = await oauth.processAuthorizationCodeResponse(as, client, response, { expectedNonce: transaction.nonce, requireIdToken: true });
  } catch (error) {
    // A 400 is about this sign-in (a used or expired code). Anything else isn't the pilot's to fix.
    const theirs = error instanceof oauth.ResponseBodyError && error.status === 400;
    throw new SignInError(theirs ? "invalid" : "outage", `token exchange refused: ${describeRefusal(error)}`);
  }

  try {
    const { payload } = await jwtVerify(tokens.id_token!, jwks, {
      issuer: as.issuer,
      audience: config.clientId,
      algorithms: ["RS256"],
      // As oauth4webapi allows for the same claims.
      clockTolerance: 30,
      requiredClaims: ["sub", "exp", "iat", "nonce"],
    });
    if (payload.nonce !== transaction.nonce) throw new Error("nonce mismatch");
    // Only these two are ever read: whatever else the game may say of a pilot is not for showing.
    const { sub, preferred_username: callsign } = payload;
    // To an outside service the game gives an id it makes up, which can't be linked to the pilot's fits here.
    if (!ACCOUNT_ID.test(sub!)) throw new Error('sub is not a game account id (is this site added at the game as "Our own site"?)');
    const name = (typeof callsign === "string" && callsign.trim()) || FALLBACK_AUTHOR_NAME;
    return { account: { id: sub!, name }, returnTo: safeReturnTo(transaction.returnTo) };
  } catch (error) {
    throw new SignInError("outage", `ID token refused: ${(error as Error).message}`);
  }
}
