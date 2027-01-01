import { authorizeComposeTraefik } from "./traefik-labels";
import { isHostingProfile } from "../hosting/profile";
import { loadComposeDoc } from "../../deploy/compose-lint/document";
import { composeTakesTenantNetwork } from "../../deploy/compose-lint/networks";
import "server-only";

import { and, eq, sql } from "drizzle-orm";

import { getDb } from "../../db/client";
import {
  apps as appsTable,
  appTraefikLabels,
  appPorts as appPortsTable,
} from "../../db/schema/control-plane/apps";
import { actorName, getCurrentUser } from "../../auth/current-user";
import { nowIso } from "../../ids";
import { canHostWorkloads, listServersForTeam } from "../servers/roster";
import { assertServerAccessibleTx } from "../servers/team-access";
import { hostPortClaimed } from "../servers/host-ports";
import { appAddresses } from "../ip-pool/binding";
import {
  CLASH_SUBJECT,
  assertNoNameClash,
  withNetworkLock,
} from "../name-clash";
import { composeNamesOnNetwork } from "../../deploy/compose-stack/compose-read";
import { stackName } from "../../deploy/deploy-key";
import { sameRepoName } from "../../deploy/git-webhook";
import { wildcardEmbeddedIp, rehostWildcard } from "../../deploy/domains";
import { serverWildcardIp } from "../servers/addresses";
import { stopPreviewsForServerChange } from "../../deploy/preview-lifecycle/close";
import { startDeployment } from "../../deploy/build/deploy-start";
import { appOwnVolumeNames } from "../backups/project-descriptor";
import { teardownOrQueue } from "../teardown-queue";
import { dropAppWebhook, syncAppWebhook } from "../git/connections";
import { loadAppGraph, loadDomainsForApp } from "../app-graph-load";
import { renameRehosted } from "../domains/rehost";
import { repointRedirects } from "../domains/www-pairing";
import { assertNotMigrating } from "../migration-guard";
import {
  assertNotStoreManaged,
  assertNotStoreUpdating,
} from "../app-store/guard";
import { hasPendingLock } from "../keyed-mutex";
import { assertQuotaServer } from "../quotas/placement";
import { requireAppCapability } from "../node-access";
import { tellStateChanged } from "../../notify/dispatch";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import {
  assertComposeGiven,
  assertComposeSavable,
  assertGitRepo,
  assertImageRef,
  scopeRepoCredentials,
} from "./source-guards";
import type { App, DeploySource } from "../../types/app";
import type { Server } from "../../types/server";
import type { GitRepo } from "../../types/build";
import { messageOf } from "../../utils";
import { translateError, userError } from "../../i18n/user-error";
import { assertServerChoiceAllowed } from "../team-lifecycle/ceiling";

interface UpdateSourceInput {
  source: DeploySource;
  repo: GitRepo | null;
  dockerImage: string | null;
  serverId?: string;

  compose?: string | null;
}

export async function updateAppSource(
  id: string,
  input: UpdateSourceInput,
): Promise<void> {
  assertGitRepo(input.source, input.repo);
  return writeAppSource(id, input);
}

/** Moves an app to another server and redeploys it there, keeping its source. */
export async function moveAppToServer(
  id: string,
  serverId: string,
): Promise<void> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  const app = await loadAppGraph(id);
  if (!app || app.teamId !== membership.teamId)
    throw userError("apps.notFound");
  if (app.serverId === serverId) return;
  await writeAppSource(
    id,
    {
      source: app.source,
      repo: app.repo,
      dockerImage: app.dockerImage,
      serverId,
    },
    { deploy: app.source !== "upload" || app.upload != null },
  );
}

interface SourceMove {
  deploy: boolean;
  /** Why Deplo moved it, for Activity. */
  why?: string;
  /** Deplo's own move: its deploy copies the App even while the team is suspended. */
  pastSuspension?: boolean;
}

/** Who writes, with every gate already answered: built by the gated door, or by Deplo for its own moves. */
interface SourceWriter {
  teamId: string;
  user: { id: string | null; name: string };
  servers: Server[];
  repo: GitRepo | null;
  editReach: string[];
  traefikLabelsBy: string | null;
}

