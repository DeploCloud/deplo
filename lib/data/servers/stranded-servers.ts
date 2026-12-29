import "server-only";

import { requireInstanceAdmin } from "../../membership";
import { agentReach, reportedAgentVersion } from "../../version";
import type { DeploRead } from "../updates/deplo-github";
import { readReleaseDeclaration } from "../update-stops/declaration";
import { listAllServers } from "./roster";

export interface StrandedServer {
  id: string;
  name: string;
  version: string | null;
}

/** The agent floor a published Deplo declares, read off its tag. */
export async function targetAgentMin(
  version: string,
  read?: DeploRead,
): Promise<string | null> {
  return (await readReleaseDeclaration(version, read))?.agentMin ?? null;
}

/** Offline servers whose agent the new Deplo refuses: unusable until they come back and update. One only a reinstall brings back already is. */
export async function strandedByPanelUpdate(
  version: string,
  read?: DeploRead,
): Promise<StrandedServer[]> {
  await requireInstanceAdmin();
  const min = await targetAgentMin(version, read);
  if (!min) return [];
  return (await listAllServers())
    .filter(
      (s) =>
        !s.importOnly &&
        Boolean(s.agent?.certFingerprint) &&
        (s.status === "offline" || s.status === "error") &&
        agentReach(s, min) === "updatable",
    )
    .map((s) => ({ id: s.id, name: s.name, version: reportedAgentVersion(s) }));
}
