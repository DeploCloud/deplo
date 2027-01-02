import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { teams as teamsTable } from "../../db/schema/control-plane/identity";
import { actorName } from "../../auth/current-user";
import { requireInstanceAdmin } from "../../membership";
import { activityText } from "../../i18n/activity-text";
import { userError } from "../../i18n/user-error";
import { connectAgent } from "../../infra/agent-client/connect";
import type { AgentConnection } from "../../infra/agent-client/connection";
import { SMTP_BLOCK_CAPABILITY } from "../../infra/agent-client/hello-capabilities";
import { recordActivity } from "../activity";
import { teamNetworksOn, teamServerIds } from "../ip-pool/binding";
import { withKeyedLock } from "../keyed-mutex";
import { getServerById } from "../servers/roster";
import { isOriginProfile } from "./profile";

// DEP-284: port 25 out of a server with Origin is closed until staff open it for one team.
export async function teamSmtpOpen(teamId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ open: teamsTable.smtpOpen })
    .from(teamsTable)
    .where(eq(teamsTable.id, teamId));
  return row?.open ?? false;
}

export interface TeamSmtpChange {
  open: boolean;
  /** Names of the servers that did not take it now; each takes it at its next link, or the team's next deploy there. */
  notApplied: string[];
}

export async function setTeamSmtp(
  teamId: string,
  open: boolean,
): Promise<TeamSmtpChange> {
  await requireInstanceAdmin();
  return applyTeamSmtp(teamId, open, { actor: await actorName() });
}

/** Ungated, for Origin's engine too: the caller holds its own gate. */
export async function applyTeamSmtp(
  teamId: string,
  open: boolean,
  opts: { actor: string },
): Promise<TeamSmtpChange> {
  // Only a Deplo with Origin blocks port 25: elsewhere this would say it did something.
  if (!(await isOriginProfile())) throw userError("teams.smtpNotBlocked");
  const updated = await getDb()
    .update(teamsTable)
    .set({ smtpOpen: open })
    .where(eq(teamsTable.id, teamId))
    .returning({ id: teamsTable.id });
  if (updated.length === 0) throw userError("teams.notFound");
  const notApplied: string[] = [];
  for (const serverId of await teamServerIds(teamId)) {
    try {
      const conn = await connectAgent(serverId);
      try {
        const { capabilities } = await conn.hello();
        if (capabilities.includes(SMTP_BLOCK_CAPABILITY))
          await sendTeamSmtp(conn, teamId, serverId);
      } finally {
        conn.close();
      }
    } catch (e) {
      console.warn(`[deplo] port 25 for ${teamId} on ${serverId}:`, e);
      notApplied.push((await getServerById(serverId))?.name ?? serverId);
    }
  }
  await recordActivity(
    "instance",
    activityText(open ? "teams.smtpOpened" : "teams.smtpClosed"),
    opts.actor,
    null,
    teamId,
  );
  return { open, notApplied };
}

/** Sends the team's stored choice for all its networks there, and for one a deploy is about to create. */
export async function sendTeamSmtp(
  conn: AgentConnection,
  teamId: string,
  serverId: string,
  coming: string[] = [],
): Promise<void> {
  // Read inside the lock: a deploy that read "open" must not land after staff closed it.
  await withKeyedLock(`team-smtp:${serverId}:${teamId}`, async () => {
    const networks = await teamNetworksOn(teamId, serverId);
    await conn.applyTeamSmtp({
      teamId,
      open: await teamSmtpOpen(teamId),
      networks: [...new Set([...networks, ...coming])],
    });
  });
}