/** The gated door: every write a person asks for passes here, and nothing here can switch a gate off. */
async function writeAppSource(
  id: string,
  input: UpdateSourceInput,
  move?: { deploy: boolean },
): Promise<void> {
  await applyAppSource(id, input, await sourceWriter(id, input, move), move);
}

/** The person's gates for one write, read while their request lasts: a move may apply it later. */
async function sourceWriter(
  id: string,
  input: UpdateSourceInput,
  move?: { deploy: boolean },
): Promise<SourceWriter> {
  const { membership } = await requireAppCapability(id, "configure_apps");
  // A move keeps the source it has.
  if (!move) await assertNotStoreManaged(id);
  const teamId = membership.teamId;
  const [row] = await getDb()
    .select({ serverId: appsTable.serverId, slug: appsTable.slug })
    .from(appsTable)
    .where(eq(appsTable.id, id))
    .limit(1);
  if (row && input.serverId && row.serverId !== input.serverId)
    await assertServerChoiceAllowed(teamId);
  const serverId = input.serverId ?? row?.serverId;
  assertImageRef(input.source, input.dockerImage);
  const editReach = await assertComposeSavable(
    input.compose,
    serverId ? { id, teamId, serverId } : undefined,
  );
  const traefikLabelsBy = await authorizeComposeTraefik(
    input.compose,
    row?.slug,
  );
  const servers = await listServersForTeam(teamId);
  return {
    teamId,
    // An extension acting alone has nobody on the request.
    user: (await getCurrentUser()) ?? { id: null, name: await actorName() },
    servers,
    // A move re-writes the stored repo, already scoped when it was saved.
    repo: move ? input.repo : await scopeRepoCredentials(input.repo, teamId),
    editReach,
    traefikLabelsBy,
  };
}

