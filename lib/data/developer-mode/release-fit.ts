import "server-only";

import { sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import { DEPLO_REPO } from "../../version";
import { readDeploGithub, type DeploRead } from "../updates/deplo-github";
import { userError } from "../../i18n/user-error";

async function databaseLastMigration(): Promise<number> {
  const res = await getDb().execute<{ n: string | null }>(
    sql`select max(created_at)::text as n from drizzle.__drizzle_migrations`,
  );
  const rows = Array.isArray(res)
    ? res
    : ((res as { rows?: unknown[] }).rows ?? []);
  return Number((rows[0] as { n: string | null } | undefined)?.n ?? 0);
}

// Its own journal, off its tag or commit: what its boot would migrate to. Saved as that one number.
async function lastMigrationAt(
  ref: string,
  read: DeploRead,
): Promise<number | null> {
  try {
    const answer = await readDeploGithub(
      `https://raw.githubusercontent.com/${DEPLO_REPO}/${ref}/lib/db/migrations/meta/_journal.json`,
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

/** Why `ref`, a release's tag or a commit, cannot be installed: the database has a migration it does not know. */
export async function behindDatabase(
  ref: string,
  read: DeploRead,
  commit?: string,
): Promise<string | null> {
  const [db, theirs] = await Promise.all([
    databaseLastMigration(),
    lastMigrationAt(ref, read),
  ]);
  const what = {
    kind: commit ? "commit" : "release",
    product: "Deplo",
    ref: commit ?? ref,
  };
  if (theirs === null)
    return userError("instance.devBuild.databaseUnchecked", what).message;
  return db > theirs
    ? userError("instance.devBuild.databaseNewer", what).message
    : null;
}
