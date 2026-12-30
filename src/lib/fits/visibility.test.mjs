// Link-only fits (visibility.ts) on pglite: who opens them, that no read names them to anyone else, what moves a fit
// in and out of that status, and the migration that brought it.
import assert from "node:assert/strict";
import test, { after, before, beforeEach } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { hidePilotContent, listPilots } from "./bans.ts";
import { listBookmarks, setBookmark } from "./bookmarks.ts";
import { parseBrowseParams } from "./filters.ts";
import { getForkInfo } from "./forks.ts";
import { applySchema } from "./migrate.mjs";
import { countUnread, listNotifications } from "./notifications.ts";
import { getPilotProfile, setFollow } from "./pilots.ts";
import {
  ANONYMOUS,
  FitDataError,
  browseFits,
  createComment,
  createFit,
  createReport,
  fitsNeedingEvaluation,
  getFit,
  listComments,
  publishFit,
  recordEvaluation,
  setFitHidden,
  setVote,
  unlistFit,
  unpublishFit,
  updateFit,
} from "./queries.ts";
import { listRevisions } from "./revisions.ts";
import { createTestDb, sampleFit } from "./test-db.mjs";

const SHA = "build-a";
const SHA2 = "build-b";
const ALICE = { userId: "user_alice", name: "alice", isAdmin: false };
const BOB = { userId: "user_bob", name: "bob", isAdmin: false };
const CAROL = { userId: "user_carol", name: "carol", isAdmin: false };
const ADMIN = { userId: "user_admin", name: "warden", isAdmin: true };
const good = { buildSha: SHA, valid: true, rating: 10, stats: { sections: [], modifierGroups: [] }, issues: [] };
const bad = { buildSha: SHA, valid: false, rating: null, stats: {}, issues: [{ code: "removed_item" }] };
const TITLE = "Quiet needle";

let db;
before(async () => {
  db = await createTestDb();
});
after(() => db.close());
beforeEach(async () => {
  await db.exec("TRUNCATE fits, fit_reports, pilots CASCADE");
});

const draft = (owner, extra = {}) =>
  createFit(db, { authorUserId: owner.userId, authorName: owner.name, title: "A fit", content: sampleFit("1000"), buildSha: SHA, evaluation: good, ...extra });
const publish = (fit, owner) => publishFit(db, { id: fit.id, authorUserId: owner.userId, buildSha: SHA });
const unlist = (fit, owner, buildSha = SHA) => unlistFit(db, { id: fit.id, authorUserId: owner.userId, buildSha });
const published = async (owner, extra) => publish(await draft(owner, extra), owner);
const unlisted = async (owner, extra) => unlist(await draft(owner, extra), owner);
const statusOf = async (fit) => (await getFit(db, fit.id, { viewer: ADMIN })).status;
const kinds = async (who) => (await listNotifications(db, { userId: who.userId })).notifications.map((n) => n.kind).sort();
const say = (fit, who, body, parentId = null) => createComment(db, { fitId: fit.id, parentId, authorUserId: who.userId, authorName: who.name, body });
const rejects = (promise, code) => assert.rejects(promise, (error) => error instanceof FitDataError && error.code === code, `expected ${code}`);

