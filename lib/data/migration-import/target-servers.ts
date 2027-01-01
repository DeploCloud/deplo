import "server-only";

import { requireActiveTeamId } from "../../membership";
import {
  isValidExposePort,
  MAX_PORT,
  MIN_USER_PORT,
} from "../../databases/ports";
import { canHostWorkloads, listServersForTeam } from "../servers/roster";
import { withoutRefused } from "../hosting/userns";
import { capsServerChoice } from "../team-lifecycle/ceiling";
import type { Report } from "./run-report";
import { reportText } from "../../migration/report-text";

/** Where an import may land: the team's servers that run Apps. */
async function importTargets(teamId: string) {
  return (await listServersForTeam(teamId)).filter(canHostWorkloads);
}

export interface ServerChoice {
  from: string;
  to: string;
}

export async function resolveServers(
  teamId: string,
  choices: ServerChoice[],
  report: Report,
  projectName: string,
): Promise<Map<string, string | undefined>> {
  const deploPicks = await capsServerChoice(teamId);
  const usable = new Set(
    deploPicks ? [] : (await importTargets(teamId)).map((s) => s.id),
  );
  const out = new Map<string, string | undefined>();
  for (const { from, to } of choices) {
    if (usable.has(to)) out.set(from, to);
    else
      await report.add({
        path: projectName,
        sourceKind: "server",
        sourceName: from || "{panel}",
        outcome: "manual",
        message: reportText(
          deploPicks ? "target.chosenForYou" : "target.notAllowed",
          { what: "host" },
        ),
      });
  }
  return out;
}

export interface ServicePlacement {
  serviceId: string;
  serverId: string;
  buildServerId?: string | null;
  exposedPort?: number | null;
}

interface ResolvedPlacement {
  serverId?: string;
  buildServerId: string | null;
  exposedPort?: number | null;
}

export async function resolvePlacements(
  teamId: string,
  placements: ServicePlacement[],
  report: Report,
  projectName: string,
): Promise<Map<string, ResolvedPlacement>> {
  const out = new Map<string, ResolvedPlacement>();
  if (placements.length === 0) return out;

  const deploPicks = await capsServerChoice(teamId);
  const servers = deploPicks ? [] : await listServersForTeam(teamId);
  const canRun = new Set(
    deploPicks ? [] : (await importTargets(teamId)).map((s) => s.id),
  );
  const canBuild = new Set(
    (await withoutRefused(servers))
      .filter((s) => !s.storageOnly && !s.importOnly)
      .map((s) => s.id),
  );

  for (const p of placements) {
    if (!canRun.has(p.serverId)) {
      await report.add({
        path: projectName,
        sourceKind: "server",
        sourceName: p.serviceId,
        outcome: "manual",
        message: reportText(
          deploPicks ? "target.chosenForYou" : "target.notAllowed",
          { what: "app" },
        ),
      });
      if (!deploPicks) continue;
    }
    let buildServerId: string | null = null;
    if (p.buildServerId) {
      if (canBuild.has(p.buildServerId)) buildServerId = p.buildServerId;
      else
        await report.add({
          path: projectName,
          sourceKind: "server",
          sourceName: p.serviceId,
          outcome: "manual",
          message: reportText(
            deploPicks ? "target.chosenForYou" : "target.noBuild",
            { what: "build" },
          ),
        });
    }
    let exposedPort = p.exposedPort;
    if (typeof exposedPort === "number" && !isValidExposePort(exposedPort)) {
      await report.add({
        path: projectName,
        sourceKind: "server",
        sourceName: p.serviceId,
        outcome: "manual",
        message: reportText("target.badPort", {
          port: exposedPort,
          min: MIN_USER_PORT,
          max: MAX_PORT,
        }),
      });
      exposedPort = undefined;
    }
    out.set(p.serviceId, {
      serverId: deploPicks ? undefined : p.serverId,
      buildServerId,
      exposedPort,
    });
  }
  return out;
}

export async function landingServerId(
  given: string | undefined,
): Promise<string> {
  if (given) return given;
  const teamId = await requireActiveTeamId();
  return (await importTargets(teamId))[0]?.id ?? "";
}
