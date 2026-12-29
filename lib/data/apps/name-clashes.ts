import "server-only";

import { requireMembership } from "../../membership";
import { canHostWorkloads, listServersForTeam } from "../servers/roster";
import { namesOnNetwork } from "../name-clash";
import { renameClashingServices } from "../../migration/map/compose-rename";
import { composeNamesOnNetwork } from "../../deploy/compose-stack/compose-read";
import { resolvePlacement } from "./placement";
import { withoutRefused } from "../hosting/userns";
import { placeQuotaWorkload } from "../quotas/placement";
import { type CreateAppInput } from "./create";

export interface ComposeNameClash {
  name: string;
  owner: string;
  renamedTo: string;
}

export async function composeNameClashes(
  input: Pick<
    CreateAppInput,
    "compose" | "serverId" | "folderId" | "projectId" | "environmentId"
  >,
): Promise<ComposeNameClash[]> {
  const { teamId } = await requireMembership();
  const compose = input.compose?.trim();
  if (!compose) return [];
  const placement = await resolvePlacement(input, teamId);
  const deployable = (await listServersForTeam(teamId)).filter(
    canHostWorkloads,
  );
  const server =
    deployable.find((s) => s.id === input.serverId) ??
    (await placeQuotaWorkload(teamId, deployable)) ??
    (await withoutRefused(deployable))[0];
  if (!server) return [];
  const taken = await namesOnNetwork(
    { teamId, environmentId: placement.environmentId, serverId: server.id },
    "",
  );
  const mine = [
    ...new Set(composeNamesOnNetwork(compose).map((n) => n.toLowerCase())),
  ].filter((n) => taken.has(n));
  if (mine.length === 0) return [];
  const { renames } = renameClashingServices(
    compose,
    new Set(mine),
    null,
    new Set(taken.keys()),
  );
  return mine.map((name) => ({
    name,
    owner: taken.get(name)!,
    renamedTo: renames.get(name) ?? name,
  }));
}