test("anyone who has a link-only fit's id opens it, and no read names it to anyone but its author", async () => {
  const module = { item: { def: "777", patina: 0 } };
  const fit = await unlisted(ALICE, { title: TITLE, tags: ["quiet"], content: { hullItem: "1000", fit: { hull: { def: "1000" }, modules: [module] } } });
  const copy = await published(BOB, { title: "Copy", forkedFrom: fit.id });
  await setFollow(db, { follower: BOB, followeeUserId: ALICE.userId, following: true });
  await setVote(db, { fitId: fit.id, userId: CAROL.userId, voted: true });
  for (const viewer of [ANONYMOUS, BOB, ALICE, ADMIN]) assert.equal((await getFit(db, fit.id, { viewer }))?.status, "unlisted");

  const searches = ["", "sort=new", "q=quiet+needle", "tag=quiet", "module=777", "hull=1000", "current=1", "author=user_alice"];
  const browse = (search, viewer) => browseFits(db, { query: parseBrowseParams(new URLSearchParams(search)), buildSha: SHA, viewer });
  const finds = async (search, viewer) => (await browse(search, viewer)).fits.some((each) => each.id === fit.id);
  for (const viewer of [ANONYMOUS, BOB, ADMIN]) for (const search of searches) assert.equal(await finds(search, viewer), false, `?${search} as ${viewer.userId}`);
  assert.equal(await finds("following=1", BOB), false);
  assert.equal(await finds("author=user_alice", ALICE), true, "their own page lists it to them");

  const others = [
    await getPilotProfile(db, ALICE.userId, BOB),
    await listPilots(db, {}),
    await listBookmarks(db, { userId: BOB.userId }),
    await listNotifications(db, { userId: BOB.userId }),
    await getForkInfo(db, copy.id, ANONYMOUS),
    await getForkInfo(db, copy.id, BOB),
  ];
  for (const read of others) assert.ok(!JSON.stringify(read).includes(fit.id) && !JSON.stringify(read).includes(TITLE), JSON.stringify(read));
  const [profile] = others;
  assert.deepEqual([profile.publishedFits, profile.upvotesReceived, profile.topFit], [0, 0, null], "the pilot's totals don't give it away either");

  // The same searches do find it once it is published, so they were looking in the right place.
  await publish(fit, ALICE);
  for (const search of searches) assert.equal(await finds(search, ANONYMOUS), true, `?${search}`);
  assert.equal(await finds("following=1", BOB), true);
});

test("with the link, other pilots vote, comment, bookmark and report; taken back to a draft, it is closed to them again", async () => {
  const fit = await unlisted(ALICE);
  assert.deepEqual(await setVote(db, { fitId: fit.id, userId: BOB.userId, voted: true }), { voted: true, votes: 1 });
  const comment = await say(fit, BOB, "nice");
  assert.deepEqual(await kinds(ALICE), ["comment"], "its author is told");
  assert.deepEqual(await setBookmark(db, { fitId: fit.id, userId: BOB.userId, bookmarked: true }), { bookmarked: true });
  const bookmarks = async () => (await listBookmarks(db, { userId: BOB.userId })).fits.map((each) => each.id);
  assert.deepEqual(await bookmarks(), [fit.id]);
  await createReport(db, { targetKind: "fit", targetId: fit.id, reporterUserId: BOB.userId, reason: "bad" });
  await createReport(db, { targetKind: "comment", targetId: comment.id, reporterUserId: CAROL.userId, reason: "bad" });

  assert.equal(await unpublishFit(db, { id: fit.id, authorUserId: BOB.userId }), false, "only its author closes it");
  assert.equal(await unpublishFit(db, { id: fit.id, authorUserId: ALICE.userId }), true);
  assert.equal(await getFit(db, fit.id, { viewer: BOB }), null);
  assert.deepEqual(await bookmarks(), []);
  assert.deepEqual(await kinds(ALICE), []);
  await rejects(setVote(db, { fitId: fit.id, userId: CAROL.userId, voted: true }), "not_found");
  await rejects(say(fit, CAROL, "late"), "not_found");

  const again = await unlist(fit, ALICE);
  assert.deepEqual([again.votes, again.comments], [1, 1], "what others left is kept");
  assert.equal((await listComments(db, fit.id)).length, 1);
});

test("a draft needs a valid verdict to be shared by link; a published fit is taken off the lists whatever its verdict", async () => {
  const broken = await draft(ALICE, { evaluation: bad });
  await rejects(unlist(broken, ALICE), "not_valid");
  await rejects(unlist(broken, ALICE, SHA2), "not_valid");
  await rejects(unlist(broken, ALICE, null), "not_valid");
  assert.equal(await statusOf(broken), "draft");

  const fit = await published(ALICE);
  await recordEvaluation(db, fit.id, { ...bad, buildSha: SHA2 });
  await rejects(unlist(fit, BOB), "forbidden");
  assert.equal((await unlist(fit, ALICE, null)).status, "unlisted");
  assert.equal((await unlist(fit, ALICE, null)).status, "unlisted", "asking twice is fine");
  assert.equal((await getFit(db, fit.id)).publishedAt, fit.publishedAt, "published again, it ranks where it did");
  await setFitHidden(db, fit.id, true);
  await rejects(unlist(fit, ALICE), "forbidden");
  await rejects(unlist({ id: "AAAAAAAAAA" }, ALICE), "not_found");
});

