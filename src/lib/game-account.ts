// "Sign in with Citadel": the game signs the pilot in and tells this site who they are. The browser goes to the
// game with a random state and comes back with that state and a token that works once, within a minute; the
// server then swaps the token for the account's id and callsign, with a secret only the two servers hold.
// The game's side is its /api/site-auth routes. Pure (no server-only or Next import) so node --test can drive
// it against a fake game (fake-game.mjs).

import { FALLBACK_AUTHOR_NAME } from "./auth-core.ts";
import type { SignInTransaction } from "./session.ts";

/** This site's name at the game, which holds the address to send the pilot back to and the secret for it. */
const SITE_NAME = "hardpoint";

/** How long the game may take to answer who a token belongs to. */
export const GAME_TIMEOUT_MS = 10_000;

/** What a game account id may look like: it is stored as a pilot id and written into /u/ links. */
const ACCOUNT_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** `name` is the callsign, or PILOT for an account that hasn't chosen one. */
export type GameAccount = { id: string; name: string };

/**
 * Why a sign-in was refused. "expired", "mismatch" (not the sign-in this browser has in progress) and "invalid" are
 * the pilot's to retry; "outage" (the game) and "lookup" (this site's database) are not their doing. The message is only logged, so it never quotes the token, the
 * secret or the account.
 */
export class SignInError extends Error {
  readonly kind: "expired" | "mismatch" | "invalid" | "outage" | "lookup";
  constructor(kind: SignInError["kind"], message: string) {
    super(message);
    this.name = "SignInError";
    this.kind = kind;
  }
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

/** Starts a sign-in: the game URL to send the browser to, and the transaction to keep in a cookie. */
export function beginSignIn(gameOrigin: string, returnTo: string): { url: URL; transaction: SignInTransaction } {
  // 32 random bytes are 43 base64url characters, the only shape of state the game accepts.
  const state = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
  const url = new URL("/api/site-auth/authorize", gameOrigin);
  url.search = new URLSearchParams({ for: SITE_NAME, state }).toString();
  return { url, transaction: { state, returnTo: safeReturnTo(returnTo) } };
}

/** Asks the game whose token this is. Anything but an account or a refused token is an outage. */
async function redeem(game: { origin: string; secret: string }, token: string, timeoutMs: number): Promise<GameAccount> {
  let status: number;
  let answer: unknown;
  try {
    const response = await fetch(new URL("/api/site-auth/identity", game.origin), {
      method: "POST",
      headers: { Authorization: `Bearer ${game.secret}`, "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      // The secret goes to the game and nowhere the game's answer points.
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    status = response.status;
    answer = response.ok ? await response.json() : null;
  } catch (error) {
    throw new SignInError("outage", `the game didn't answer who signed in: ${error instanceof Error ? error.name : typeof error}`);
  }
  if (status === 400) throw new SignInError("invalid", "the game refused the token (used, expired or not ours)");
  if (status !== 200) throw new SignInError("outage", `the game answered ${status} to who signed in${status === 401 ? " (is GAME_SERVICE_SECRET the game's?)" : ""}`);
  // Only these two fields are ever read: the game's other names for a pilot can be a real name or an email.
  const { id, callsign } = (answer ?? {}) as { id?: unknown; callsign?: unknown };
  if (typeof id !== "string" || !ACCOUNT_ID.test(id)) throw new SignInError("outage", "the game's answer names no account");
  return { id, name: (typeof callsign === "string" && callsign.trim()) || FALLBACK_AUTHOR_NAME };
}

/**
 * Finishes a sign-in from the game's redirect back to /auth/callback: which game account it is, or a
 * SignInError. `transaction` is what the sign-in cookie held (null when it was missing or expired); it is
 * single-use, and the caller clears the cookie unless the error is a "mismatch".
 */
export async function completeSignIn(
  game: { origin: string; secret: string },
  callbackUrl: URL,
  transaction: SignInTransaction | null,
  timeoutMs = GAME_TIMEOUT_MS,
): Promise<{ account: GameAccount; returnTo: string }> {
  if (!transaction) throw new SignInError("expired", "no sign-in in progress (cookie missing or expired)");
  // The state ties the token to this browser: without it, someone could be signed in to another pilot's account.
  if (callbackUrl.searchParams.get("state") !== transaction.state) throw new SignInError("mismatch", "the state isn't this browser's sign-in");
  const token = callbackUrl.searchParams.get("token");
  if (!token) throw new SignInError("invalid", "the game sent no token");
  return { account: await redeem(game, token, timeoutMs), returnTo: safeReturnTo(transaction.returnTo) };
}
