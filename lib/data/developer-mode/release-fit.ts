import "server-only";

import { sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { DEPLO_REPO } from "../../version";
import { readDeploGithub, type DeploRead } from "../deplo-github";

async function databaseLastMigration(): Promise<number> {
  const res = await getDb().execute<{ n: string | null }>(
    sql`select max(created_at)::text as n from drizzle.__drizzle_migrations`,
  );
  const rows = Array.isArray(res)
    ? res
    : ((res as { rows?: unknown[] }).rows ?? []);
  return Number((rows[0] as { n: string | null } | undefined)?.n ?? 0);
}

// The release's own journal, off its tag: what its boot would migrate to. Saved as that one number.
async function releaseLastMigration(
  tag: string,
  read: DeploRead,
): Promise<number | null> {
  try {
    const answer = await readDeploGithub(
      `https://raw.githubusercontent.com/${DEPLO_REPO}/${tag}/lib/db/migrations/meta/_journal.json`,
      read,
      {
        immutable: true,
        shrink: (j) => {
          const whens = (
            (j as { entries?: { when?: unknown }[] } | null)?.entries ?? []
          )
            .map((e) => Number(e.when))
            .filter(Number.isFinite);
          return whens.length ? Math.max(...whens) : null;
        },
      },
    );
    return answer.status === 200 ? answer.json : null;
  } catch {
    return null;
  }
}

/** Why a dev build cannot go back to `tag`: the database has a migration that release does not know. */
export async function releaseBehindDatabase(
  tag: string,
  read: DeploRead,
): Promise<string | null> {
  const [db, release] = await Promise.all([
    databaseLastMigration(),
    releaseLastMigration(tag, read),
  ]);
  if (release === null)
    return `Couldn't check that Deplo ${tag} works with this database.`;
  return db > release
    ? `This database was changed by a commit newer than Deplo ${tag}. Install a newer commit, or wait for the next release.`
    : null;
}
