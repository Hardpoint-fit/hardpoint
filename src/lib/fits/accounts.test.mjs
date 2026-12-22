// Which pilot a game account signs in as, and the command that ties an old pilot to a new account.
import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import { isLinkedAccount, linkPilot, pilotForAccount } from "./accounts.ts";
import { banPilot } from "./bans.ts";
import { linkCommand } from "./link-pilot.mjs";
import { getPilotProfile, setBio, setFollow, upsertPilotAtSignIn } from "./pilots.ts";
import { FitDataError, createComment, createFit, createReport, publishFit, setVote } from "./queries.ts";
import { createTestDb, sampleFit } from "./test-db.mjs";

const SHA = "build-a";
const good = { buildSha: SHA, valid: true, rating: 10, stats: { sections: [] }, issues: [] };
/** A pilot from before the game moved its accounts, with a published fit, and the account they sign in with now. */
const OLD = { userId: "user_2oldPilot", name: "flobnox" };
const ACCOUNT = { userId: "gameAccount1", name: "FLOBNOX" };
const OTHER = { userId: "gameAccount2", name: "OTHER" };

let db;
let oldFit;
before(async () => {
  db = await createTestDb();
});
after(() => db.close());
beforeEach(async () => {
  await db.exec("TRUNCATE fits, fit_reports, pilots CASCADE");
  for (const pilot of [OLD, ACCOUNT, OTHER]) await upsertPilotAtSignIn(db, { ...pilot, avatarUrl: null });
  oldFit = await publishedFit(OLD);
});

async function publishedFit(author) {
  const fit = await createFit(db, { authorUserId: author.userId, authorName: author.name, title: "A fit", content: sampleFit(), buildSha: SHA, evaluation: good });
  await publishFit(db, { id: fit.id, authorUserId: author.userId, buildSha: SHA });
  return fit;
}

const link = (over = {}) => linkPilot(db, { pilotId: OLD.userId, accountId: ACCOUNT.userId, write: true, ...over });
const pilotIds = async () => (await db.query("SELECT user_id FROM pilots ORDER BY user_id")).rows.map((row) => row.user_id);
const links = async () => (await db.query("SELECT account_id, user_id FROM pilot_accounts ORDER BY account_id")).rows;

/** The link is refused with a message that says why, and neither the pilots nor the links change. */
async function refused(work, message) {
  const before = [await pilotIds(), await links()];
  await assert.rejects(work, (error) => error instanceof FitDataError && message.test(error.message), String(message));
  assert.deepEqual([await pilotIds(), await links()], before, "nothing changed");
}

test("an account nobody linked is its own pilot; a linked one is the old pilot", async () => {
  assert.equal(await pilotForAccount(db, ACCOUNT.userId), ACCOUNT.userId);
  assert.equal(await pilotForAccount(db, "neverSeen"), "neverSeen");
  assert.equal(await isLinkedAccount(db, ACCOUNT.userId), false);
  await link();
  assert.equal(await pilotForAccount(db, ACCOUNT.userId), OLD.userId);
  assert.equal(await isLinkedAccount(db, ACCOUNT.userId), true);
  assert.equal(await isLinkedAccount(db, OLD.userId), false, "the old pilot itself is not an account");
  assert.equal(await pilotForAccount(db, OTHER.userId), OTHER.userId, "other accounts are untouched");
});

test("linking names both pilots, keeps the old one's page and fits, and removes the account's empty row", async () => {
  assert.deepEqual(await link(), { pilotName: "flobnox", accountName: "FLOBNOX" });
  assert.deepEqual(await pilotIds(), [OTHER.userId, OLD.userId]);
  const profile = await getPilotProfile(db, OLD.userId, { userId: null, isAdmin: false });
  assert.equal(profile.publishedFits, 1);
});

test("a dry run checks and names both pilots but changes nothing", async () => {
  const before = await pilotIds();
  assert.deepEqual(await link({ write: false }), { pilotName: "flobnox", accountName: "FLOBNOX" });
  assert.deepEqual([await pilotIds(), await links()], [before, []]);
});

