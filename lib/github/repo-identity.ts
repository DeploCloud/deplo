import "server-only";

import { and, eq, inArray, isNull, or } from "drizzle-orm";

import { getDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import {
  githubApps as githubAppsTable,
  githubInstallation as githubInstallationTable,
} from "../db/schema/control-plane/integrations";
import { sameRepoName } from "../deploy/git-webhook";
import { publishAppChanged } from "../graphql/pubsub";
import { nowIso } from "../ids";

export interface NamedRepo {
  id?: number;
  full_name?: string;
}

const owner = (fullName: string | null) =>
  (fullName ?? "").split("/")[0]!.toLowerCase();

/** The apps of one repository: by GitHub's number once known, since a freed name can go to another repository. */
export const ofRepo = (repoId: number | undefined) =>
  repoId === undefined
    ? undefined
    : or(isNull(appsTable.repoGithubId), eq(appsTable.repoGithubId, repoId));

/**
 * Repositories as GitHub names them now: an App learns its repository's number, and follows it
 * through a rename or a move to another account its team has connected.
 */
export async function noteGithubRepos(
  installationId: string,
  named: NamedRepo[],
): Promise<void> {
  const repos = named.filter(
    (r): r is { id: number; full_name: string } =>
      typeof r.id === "number" && Boolean(r.full_name),
  );
  if (repos.length === 0) return;
  const db = getDb();
  const wired = await db
    .select({
      id: appsTable.id,
      repo: appsTable.repoRepo,
      githubId: appsTable.repoGithubId,
      installationId: appsTable.repoInstallationId,
    })
    .from(appsTable)
    .innerJoin(githubAppsTable, eq(githubAppsTable.teamId, appsTable.teamId))
    .innerJoin(
      githubInstallationTable,
      and(
        eq(githubInstallationTable.appId, githubAppsTable.id),
        eq(githubInstallationTable.id, installationId),
      ),
    )
    .where(
      and(
        eq(appsTable.source, "github"),
        or(
          inArray(
            appsTable.repoGithubId,
            repos.map((r) => r.id),
          ),
          and(
            isNull(appsTable.repoGithubId),
            eq(appsTable.repoInstallationId, installationId),
          ),
        ),
      ),
    );
  for (const app of wired) {
    const repo = repos.find((r) =>
      app.githubId === null
        ? sameRepoName(app.repo, r.full_name)
        : app.githubId === r.id,
    );
    if (!repo) continue;
    const renamed = !sameRepoName(app.repo, repo.full_name);
    if (app.githubId !== null && !renamed) continue;
    await db
      .update(appsTable)
      .set({
        repoGithubId: repo.id,
        ...(renamed
          ? {
              repoRepo: repo.full_name,
              repoUrl: `https://github.com/${repo.full_name}`,
              // Same owner: another of the team's GitHub Apps may see it too, and the one in use stays.
              ...(owner(app.repo) === owner(repo.full_name)
                ? {}
                : { repoInstallationId: installationId }),
              updatedAt: nowIso(),
            }
          : {}),
      })
      .where(
        and(
          eq(appsTable.id, app.id),
          // Its source may have been changed since the read.
          eq(appsTable.repoRepo, app.repo!),
        ),
      );
    if (renamed) publishAppChanged(app.id);
  }
}