test("a link-only fit only takes content that validated, and keeps no history that publishing it would show", async () => {
  const fit = await unlisted(ALICE);
  await rejects(updateFit(db, { id: fit.id, authorUserId: ALICE.userId, content: sampleFit("2000"), evaluation: bad }), "not_valid");
  await updateFit(db, { id: fit.id, authorUserId: ALICE.userId, title: "Private words", note: "Private note" });
  await updateFit(db, { id: fit.id, authorUserId: ALICE.userId, title: "Public words", content: sampleFit("2000"), evaluation: good });
  assert.deepEqual(await listRevisions(db, fit.id), []);
  await publish(fit, ALICE);
  assert.deepEqual((await listRevisions(db, fit.id)).map((each) => [each.revision, each.note]), [[1, null]]);
  await unlist(fit, ALICE);
  await updateFit(db, { id: fit.id, authorUserId: ALICE.userId, title: "Private again" });
  assert.equal((await listRevisions(db, fit.id)).length, 1, "only what was public is kept");
});

test("followers are told when a link-only fit is first published, and no longer once it leaves the lists", async () => {
  const fit = await draft(ALICE);
  await setFollow(db, { follower: BOB, followeeUserId: ALICE.userId, following: true });
  await unlist(fit, ALICE);
  assert.deepEqual(await kinds(BOB), []);
  await publish(fit, ALICE);
  const comment = await say(fit, BOB, "nice");
  await say(fit, CAROL, "agreed", comment.id);
  assert.deepEqual(await kinds(BOB), ["follow_fit", "reply"]);

  await unlist(fit, ALICE);
  assert.deepEqual(await kinds(BOB), ["reply"], "the reply was to someone already on its page");
  assert.deepEqual(await kinds(ALICE), ["comment", "comment"]);
  // Even a row left behind isn't shown: it would hand a follower the address.
  await db.query("INSERT INTO notifications (user_id, kind, fit_id, actor_user_id) VALUES ($1, 'follow_fit', $2, $3)", [BOB.userId, fit.id, ALICE.userId]);
  assert.deepEqual(await kinds(BOB), ["reply"]);
  assert.equal(await countUnread(db, BOB.userId), 1);
  await db.query("DELETE FROM notifications WHERE kind = 'follow_fit'");

  await publish(fit, ALICE);
  assert.deepEqual(await kinds(BOB), ["reply"], "listed before, so it isn't news");
});

test("a hidden fit is restored to what it was: moderators can't list a link-only fit by accident", async () => {
  const quiet = await unlisted(ALICE);
  const open = await published(ALICE);
  const statuses = async () => [await statusOf(quiet), await statusOf(open)];
  const hide = async (hidden) => assert.deepEqual([await setFitHidden(db, quiet.id, hidden), await setFitHidden(db, open.id, hidden)], [true, true]);
  await hide(true);
  assert.deepEqual(await statuses(), ["hidden", "hidden"]);
  assert.equal(await getFit(db, quiet.id, { viewer: BOB }), null, "the link stops working");
  await hide(false);
  assert.deepEqual(await statuses(), ["unlisted", "published"]);

  assert.deepEqual(await hidePilotContent(db, ALICE.userId), { fits: 2, comments: 0, reports: 0 });
  // A server still running the code from before link-only fits restores to 'published': refused for this one.
  const before12 = (fit) => db.query("UPDATE fits SET status = 'published' WHERE id = $1 AND status = 'hidden'", [fit.id]);
  await assert.rejects(before12(quiet), /fits_hidden_from_check/);
  await before12(open);
  assert.deepEqual(await statuses(), ["hidden", "published"]);
  await setFitHidden(db, quiet.id, false);
  assert.deepEqual(await statuses(), ["unlisted", "published"]);
});

