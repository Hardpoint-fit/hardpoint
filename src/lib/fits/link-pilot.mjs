// Makes a game account sign in as an old pilot (accounts.ts), for someone whose fits are under an id from before
// the game moved its accounts. They sign in once first; the new account id is in the address of their profile.
// Confirm who they are before linking: a callsign is not proof.
//
//   node src/lib/fits/link-pilot.mjs <old pilot id> <new account id> [--yes]
//
// Without --yes it checks, shows both names and changes nothing. Needs DATABASE_URL.
import { fileURLToPath } from "node:url";
import { linkPilot } from "./accounts.ts";
import { dbFromPool } from "./pool-db.ts";

const USAGE = "usage: node src/lib/fits/link-pilot.mjs <old pilot id> <new account id> [--yes]";

/** Runs the command against a database and returns its exit code. `print` takes each line of output. */
export async function linkCommand(args, db, print) {
  const write = args.includes("--yes");
  const [pilotId, accountId, ...more] = args.filter((arg) => arg !== "--yes");
  if (!pilotId || !accountId || more.length > 0) {
    print(USAGE);
    return 1;
  }
  let names;
  try {
    names = await linkPilot(db, { pilotId, accountId, write });
  } catch (error) {
    print(`link-pilot: ${error instanceof Error ? error.message : error}`);
    return 1;
  }
  print(`old pilot:   ${names.pilotName} (${pilotId})`);
  print(`new account: ${names.accountName} (${accountId})`);
  print(
    write
      ? "Linked. Ask the pilot to sign out and sign in again: until then the site refuses what they write."
      : "Nothing was changed. If this is the same person, run it again with --yes.",
  );
  return 0;
}

async function main() {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is not set");
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    process.exitCode = await linkCommand(process.argv.slice(2), dbFromPool(pool), console.log);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((error) => {
    console.error("link-pilot failed:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
