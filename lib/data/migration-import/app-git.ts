import "server-only";

import { and, eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { gitConnections as gitTable } from "../../db/schema/control-plane/integrations";
import { providerFor } from "../../git/providers/registry";
import { requireActiveTeamId } from "../../membership";
import type { SourceGitConnection } from "../../migration/model";
import { blocker, type Note } from "../../migration/note";
import { connectGitProvider } from "../git/connections";
import { reason, reportText } from "../../migration/report-text";

// The connection here with the same account on the same server, else a new one with the source's token.
export async function landGitConnection(
  conn: SourceGitConnection,
  repo: string,
  notes: Note[],
  opts: { liveCopy?: boolean } = {},
): Promise<string | null> {
  if (!conn.token) {
    notes.push(
      blocker(reportText("git.tokenHidden", { repo, connection: conn.label })),
    );
    return null;
  }
  const teamId = await requireActiveTeamId();
  const [here] = await getDb()
    .select({ id: gitTable.id })
    .from(gitTable)
    .where(
      and(
        eq(gitTable.teamId, teamId),
        eq(gitTable.provider, conn.provider),
        eq(gitTable.baseUrl, conn.baseUrl),
        eq(gitTable.username, conn.username),
      ),
    )
    .limit(1);
  let id = here?.id ?? null;
  if (!id)
    try {
      id = (
        await connectGitProvider({
          provider: conn.provider,
          label: conn.label,
          baseUrl: conn.baseUrl,
          username: conn.username,
          token: conn.token,
          allowPrivateEndpoint: conn.allowPrivateEndpoint,
        })
      ).id;
    } catch (e) {
      notes.push(
        blocker(
          reportText("git.connectionRefused", {
            connection: conn.label,
            error: reason(e),
          }),
        ),
      );
      return null;
    }
  if (!opts.liveCopy)
    notes.push(
      providerFor(conn.provider).api
        ? reportText("git.webhookAdded", { repo, connection: conn.label })
        : reportText("git.webhookByHand", { repo }),
    );
  return id;
}