test("a copy of a link-only fit names it to its author and moderators only", async () => {
  const source = await unlisted(ALICE, { title: TITLE });
  const copy = await published(BOB, { forkedFrom: source.id });
  const credit = async (viewer) => (await getForkInfo(db, copy.id, viewer)).credit;
  for (const viewer of [ANONYMOUS, BOB, CAROL]) assert.deepEqual(await credit(viewer), { state: "unseen" });
  for (const viewer of [ALICE, ADMIN]) assert.equal((await credit(viewer)).title, TITLE);
  assert.equal((await getForkInfo(db, source.id, ANONYMOUS)).copies, 1);
});

test("link-only fits are checked on a new build like published ones, after them; drafts and hidden fits aren't", async () => {
  const quiet = await unlisted(ALICE);
  const open = await published(ALICE);
  await draft(ALICE);
  await setFitHidden(db, (await unlisted(ALICE)).id, true);
  assert.deepEqual((await fitsNeedingEvaluation(db, SHA2)).map((each) => each.id), [open.id, quiet.id]);
});

// --- migration ------------------------------------------------------------------------------------

// Schema 11 as production has it: the two CHECKs the table was created with, under the names Postgres gave them.
async function rewindToSchema11(target) {
  await target.exec(`
    DELETE FROM schema_version WHERE version >= 12;
    ALTER TABLE fits DROP CONSTRAINT fits_status_check, DROP CONSTRAINT fits_published_at_check, DROP CONSTRAINT fits_hidden_from_check, DROP COLUMN hidden_from;
    ALTER TABLE fits ADD CHECK (status IN ('draft', 'published', 'hidden')), ADD CHECK (status = 'draft' OR published_at IS NOT NULL);
  `);
}

test("a schema 11 database keeps its fits and takes link-only ones; applying the schema again changes nothing", async () => {
  const target = await PGlite.create();
  await applySchema(target);
  await rewindToSchema11(target);
  const checks = async () => (await target.query("SELECT conname FROM pg_constraint WHERE conrelid = 'fits'::regclass AND contype = 'c' ORDER BY conname")).rows.map((row) => row.conname);
  assert.ok((await checks()).includes("fits_check") && (await checks()).includes("fits_status_check"), "the names the migration replaces");
  await target.exec(`
    INSERT INTO pilots (user_id, name) VALUES ('user_alice', 'ALICE');
    INSERT INTO fits (id, author_user_id, title, hull_item, fit, created_build_sha, status, published_at)
      VALUES ('aaaaaaaaaa', 'user_alice', 'Draft', '1000', '{}', 'sha', 'draft', NULL),
             ('bbbbbbbbbb', 'user_alice', 'Open', '1000', '{}', 'sha', 'published', now()),
             ('cccccccccc', 'user_alice', 'Hidden', '1000', '{}', 'sha', 'hidden', now());
  `);
  const statuses = async () => (await target.query("SELECT status FROM fits ORDER BY id")).rows.map((row) => row.status);

  await applySchema(target);
  assert.deepEqual(await statuses(), ["draft", "published", "hidden"]);
  assert.ok(!(await checks()).includes("fits_check"));
  assert.equal(await setFitHidden(target, "cccccccccc", false), true, "a fit hidden before the migration was published");
  await target.exec("UPDATE fits SET status = 'unlisted' WHERE id = 'aaaaaaaaaa'");
  assert.deepEqual(await statuses(), ["unlisted", "published", "published"]);
  await assert.rejects(target.exec("UPDATE fits SET status = 'secret' WHERE id = 'bbbbbbbbbb'"), /fits_status_check/);
  await assert.rejects(target.exec("UPDATE fits SET status = 'published' WHERE id = 'aaaaaaaaaa'"), /fits_published_at_check/);

  const before = await checks();
  await applySchema(target);
  assert.deepEqual(await checks(), before);
  assert.deepEqual(await statuses(), ["unlisted", "published", "published"]);
  await target.close();
});
