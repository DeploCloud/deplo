import "server-only";

import { requireMembership } from "../../membership";
import { canHostWorkloads, listServersForTeam } from "../servers/roster";
import { namesOnNetwork, namesTakenOnNetwork } from "../name-clash";
import type { ActivityText } from "../../i18n/activity-text";
import { renameHostTokens } from "../../migration/map/env";
import { renameClashingServices } from "../../migration/map/compose-rename";
import { composeNamesOnNetwork } from "../../deploy/compose-stack/compose-read";
import { resolvePlacement } from "./placement";
import { withoutRefused } from "../hosting/userns";
import { placeQuotaWorkload } from "../quotas/placement";
import { type CreateAppInput } from "./new-app";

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

// Renames in the input itself, everywhere it names one of the services.
export async function renameClashes(
  input: CreateAppInput,
  at: { teamId: string; environmentId: string | null; serverId: string },
): Promise<ActivityText[]> {
  if (!input.compose) return [];
  const mine = new Set(
    composeNamesOnNetwork(input.compose).map((n) => n.toLowerCase()),
  );
  const taken = await namesTakenOnNetwork(at);
  const renamed = renameClashingServices(
    input.compose,
    new Set([...taken].filter((n) => mine.has(n))),
    null,
    taken,
  );
  if (renamed.renames.size === 0) return [];
  const moved = (svc: string): string =>
    renamed.renames.get(svc.toLowerCase()) ?? svc;
  input.compose = renamed.compose;
  if (input.composeService) input.composeService = moved(input.composeService);
  input.extraDomains = input.extraDomains?.map((d) => ({
    ...d,
    service: moved(d.service),
  }));
  if (input.env) renameHostTokens(input.env, renamed.renames);
  input.mounts = input.mounts?.map((m) => {
    const e = { key: "", value: m.content };
    renameHostTokens([e], renamed.renames);
    return { ...m, content: e.value };
  });
  return renamed.changes;
}
