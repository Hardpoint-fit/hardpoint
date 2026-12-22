import { handleCallback } from "#/lib/auth-routes";
import { pilotForAccount } from "#/lib/fits/accounts";
import { getDatabase } from "#/lib/fits/db";
import { upsertPilotAtSignIn } from "#/lib/fits/pilots";
import { getConfig } from "#/lib/site-config";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const database = getDatabase();
  // Without a database there is no pilot to find or record; the site runs read-only.
  if (database.status !== "ready") return handleCallback(request, getConfig());
  const { db } = database;
  return handleCallback(request, getConfig(), {
    pilotFor: (accountId) => pilotForAccount(db, accountId),
    // The game sends no picture, so every pilot who signs in gets the placeholder.
    onSignedIn: ({ userId, name }) => upsertPilotAtSignIn(db, { userId, name, avatarUrl: null }),
  });
}
