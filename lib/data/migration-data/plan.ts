import "server-only";

import { eq } from "drizzle-orm";

import { getDb } from "../../db/client";
import { migrationRunItems as itemsTable } from "../../db/schema/control-plane/migration";
import { sourceClient } from "../../migration/source";
import { withPanel } from "../../migration/map/source-platform";
import {
  pairHostMounts,
  pairVolumes,
} from "../../migration/map/volume-pairing";
import type { PairedHostMount } from "../../migration/map/volume-pairing";

import { sourceAgentReachable } from "../servers/agent-reach";
import {
  assertImportGate,
  credentialFor,
  type ConnectInput,
} from "../migration-import/gates";
import { ownRun } from "../migration-import/run-report";
import { migrationMachines } from "../migration-import/source-machines";

import {
  UNREACHABLE_SOURCE_AGENT,
  UNREACHABLE_SOURCE_HOST,
  UNREACHABLE_SOURCE_PANEL,
  bindNote,
  bindsCopyFreely,
  sharedPathNote,
  unfilledStackBinds,
} from "./copy-notes";
import { getServerById } from "../servers/roster";
import { hostPathOwners, pathsOverlap, runTwinFor } from "./host-path-clashes";
import { landedFor, runTargets } from "./landed-targets";
import { sourceServices } from "./source-services";
import { userError } from "../../i18n/user-error";

export interface DataMoveVolume {
  sourceVolume: string;
  targetVolume: string;
  mountPath: string;
  note: string | null;
}

export interface DataMoveService {
  path: string;
  sourceKind: string;
  sourceId: string;
  sourceName: string;
  projectName: string;
  environmentName: string;
  sourceServerId: string;
  targetKind: "app" | "database";
  targetId: string;
  targetName: string;
  targetServerId: string;
  running: boolean;
  sourceReachable: boolean;
  volumes: DataMoveVolume[];
  notes: string[];
}

export type UncopiedService = Pick<
  DataMoveService,
  | "path"
  | "sourceKind"
  | "sourceId"
  | "sourceName"
  | "targetKind"
  | "targetId"
  | "targetName"
>;

// What the run made that mounts storage but the plan does not name: the panel would not describe its source.
export async function servicesLeftOut(
  runId: string,
  teamId: string,
  planned: DataMoveService[],
): Promise<UncopiedService[]> {
  const seen = new Set(planned.map((d) => d.sourceId));
  const items = await getDb()
    .select({
      path: itemsTable.path,
      sourceKind: itemsTable.sourceKind,
      sourceId: itemsTable.sourceId,
      sourceName: itemsTable.sourceName,
      targetId: itemsTable.targetId,
    })
    .from(itemsTable)
    .where(eq(itemsTable.runId, runId));
  const out: UncopiedService[] = [];
  for (const [sourceId, target] of await runTargets(runId)) {
    if (seen.has(sourceId)) continue;
    const landed = await landedFor(teamId, target);
    if (!landed || landed.volumes.length + landed.hostMounts.length === 0)
      continue;
    const item = items.find(
      (i) => i.sourceId === sourceId && i.targetId === target.targetId,
    );
    if (item)
      out.push({
        ...target,
        path: item.path,
        sourceKind: item.sourceKind,
        sourceId,
        sourceName: item.sourceName,
        targetName: landed.targetName,
      });
  }
  return out;
}

/**
 * Every service THIS RUN imported whose data can still be moved. Scoped to the
 * run: the copy wipes its target before writing, so the pairing has to be a fact
 * the run recorded, never a name that happens to match.
 *
 * ponytail: one container list + one inspect per container, per service. A fleet
 * with hundreds wants the container list cached per HOST.
 */
