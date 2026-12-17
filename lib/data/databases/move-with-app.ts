import "server-only";

import { requireCapability } from "../../membership";
import { connectedAppIdsApart } from "../database-links";
import { environmentInTeam } from "../environments";
import { CLASH_SUBJECT, assertNoNameClash } from "../name-clash";
import { moveAppToEnvironment, moveAppToProject } from "../projects/placement";
import { moveDatabaseToEnvironment } from "./environment-move";
import { requireDatabase } from "./rows";
import { userError } from "../../i18n/user-error";

/** Moves a database together with the one app connected to it, so the connection never breaks. */
export async function moveDatabaseWithApp(
  id: string,
  environmentId: string | null,
): Promise<void> {
  const { teamId } = await requireCapability("configure_databases");
  const cur = await requireDatabase(id, teamId);
  if (environmentId && !(await environmentInTeam(environmentId, teamId)))
    throw userError("projects.environment.notFound");
  // Asked before the app moves: a name taken there would leave the two apart.
  await assertNoNameClash({
    to: { teamId, environmentId, serverId: cur.serverId },
    claims: [cur.host],
    exceptId: id,
    subject: CLASH_SUBJECT.database,
  });
  const [appId, ...others] = await connectedAppIdsApart(
    id,
    teamId,
    environmentId,
  );
  // The database follows its app; with more than one the move below says who it would leave behind.
  if (appId && others.length === 0)
    await (environmentId
      ? moveAppToEnvironment(appId, environmentId)
      : moveAppToProject(appId, null));
  await moveDatabaseToEnvironment(id, environmentId);
}