test("a mistyped, swapped or repeated link is refused and changes nothing", async () => {
  await refused(link({ pilotId: "user_2nobody" }), /No pilot user_2nobody/);
  await refused(link({ accountId: "gameAccount9" }), /gameAccount9 hasn't signed in/);
  await refused(link({ accountId: OLD.userId }), /same/);
  await refused(link({ accountId: "a b" }), /not an id/);
  await refused(link({ pilotId: ACCOUNT.userId, accountId: OLD.userId }), /gameAccount1 is not an old pilot's id/);
  await link();
  await refused(link(), /gameAccount1 already signs in as user_2oldPilot/);
  await refused(link({ accountId: OTHER.userId }), /gameAccount1 already signs in as user_2oldPilot/);
  await upsertPilotAtSignIn(db, { userId: "user_2second", name: "SECOND", avatarUrl: null });
  await refused(link({ pilotId: "user_2second" }), /gameAccount1 already signs in as user_2oldPilot/);
});

test("only an old id can be the old pilot, and only a game account the new one, however empty either is", async () => {
  // Someone who signs in today, pasted by mistake: linking would hand their fits to another player.
  await publishedFit(OTHER);
  await refused(link({ pilotId: OTHER.userId }), /gameAccount2 is not an old pilot's id/);
  await refused(link({ pilotId: OTHER.userId, write: false }), /not an old pilot's id/);
  // Swapped, when the old pilot has nothing of their own that would give it away.
  await db.exec("TRUNCATE fits CASCADE");
  await refused(link({ pilotId: ACCOUNT.userId, accountId: OLD.userId }), /not an old pilot's id/);
  await upsertPilotAtSignIn(db, { userId: "user_2second", name: "SECOND", avatarUrl: null });
  await refused(link({ accountId: "user_2second" }), /user_2second is an old pilot's id/);
});

test("a link that lands during a write or a sign-in wins: nothing is stored under the account again", async () => {
  // As if the write or the sign-in had looked the account up just before the link was made.
  await link();
  const linkedMessage = (error) => error instanceof FitDataError && /now opens your old pilot/.test(error.message);
  await assert.rejects(publishedFit(ACCOUNT), linkedMessage);
  await assert.rejects(createComment(db, { fitId: oldFit.id, authorUserId: ACCOUNT.userId, authorName: ACCOUNT.name, body: "hello" }), linkedMessage);
  await assert.rejects(setFollow(db, { follower: ACCOUNT, followeeUserId: OTHER.userId, following: true }), linkedMessage);
  await assert.rejects(upsertPilotAtSignIn(db, { ...ACCOUNT, avatarUrl: null }), linkedMessage);
  assert.deepEqual(await pilotIds(), [OTHER.userId, OLD.userId], "no second pilot row");
  assert.deepEqual((await db.query("SELECT DISTINCT author_user_id FROM fits")).rows, [{ author_user_id: OLD.userId }]);
});

/** One of everything a pilot can have, by the column that names them. Linking would orphan any of it. */
const BELONGINGS = {
  "fits.author_user_id": () => publishedFit(ACCOUNT),
  "fit_comments.author_user_id": () => createComment(db, { fitId: oldFit.id, authorUserId: ACCOUNT.userId, authorName: ACCOUNT.name, body: "hello" }),
  "fit_votes.user_id": () => setVote(db, { fitId: oldFit.id, userId: ACCOUNT.userId, voted: true }),
  "fit_reports.reporter_user_id": () => createReport(db, { targetKind: "fit", targetId: oldFit.id, reporterUserId: ACCOUNT.userId, reason: "bad" }),
  "fit_bookmarks.user_id": () => db.query("INSERT INTO fit_bookmarks (user_id, fit_id) VALUES ($1, $2)", [ACCOUNT.userId, oldFit.id]),
  "pilot_follows.follower_user_id": () => setFollow(db, { follower: ACCOUNT, followeeUserId: OLD.userId, following: true }),
  "pilot_follows.followee_user_id": () => setFollow(db, { follower: OTHER, followeeUserId: ACCOUNT.userId, following: true }),
  "notifications.user_id": () => db.query("INSERT INTO notifications (user_id, kind, fit_id, build_sha) VALUES ($1, 'fit_broken', $2, 'build-b')", [ACCOUNT.userId, oldFit.id]),
  "pilot_bans.user_id": () => banPilot(db, { userId: ACCOUNT.userId, reason: "Spam", bannedBy: OTHER.userId, hideAll: false }),
  "pilots.bio": () => setBio(db, { pilot: ACCOUNT, bio: "hi" }),
};

test("an account that already has anything of its own is refused, so linking never loses a thing", async (t) => {
  for (const [where, give] of Object.entries(BELONGINGS)) {
    await t.test(where, async () => {
      await give();
      await refused(link(), /FLOBNOX \(gameAccount1\) already has/);
      await refused(link({ write: false }), /already has/);
    });
    await db.exec("TRUNCATE fits, fit_reports, pilots CASCADE");
    for (const pilot of [OLD, ACCOUNT, OTHER]) await upsertPilotAtSignIn(db, { ...pilot, avatarUrl: null });
    oldFit = await publishedFit(OLD);
  }
});

test("every column that names a pilot is covered above, so a new table can't be forgotten", async () => {
  const { rows } = await db.query(
    "SELECT table_name || '.' || column_name AS at FROM information_schema.columns WHERE table_schema = current_schema() AND column_name LIKE '%user_id' ORDER BY 1",
  );
  const elsewhere = [
    "notifications.actor_user_id", // someone else's notification about what the account did, which is covered itself
    "pilot_accounts.user_id", // the links
    "pilots.user_id", // the row the link removes
    "write_budget_windows.user_id", // rate counters that expire
  ];
  const covered = Object.keys(BELONGINGS).filter((at) => at.endsWith("user_id"));
  assert.deepEqual(rows.map((row) => row.at), [...covered, ...elsewhere].sort());
});

test("the command: a dry run by default, --yes writes, and anything else is a message and exit 1", async () => {
  const run = async (...args) => {
    const lines = [];
    return { exit: await linkCommand(args, db, (line) => void lines.push(line)), text: lines.join("\n") };
  };
  const dry = await run(OLD.userId, ACCOUNT.userId);
  assert.equal(dry.exit, 0);
  assert.match(dry.text, /flobnox \(user_2oldPilot\)/);
  assert.match(dry.text, /FLOBNOX \(gameAccount1\)/);
  assert.match(dry.text, /Nothing was changed.*--yes/s);
  assert.deepEqual(await links(), []);

  const done = await run(OLD.userId, ACCOUNT.userId, "--yes");
  assert.equal(done.exit, 0);
  assert.match(done.text, /Linked/);
  assert.match(done.text, /sign out and sign in again/i);
  assert.deepEqual(await links(), [{ account_id: ACCOUNT.userId, user_id: OLD.userId }]);

  for (const args of [[], [OLD.userId], [OLD.userId, ACCOUNT.userId, "--force"], [OLD.userId, ACCOUNT.userId, OTHER.userId]]) {
    const usage = await run(...args);
    assert.equal(usage.exit, 1, args.join(" "));
    assert.match(usage.text, /link-pilot\.mjs <old pilot id> <new account id> \[--yes\]/);
  }
  const again = await run(OLD.userId, ACCOUNT.userId, "--yes");
  assert.equal(again.exit, 1);
  assert.match(again.text, /already signs in as/);
});