export async function planMigrationDataMove(
  input: ConnectInput & { runId: string },
): Promise<DataMoveService[]> {
  const { teamId } = await assertImportGate();
  const c = await credentialFor(input);
  if (!(await ownRun(input.runId, teamId, c.baseUrl)))
    throw userError("migrations.runNotInTeam");

  const targets = await runTargets(input.runId);
  if (targets.size === 0) return [];

  const panel = sourceClient(c).displayName;
  const said = (text: string) => withPanel(text, panel);
  const panelData = sourceClient(c).dataExport;
  const machines = panelData ? [] : await migrationMachines(c, teamId);
  const out: DataMoveService[] = [];
  const answered = new Map<string, Promise<boolean>>();
  const agentAnswers = (serverId: string) => {
    let p = answered.get(serverId);
    if (!p) {
      p = sourceAgentReachable(serverId);
      answered.set(serverId, p);
    }
    return p;
  };

  const ownedBy = new Map<
    string,
    Promise<{ appId: string; name: string; path: string }[]>
  >();
  const ownersOn = (serverId: string | null) => {
    if (!serverId) return Promise.resolve([]);
    let p = ownedBy.get(serverId);
    if (!p) {
      p = hostPathOwners(serverId, "", teamId);
      ownedBy.set(serverId, p);
    }
    return p;
  };

  for (const svc of await sourceServices(c, targets.keys())) {
    const target = targets.get(svc.id);
    if (!target) continue;
    const landed = await landedFor(teamId, target);
    if (!landed) continue;

    const state = await sourceClient(c).serviceRuntime(svc);
    const paired = pairVolumes(state.volumes, landed.volumes, {
      singleData: landed.targetKind === "database",
    });
    const binds = pairHostMounts(state.hostMounts, landed.hostMounts);
    const sourceServer = machines.find(
      (m) => m.sourceId === svc.serverId,
    )?.deploServerId;
    const inPlace = (b: PairedHostMount) =>
      sourceServer === landed.targetServerId && b.sourcePath === b.targetPath;
    const owners = binds.length ? await ownersOn(landed.targetServerId) : [];
    const shared: string[] = [];
    for (const b of binds) {
      if (inPlace(b)) continue;
      const clash = owners.find(
        (o) =>
          o.appId !== landed.targetId && pathsOverlap(o.path, b.targetPath),
      );
      if (!clash) continue;
      shared.push(
        (await runTwinFor(c, input.runId, svc, clash.appId))
          ? `${b.targetPath} is shared with ${clash.name}, which mounts the same directory on {panel} - it is copied once, for both.`
          : sharedPathNote(clash, b.targetPath),
      );
    }
    const reachable = panelData
      ? await panelData
          .check(svc, [])
          .then((r) => r.reachable)
          .catch(() => false)
      : sourceServer
        ? await agentAnswers(sourceServer)
        : false;
    const hostsNothing =
      Boolean(panelData) ||
      (binds.length > 0 &&
        sourceServer != null &&
        Boolean((await getServerById(sourceServer))?.importOnly));
    const copiesFreely = bindsCopyFreely(binds, hostsNothing);

    out.push({
      path: `${svc.projectName} / ${svc.environmentName} / ${svc.name}`,
      sourceKind: svc.kind,
      sourceId: svc.id,
      sourceName: svc.name,
      projectName: svc.projectName,
      environmentName: svc.environmentName,
      sourceServerId: svc.serverId,
      targetKind: landed.targetKind,
      targetId: landed.targetId,
      targetName: landed.targetName,
      targetServerId: landed.targetServerId,
      running: state.running,
      sourceReachable: reachable,
      volumes: [
        ...paired.value,
        ...binds.map((b) => ({
          sourceVolume: b.sourcePath,
          targetVolume: b.targetPath,
          mountPath: b.mountPath,
          note: bindNote(b, inPlace(b), copiesFreely),
        })),
      ].map((v) => ({ ...v, note: v.note ? said(v.note) : null })),
      notes: [
        ...state.notes,
        ...paired.notes,
        ...paired.unclear,
        ...unfilledStackBinds(landed, binds),
        ...shared,
        ...(reachable
          ? []
          : [
              panelData
                ? UNREACHABLE_SOURCE_PANEL
                : sourceServer
                  ? UNREACHABLE_SOURCE_AGENT
                  : UNREACHABLE_SOURCE_HOST,
            ]),
      ].map(said),
    });
  }
  return out;
}