// Ungated: the caller holds the gate, or is Deplo itself. No resolver reaches this but through writeAppSource.
async function applyAppSource(
  id: string,
  input: UpdateSourceInput,
  who: SourceWriter,
  move?: SourceMove,
): Promise<void> {
  const membership = { teamId: who.teamId };
  const { user, repo, editReach, traefikLabelsBy, servers } = who;
  const serversById = new Map(servers.map((s) => [s.id, s] as const));

  const [current] = await getDb()
    .select({
      name: appsTable.name,
      serverId: appsTable.serverId,
      previewServerId: appsTable.previewServerId,
      environmentId: appsTable.environmentId,
      compose: appsTable.compose,
      slug: appsTable.slug,
      migrateFromServerId: appsTable.migrateFromServerId,
      dataCopyError: appsTable.dataCopyError,
    })
    .from(appsTable)
    .where(and(eq(appsTable.id, id), eq(appsTable.teamId, membership.teamId)))
    .limit(1);
  const moving = Boolean(
    current && input.serverId && input.serverId !== current.serverId,
  );
  if (current && moving) {
    if (current.dataCopyError && !current.migrateFromServerId)
      throw userError("apps.source.dataNotCopied", { app: current.name });
    // A build, a copy or a restore holds it: moving now would tear down what that work still reads.
    if (hasPendingLock(`app-lifecycle:${id}`))
      throw userError("apps.source.moveWhileBusy", { app: current.name });
    const target = serversById.get(input.serverId!);
    // A server being removed must let its Apps go, room or not.
    if (target && !move?.pastSuspension)
      await assertQuotaServer(membership.teamId, target);
    if (input.source !== "compose") {
      const claimed = await getDb()
        .select({
          published: appPortsTable.published,
          protocol: appPortsTable.protocol,
        })
        .from(appPortsTable)
        .where(eq(appPortsTable.appId, id));
      const [address = null] = await appAddresses({
        id,
        teamId: membership.teamId,
        serverId: input.serverId!,
      });
      for (const { published, protocol } of claimed)
        if (
          await hostPortClaimed(
            input.serverId!,
            published,
            { appId: id },
            undefined,
            { address, protocol: protocol === "udp" ? "udp" : "tcp" },
          )
        )
          throw userError("apps.source.portTaken", {
            port: published,
            server:
              serversById.get(input.serverId!)?.name ??
              ((locale) => translateError(locale, "apps.source.thatServer")),
          });
    }
  }

  // A preview's teardown resolves the host from the app row: once it names the new machine, the old stacks are unreachable.
  if (current && moving && !current.previewServerId) {
    await stopPreviewsForServerChange(id, input.serverId!);
  }
  const after: {
    moved: boolean;
    stray: App | null;
    strayServerId: string | null;
    renamed: [from: string, to: string][];
  } = { moved: false, stray: null, strayServerId: null, renamed: [] };
  const before: { repo: GitRepo | null } = { repo: null };

  // Read before the transaction: the lookup may ask DNS or the agent, and must not hold a connection open.
  const ipOf = new Map<string, string | null>();
  for (const sid of new Set([current?.serverId, input.serverId]))
    if (sid) ipOf.set(sid, await serverWildcardIp(serversById.get(sid)));

  // Service names live inside a compose file with no unique constraint under them, so check and write share one lock.
  await withNetworkLock(
    {
      teamId: membership.teamId,
      environmentId: current?.environmentId ?? null,
    },
    async () => {
      if (current && (input.compose != null || input.serverId != null)) {
        const compose = input.compose ?? current.compose ?? "";
        // A standard Deplo refuses the name only as it is written: an App that has it already can still move.
        const taken =
          (compose !== current.compose || (await isHostingProfile())) &&
          composeTakesTenantNetwork(
            loadComposeDoc(compose),
            stackName(current.slug),
          );
        if (taken) throw userError("deploy.network.tenantName", { key: taken });
        await assertNoNameClash({
          to: {
            teamId: membership.teamId,
            environmentId: current.environmentId,
            serverId: input.serverId ?? current.serverId,
          },
          claims: compose.trim()
            ? composeNamesOnNetwork(compose)
            : [stackName(current.slug)],
          exceptId: id,
          subject: CLASH_SUBJECT.app,
        });
      }
      await getDb().transaction(async (tx) => {
        const p = await loadAppGraph(id, tx);
        if (!p || p.teamId !== membership.teamId)
          throw userError("apps.notFound");
        if (!move) assertComposeGiven(input.source, input.compose ?? p.compose);
        before.repo = p.repo;
        const oldIp = ipOf.get(p.serverId) ?? null;
        const oldServerId = p.serverId;
        let serverId = p.serverId;
        if (input.serverId) {
          const picked = serversById.get(input.serverId);
          if (!picked) throw userError("apps.server.notFound");

          if (!canHostWorkloads(picked))
            throw userError(
              picked.importOnly
                ? "apps.server.migrationSource"
                : picked.storageOnly
                  ? "apps.server.backupsOnly"
                  : "apps.server.buildsOnly",
            );
          serverId = input.serverId;
        }
        const isMove = serverId !== oldServerId;
        // Re-read under the server row lock: a revoke that landed after the roster read must win.
        if (isMove)
          await assertServerAccessibleTx(tx, serverId, membership.teamId);

        const pending = p.migrateFromServerId ?? null;
        let migrateFromServerId = pending;
        if (isMove) {
          migrateFromServerId =
            serverId === pending ? null : (pending ?? oldServerId);
          if (pending) {
            after.stray = p;
            after.strayServerId = oldServerId;
          }
        }
        after.moved = isMove;

        const newIp = ipOf.get(serverId) ?? null;

        // A name carrying the old IP, generated or typed, answers only from the old machine: the move takes it along.
        if (newIp && newIp !== oldIp) {
          const appDomains = await loadDomainsForApp(p.id, tx);
          for (const dom of appDomains) {
            if (wildcardEmbeddedIp(dom.name) !== oldIp) continue;
            const name = rehostWildcard(dom.name, newIp);
            if (await renameRehosted(dom.id, name, tx))
              after.renamed.push([dom.name, name]);
          }
        }

        const buildServerId =
          isMove && p.buildServerId === oldServerId
            ? serverId
            : (p.buildServerId ?? null);

        // Without the stack's labels the mark stays only for the App's own.
        const ownLabelsBy = sql`case when exists (
          select 1 from ${appTraefikLabels}
          where ${appTraefikLabels.appId} = ${appsTable.id}
        ) then ${appsTable.traefikLabelsBy} else null end`;
        await tx
          .update(appsTable)
          .set({
            serverId,
            buildServerId,
            migrateFromServerId,
            ...(isMove && pending ? { dataCopyError: "" } : {}),
            source: input.source,
            repoProvider: repo?.provider ?? null,
            repoUrl: repo?.url ?? null,
            repoRepo: repo?.repo ?? null,
            ...(repo?.provider === "github" &&
            sameRepoName(p.repo?.repo ?? null, repo.repo)
              ? {}
              : { repoGithubId: null }),
            repoBranch: repo?.branch ?? null,
            repoInstallationId: repo?.installationId ?? null,
            repoConnectionId: repo?.connectionId ?? null,
            repoTriggerType: repo?.triggerType ?? null,
            repoWatchPaths: repo?.watchPaths?.length
              ? repo.watchPaths.join("\n")
              : null,
            repoSubmodules: repo?.submodules ?? false,
            dockerImage: input.dockerImage,
            // Leaving a pasted stack for a repository or an upload: that YAML must not pass for the source's own.
            ...(input.compose == null &&
            input.source !== "compose" &&
            p.source === "compose"
              ? {
                  compose: null,
                  hostReachBy: null,
                  traefikLabelsBy: ownLabelsBy,
                }
              : {}),
            ...(input.compose != null
              ? {
                  compose: input.compose,
                  hostReachBy: editReach.length > 0 ? user.id : null,
                  traefikLabelsBy: traefikLabelsBy ?? ownLabelsBy,
                }
              : {}),
            pendingChangesAt: nowIso(),
            updatedAt: nowIso(),
          })
          .where(eq(appsTable.id, id));
      });
    },
  );
  if (after.moved) tellStateChanged(membership.teamId, id);
  await recordActivity(
    "app",
    move
      ? activityText("apps.moved", {
          app: current?.name ?? id,
          server:
            serversById.get(input.serverId!)?.name ?? input.serverId ?? "",
          why: move.why || "none",
        })
      : activityText("apps.sourceUpdated"),
    user.name,
    id,
    null,
    null,
    null,
    { serverChange: Boolean(move) && after.moved },
  );

  const movedOff =
    before.repo?.connectionId &&
    (before.repo.connectionId !== repo?.connectionId ||
      before.repo.repo !== repo?.repo);
  if (movedOff) await dropAppWebhook(before.repo).catch(() => {});
  await syncAppWebhook(repo).catch(() => {});

  if (after.stray && after.strayServerId)
    await teardownOrQueue({
      serverId: after.strayServerId,
      deployKey: after.stray.slug,
      projectLabel: after.stray.id,
      label: after.stray.name,
      teamId: membership.teamId,
      reclaimVolumes: appOwnVolumeNames(after.stray),
    }).catch(() => {});

  for (const [from, to] of after.renamed)
    await repointRedirects(id, from, to, membership.teamId, user.id);

  if (after.moved && (move ? move.deploy : input.source !== "upload")) {
    try {
      await startDeployment(id, {
        creator: user.name,
        commitMessage: "Move to a different server",
        pastSuspension: move?.pastSuspension,
      });
    } catch (e) {
      throw userError("apps.source.moveDeployFailed", { error: messageOf(e) });
    }
  }
}

/** An instance admin moving an App off a server being removed: it stays its team's, on a server the team can use. */
export async function relocateAppOffServer(
  id: string,
  serverId: string,
  user: { id: string; name: string },
  why: string,
): Promise<void> {
  const app = await loadAppGraph(id);
  if (!app) throw userError("apps.notFound");
  assertNotMigrating("app", app.name, app.migrationRunId);
  await assertNotStoreUpdating(app);
  await applyAppSource(
    id,
    {
      source: app.source,
      repo: app.repo,
      dockerImage: app.dockerImage,
      serverId,
    },
    {
      teamId: app.teamId,
      user,
      servers: await listServersForTeam(app.teamId),
      repo: app.repo,
      editReach: [],
      traefikLabelsBy: null,
    },
    {
      deploy: app.source !== "upload" || app.upload != null,
      why,
      pastSuspension: true,
    },
  );
}
