// Who is signed in and who may moderate. The session cookie is read through a one-method adapter so
// the rules are testable without Next. Pure (no server-only import); auth.ts wires the real adapter.
//
// The name is read from the game once, at sign-in ("Sign in with Citadel", game-account.ts), and carried in the
// session: a new callsign shows after the pilot signs in again. SITE_ADMIN_USER_IDS is read on every request, and
// is all that makes a moderator.

import { AuthError } from "./auth-errors.ts";

/** Shown for a pilot who hasn't chosen a callsign yet. */
export const FALLBACK_AUTHOR_NAME = "PILOT";

export type Author = { userId: string; name: string };

/** What the session cookie says about the current request. */
export type SessionState = { userId: string; name: string };

export type SessionAdapter = {
  /** The signed-in pilot of the current request, or null. */
  session(): Promise<SessionState | null>;
};

export type AuthSettings = { authEnabled: boolean; adminUserIds: readonly string[] };

export type Auth = {
  currentAuthor(): Promise<Author | null>;
  requireAuthor(): Promise<Author>;
  /** Whether this pilot, signed in or not, is a moderator (SITE_ADMIN_USER_IDS). */
  isAdmin(userId: string): Promise<boolean>;
  requireAdmin(): Promise<Author>;
};

type Outcome<T> = { ok: true; value: T } | { ok: false };

// Anything shaped like a token or a key, in case an error message quotes one.
const SECRET = /\b(?:eyJ[\w-]+\.[\w-]+\.[\w-]*|(?:sk|pk)_(?:live|test)_\w+|Bearer\s+\S+)/g;

/** What is logged of an auth failure: the error's class and message, tokens and keys redacted. */
export function describeAuthError(error: unknown): string {
  const name = error instanceof Error ? error.constructor.name || error.name : typeof error;
  const message = error instanceof Error ? error.message : "";
  return `${name}: ${message.replace(SECRET, "[redacted]").slice(0, 300)}`;
}

async function attempt<T>(what: string, work: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await work() };
  } catch (error) {
    // The adapter boundary: reads degrade and writes refuse, so this line is how a failure is seen.
    console.error(`auth ${what} failed:`, describeAuthError(error));
    return { ok: false };
  }
}

/**
 * One instance serves one request; the session is read once however many times callers ask. A
 * failure to read it never escapes as a plain error: reads degrade (signed out, not admin) and writes
 * refuse with a typed 503.
 */
export function createAuth(settings: AuthSettings, adapter: SessionAdapter): Auth {
  let pending: Promise<Outcome<SessionState | null>> | undefined;
  const session = () => (pending ??= attempt("session", () => adapter.session()));

  const auth: Auth = {
    async currentAuthor() {
      if (!settings.authEnabled) return null;
      const who = await session();
      return who.ok && who.value ? { userId: who.value.userId, name: who.value.name } : null;
    },

    async requireAuthor() {
      if (!settings.authEnabled) throw AuthError.unavailable();
      const who = await session();
      if (!who.ok) throw AuthError.outage();
      if (!who.value) throw AuthError.unauthenticated();
      return { userId: who.value.userId, name: who.value.name };
    },

    async isAdmin(userId) {
      return settings.authEnabled && settings.adminUserIds.includes(userId);
    },

    async requireAdmin() {
      const author = await auth.requireAuthor();
      if (await auth.isAdmin(author.userId)) return author;
      throw AuthError.forbidden();
    },
  };
  return auth;
}
