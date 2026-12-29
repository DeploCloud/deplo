import "server-only";

import { requireCapability, requireTeamWide } from "../../membership";
import { authorOf, loadUserIdentities } from "../users/identity";
import { sanitizeTargets } from "../../types/env";
import type { EnvTarget } from "../../types/env";
import type { VarAuthor } from "../../types/identity";
import { loadVisibleToTeam } from "./visibility";
import { authorIds, shownValue, teamLookups } from "./display";

export interface SharedVarDTO {
  id: string;
  key: string;
  value: string;
  masked: boolean;
  type: "plain" | "secret";
  note: string | null;
  targets: EnvTarget[];
  teamWide: boolean;
  environmentIds: string[];
  projectIds: string[];
  appIds: string[];
  environments: { id: string; name: string; projectName: string }[];
  projects: { id: string; name: string; slug: string }[];
  apps: { id: string; name: string; slug: string; logo: string | null }[];
  createdBy: VarAuthor | null;
  updatedBy: VarAuthor | null;
  createdAt: string;
  updatedAt: string;
}

function present<T>(x: T | undefined): x is T {
  return Boolean(x);
}

export async function listSharedVars(): Promise<SharedVarDTO[]> {
  await requireTeamWide("shared variables");
  const { teamId } = await requireCapability("manage_env");
  const [vars, lookups] = await Promise.all([
    loadVisibleToTeam(teamId),
    teamLookups(teamId),
  ]);
  const authors = await loadUserIdentities(authorIds(vars));
  return vars
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((v) => {
      const { environmentIds, projectIds, appIds } = v;
      return {
        id: v.id,
        key: v.key,
        value: shownValue(v),
        masked: v.type === "secret",
        type: v.type,
        note: v.note,
        targets: sanitizeTargets(v.targets),
        teamWide: v.teamWide,
        environmentIds,
        projectIds,
        appIds,
        environments: environmentIds
          .map((id) => lookups.environments.get(id))
          .filter(present),
        projects: projectIds
          .map((id) => lookups.projects.get(id))
          .filter(present),
        apps: appIds.map((id) => lookups.apps.get(id)).filter(present),
        createdBy: authorOf(v.createdByUserId, authors),
        updatedBy: authorOf(v.updatedByUserId, authors),
        createdAt: v.createdAt,
        updatedAt: v.updatedAt,
      };
    });
}
