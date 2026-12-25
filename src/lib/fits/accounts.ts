// Which pilot a game account signs in as. Most accounts are their own pilot: the account's id is the pilot's id.
// Pilots from before December 2026 have the ids of sign-in accounts the game has since deleted; `pilot_accounts`
// ties each one to the game account that person has now, so their fits, votes and links stay where they are.
// Links are made by hand (link-pilot.mjs), after someone has confirmed who the person is. Pure of Next, and
// shipped in the image next to the command, so it imports only what the Dockerfile copies.
import type { Db, Queryable } from "./pool-db.ts";
import { FitDataError } from "./queries.ts";

const USER_ID = /^[A-Za-z0-9_-]{1,100}$/;
/** What every id from before December 2026 starts with. The game's own ids are letters and digits only. */
const OLD_PILOT = "user_";
type Row = Record<string, any>;

/** The id of the pilot a game account signs in as: the old pilot it is linked to, or its own. */
export async function pilotForAccount(db: Queryable, accountId: string): Promise<string> {
  const { rows } = await db.query<Row>(`SELECT user_id FROM pilot_accounts WHERE account_id = $1`, [accountId]);
  return rows[0]?.user_id ?? accountId;
}

/** Whether the id is a game account that now signs in as an old pilot, so nothing new may be written under it. */
export async function isLinkedAccount(db: Queryable, accountId: string): Promise<boolean> {
  return (await pilotForAccount(db, accountId)) !== accountId;
}

/** What an account has of its own, by the words the refusal uses. Linking would leave all of it behind. */
const BELONGINGS = {
  fits: `SELECT 1 FROM fits WHERE author_user_id = $1`,
  comments: `SELECT 1 FROM fit_comments WHERE author_user_id = $1`,
  votes: `SELECT 1 FROM fit_votes WHERE user_id = $1`,
  reports: `SELECT 1 FROM fit_reports WHERE reporter_user_id = $1`,
  bookmarks: `SELECT 1 FROM fit_bookmarks WHERE user_id = $1`,
  follows: `SELECT 1 FROM pilot_follows WHERE $1 IN (follower_user_id, followee_user_id)`,
  notifications: `SELECT 1 FROM notifications WHERE user_id = $1`,
  "a ban": `SELECT 1 FROM pilot_bans WHERE user_id = $1`,
  "a bio": `SELECT 1 FROM pilots WHERE user_id = $1 AND bio <> ''`,
};

/**
 * Makes a game account sign in as an old pilot, and removes the empty pilot row the account got when it first
 * signed in. Throws FitDataError, changing nothing, unless one id is an old pilot's and the other a game account's,
 * both have signed in here, neither is linked yet, and the account has nothing of its own. With `write: false` it only checks. Returns both names, for a person to compare.
 */
export async function linkPilot(
  db: Db,
  { pilotId, accountId, write }: { pilotId: string; accountId: string; write: boolean },
): Promise<{ pilotName: string; accountName: string }> {
  for (const id of [pilotId, accountId]) if (!USER_ID.test(id)) throw new FitDataError("invalid", `"${id}" is not an id.`);
  if (pilotId === accountId) throw new FitDataError("invalid", "The old pilot and the new account are the same.");
  // Without these, one wrong paste could hand a pilot who still signs in to someone else.
  if (!pilotId.startsWith(OLD_PILOT)) throw new FitDataError("invalid", `${pilotId} is not an old pilot's id; those start with ${OLD_PILOT}.`);
  if (accountId.startsWith(OLD_PILOT)) throw new FitDataError("invalid", `${accountId} is an old pilot's id, not a game account's.`);
  const both = [pilotId, accountId];
  return db.transaction(async (tx) => {
    // Locked, so neither pilot can publish, comment or be linked by someone else while this checks. A write that was
    // already past its own check when the link lands is refused by refuseLinkedAccount.
    const { rows: pilots } = await tx.query<Row>(`SELECT user_id, name FROM pilots WHERE user_id = ANY($1::text[]) ORDER BY user_id FOR UPDATE`, [both]);
    const { rows: links } = await tx.query<Row>(`SELECT account_id, user_id FROM pilot_accounts WHERE account_id = ANY($1::text[]) OR user_id = ANY($1::text[])`, [both]);
    if (links[0]) throw new FitDataError("invalid", `${links[0].account_id} already signs in as ${links[0].user_id}.`);
    const nameOf = (id: string): string | undefined => pilots.find((row) => row.user_id === id)?.name;
    const pilotName = nameOf(pilotId);
    const accountName = nameOf(accountId);
    if (pilotName === undefined) throw new FitDataError("not_found", `No pilot ${pilotId}.`);
    if (accountName === undefined) throw new FitDataError("not_found", `${accountId} hasn't signed in to this site yet.`);
    const has: string[] = [];
    for (const [what, sql] of Object.entries(BELONGINGS)) {
      if ((await tx.query(`${sql} LIMIT 1`, [accountId])).rows.length > 0) has.push(what);
    }
    if (has.length > 0) throw new FitDataError("invalid", `${accountName} (${accountId}) already has ${has.join(", ")}, which linking would leave behind.`);
    if (write) {
      await tx.query(`INSERT INTO pilot_accounts (account_id, user_id) VALUES ($1, $2)`, [accountId, pilotId]);
      await tx.query(`DELETE FROM pilots WHERE user_id = $1`, [accountId]);
    }
    return { pilotName, accountName };
  });
}
