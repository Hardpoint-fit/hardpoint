// Who can see a fit. `fits.status` is the one owner of that, and this file says what each value means:
//   draft      its author.
//   unlisted   anyone who has its address. No list, search, count, pilot page or notice to followers names it, so the
//              address is the only way in, and a fit's id is random (queries.ts generateFitId). Pages call it LINK ONLY.
//   published  everyone: it is listed, searched and counted.
//   hidden     its author, after a moderator took it down.
// A moderator can open any of them by its address.
//
// A query that lists fits for other people asks for `status = 'published'`; one that serves someone who already has
// the fit's id asks for sharedSql. So a place that forgets unlisted fits leaves them out rather than giving them away.
//
// Runs in the browser and, through the re-evaluation job, under plain `node`: it imports nothing and stays erasable
// TypeScript.
export type FitStatus = "draft" | "unlisted" | "published" | "hidden";

/** Whether people other than its author can open the fit, given its address. */
export function isShared(status: FitStatus | null): boolean {
  return status === "published" || status === "unlisted";
}

/** isShared in SQL, on a status column (`f.status`). */
export function sharedSql(column: string): string {
  return `${column} IN ('published', 'unlisted')`;
}

/** What pages call each status. */
export const STATUS_LABELS: Record<FitStatus, string> = { draft: "DRAFT", unlisted: "LINK ONLY", published: "PUBLISHED", hidden: "HIDDEN" };

/**
 * The SET lists that take a shared fit down and put it back. A hidden fit keeps in `hidden_from` that it was unlisted
 * (null: it was published), so putting it back never lists a fit its author had only shared by link.
 */
export const HIDE_SET = `status = 'hidden', hidden_from = NULLIF(status, 'published')`;
export const RESTORE_SET = `status = COALESCE(hidden_from, 'published'), hidden_from = NULL`;
