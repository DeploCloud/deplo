import "server-only";

import { cache } from "@/lib/request-cache";
import { and, asc, desc, eq, sql } from "drizzle-orm";

import { actorName } from "../../auth/current-user";
import { currentExtension } from "../../auth/request-context";
import { encryptSecret } from "../../crypto";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import { appPreviewEnvVars as appPreviewEnvVarsTable } from "../../db/schema/control-plane/env-vars";
import { githubInstallation as githubInstallationTable } from "../../db/schema/control-plane/integrations";
import {
  closePreview,
  destroyPreviewsForApp,
  stopPreviewsForServerChange,
} from "../../deploy/preview-lifecycle/close";
import { deployPreviewRow } from "../../deploy/preview-lifecycle/deploy";
import { refusalError } from "../../deploy/preview-lifecycle/fork-guard";
import { openOrSyncPreview } from "../../deploy/preview-lifecycle/open-sync";
import {
  forkPolicyOf,
  parseRequiredLabels,
  previewSettings,
  type PreviewForkPolicy,
} from "../../deploy/preview-lifecycle/settings";
import { isValidPreviewBaseDomain } from "../../deploy/domains";
import {
  listOpenPullRequests,
  type GithubPullRequestSummary,
} from "../../github/app";
import { githubFullName } from "../../github/repo-id";
import type { AccessRequirement } from "../../git/provider-access";
import { newId, nowIso } from "../../ids";
import { requireActiveTeamId } from "../../membership";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { loadAppGraph } from "../app-graph-load";
import { assertPreviewBaseNotAnotherTeams } from "../domains/hostname-claim";
import { canHostWorkloads, listServersForTeam } from "../servers/roster";
import { assertServerAccessibleTx } from "../servers/team-access";
import { assertServerChoiceAllowed } from "../team-lifecycle/ceiling";
import { requireAppCapability, requireNodeCapability } from "../node-access";
import { userError } from "../../i18n/user-error";

/** `offline`: its server stopped or was emptied; the next push or a redeploy places it again. */
type PreviewState =
  | "blocked"
  | "queued"
  | "building"
  | "active"
  | "error"
  | "idle"
  | "evicted"
  | "offline";

export interface AppPreviewDTO {
  id: string;
  // Filled by the pull requests page for the row's shield (ADR-0038).
  securityUpdates?: { count: number; exploited: number };
  appId: string;
  prNumber: number;
  title: string;
  author: string;
  pullRequestUrl: string;
  headBranch: string;
  baseBranch: string;
  headRepo: string;
  headSha: string;
  isFork: boolean;
  approved: boolean;
  approvedSha: string | null;
  status: PreviewState;
  url: string;
  host: string;
  closed: boolean;
  latestDeploymentId: string | null;
  createdAt: string;
  updatedAt: string;
}

type PreviewsUnavailable =
  "not-github" | "no-installation" | "app-needs-update" | "disabled";

export interface AppPreviewsView {
  appId: string;
  unavailable: PreviewsUnavailable | null;
  branch: string;
  githubSettingsUrl: string | null;
  githubMissingAccess: AccessRequirement[];
  enabled: boolean;
  baseDomain: string | null;
  maxActive: number;
  ttlDays: number;
  forkPolicy: PreviewForkPolicy;
  serverId: string | null;
  https: boolean;
  autoDeploy: boolean;
  port: number | null;
  buildDrafts: boolean;
  comment: boolean;
  requiredLabels: string[];
  previews: AppPreviewDTO[];
}

function toDTO(r: typeof appPreviewsTable.$inferSelect): AppPreviewDTO {
  return {
    id: r.id,
    appId: r.appId,
    prNumber: r.prNumber,
    title: r.prTitle,
    author: r.prAuthor,
    pullRequestUrl: r.prUrl,
    headBranch: r.headBranch,
    baseBranch: r.baseBranch,
    headRepo: r.headRepo,
    headSha: r.headSha,
    isFork: r.isFork,
    approved: r.isFork
      ? Boolean(r.approvedSha) && r.approvedSha === r.headSha
      : Boolean(r.approvedAt),
    approvedSha: r.approvedSha,
    status: (r.state === "closed" ? "idle" : r.status) as PreviewState,
    url: r.url,
    host: r.host,
    closed: r.state === "closed",
    latestDeploymentId: r.latestDeploymentId,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

async function ownedApp(appId: string) {
  const teamId = await requireActiveTeamId();
  const app = await loadAppGraph(appId);
  if (!app || app.teamId !== teamId) throw userError("apps.notFound");
  return app;
}

export const listAppPreviews = cache(
  async (appId: string): Promise<AppPreviewsView> => {
    await requireNodeCapability({ kind: "app", id: appId }, "manage_previews");
    const app = await ownedApp(appId);
    const settings = (await previewSettings(appId))!;

    let unavailable: PreviewsUnavailable | null = null;
    let githubSettingsUrl: string | null = null;
    let githubMissingAccess: AccessRequirement[] = [];
    if (app.source !== "github" || !app.repo) {
      unavailable = "not-github";
    } else if (!app.repo.installationId) {
      unavailable = "no-installation";
    } else {
      const ready = await githubAppPreviewReadiness(app.repo.installationId);
      githubSettingsUrl = ready.settingsUrl;
      githubMissingAccess = ready.missing;
      if (!ready.ready) unavailable = "app-needs-update";
      else if (!settings.enabled) unavailable = "disabled";
    }
    if (!unavailable && !settings.enabled) unavailable = "disabled";

    const rows = await getDb()
      .select()
      .from(appPreviewsTable)
      .where(eq(appPreviewsTable.appId, appId))
      .orderBy(
        asc(
          sql`case when ${appPreviewsTable.state} = 'open' then 0 else 1 end`,
        ),
        desc(appPreviewsTable.lastActivityAt),
      );
    return {
      appId,
      unavailable,
      branch: app.repo?.branch || "main",
      githubSettingsUrl,
      githubMissingAccess,
      enabled: settings.enabled,
      baseDomain: settings.baseDomain,
      maxActive: settings.maxActive,
      ttlDays: settings.ttlDays,
      forkPolicy: settings.forkPolicy,
      serverId: settings.serverId,
      https: settings.https,
      autoDeploy: settings.autoDeploy,
      port: settings.port,
      buildDrafts: settings.buildDrafts,
      comment: settings.comment,
      requiredLabels: settings.requiredLabels,
      previews: rows.map(toDTO),
    };
  },
);

async function githubAppPreviewReadiness(installationId: string): Promise<{
  ready: boolean;
  settingsUrl: string | null;
  missing: AccessRequirement[];
}> {
  const unknown = { ready: true, settingsUrl: null, missing: [] };
  const rows = await getDb()
    .select({ appId: githubInstallationTable.appId })
    .from(githubInstallationTable)
    .where(eq(githubInstallationTable.id, installationId))
    .limit(1);
  const appDbId = rows[0]?.appId;
  if (!appDbId) return unknown;
  const { readAppAccess } = await import("../../github/app");
  const access = await readAppAccess(appDbId);
  if (!access) return unknown;
  return {
    ready: access.previewReady,
    settingsUrl: access.settingsUrl,
    missing: [...access.missingCore, ...access.missingPreviews],
  };
}

export async function listOpenPullRequestsForApp(
  appId: string,
): Promise<GithubPullRequestSummary[]> {
  await requireNodeCapability({ kind: "app", id: appId }, "manage_previews");
  const app = await ownedApp(appId);
  const full = app.repo ? githubFullName(app.repo) : null;
  if (!full || !app.repo?.installationId) return [];
  return listOpenPullRequests(app.repo.installationId, full);
}

export async function deployPullRequest(
  appId: string,
  prNumber: number,
  seenSha?: string | null,
): Promise<AppPreviewDTO> {
  await requireAppCapability(appId, "manage_previews");
  const app = await ownedApp(appId);
  const actor = await actorName();
  const full = app.repo ? githubFullName(app.repo) : null;
  if (!full || !app.repo?.installationId) {
    throw userError("deployments.preview.noRepo");
  }
  const open = await listOpenPullRequests(app.repo.installationId, full);
  const pr = open.find((p) => p.number === prNumber);
  if (!pr)
    throw userError("deployments.preview.prNotOpen", {
      number: prNumber,
      repo: full,
    });
  if (pr.fromFork && seenSha && seenSha !== pr.headSha)
    throw userError("deployments.preview.moved");

  const res = await openOrSyncPreview(
    appId,
    {
      number: pr.number,
      title: pr.title,
      author: pr.authorLogin,
      url: pr.htmlUrl,
      headBranch: pr.headRef,
      headSha: pr.headSha,
      headRepo: pr.headRepo ?? "",
      headCloneUrl: pr.headCloneUrl ?? "",
      baseBranch: pr.baseRef,
      isFork: pr.fromFork,
    },
    { actor, approve: true, manual: true },
  );
  if (res.refusal) throw refusalError(res.refusal);
  const dto = await previewById(res.previewId!);
  await recordActivity(
    "deployment",
    activityText("previews.deployed", {
      app: app.name,
      pr: String(prNumber),
    }),
    actor,
    appId,
  );
  return dto;
}

export async function redeployPreview(
  previewId: string,
): Promise<AppPreviewDTO> {
  const p = await ownedPreview(previewId);
  await requireAppCapability(p.appId, "manage_previews");
  if (p.state === "closed") throw userError("deployments.preview.closed");
  // Per COMMIT for a fork: an approval three pushes ago is not an approval of this head.
  if (p.isFork ? p.approvedSha !== p.headSha : !p.approvedAt) {
    throw userError("deployments.preview.approveFork");
  }
  const actor = await actorName();
  await deployPreviewRow(previewId, { actor });
  return previewById(previewId);
}

/** `seenSha` is the commit the person looked at: a newer one was never read, so it is not approved. */
export async function approvePreview(
  previewId: string,
  seenSha?: string | null,
): Promise<AppPreviewDTO> {
  const p = await ownedPreview(previewId);
  const { userId } = await requireAppCapability(p.appId, "manage_previews");
  if (seenSha && seenSha !== p.headSha)
    throw userError("deployments.preview.moved");
  const actor = await actorName();
  const now = nowIso();
  const updated = await getDb()
    .update(appPreviewsTable)
    .set({
      approvedByUserId: userId,
      approvedByExtension: currentExtension(),
      approvedAt: now,
      approvedSha: p.headSha,
      updatedAt: now,
    })
    .where(
      and(
        eq(appPreviewsTable.id, previewId),
        eq(appPreviewsTable.appId, p.appId),
        eq(appPreviewsTable.headSha, p.headSha),
      ),
    )
    .returning({ id: appPreviewsTable.id });
  if (updated.length === 0) throw userError("deployments.preview.moved");
  await recordActivity(
    "deployment",
    activityText("previews.approved", {
      pr: String(p.prNumber),
      repo: p.headRepo || "fork",
      sha: p.headSha.slice(0, 7),
    }),
    actor,
    p.appId,
  );
  await deployPreviewRow(previewId, { actor });
  return previewById(previewId);
}

export async function destroyPreview(previewId: string): Promise<boolean> {
  const p = await ownedPreview(previewId);
  await requireAppCapability(p.appId, "manage_previews");
  return closePreview(previewId, "manual");
}

interface AppPreviewSettingsInput {
  enabled?: boolean;
  baseDomain?: string | null;
  maxActive?: number | null;
  ttlDays?: number | null;
  forkPolicy?: string | null;
  serverId?: string | null;
  https?: boolean;
  autoDeploy?: boolean;
  port?: number | null;
  buildDrafts?: boolean;
  comment?: boolean;
  requiredLabels?: string | null;
}

export async function setAppPreviewSettings(
  appId: string,
  input: AppPreviewSettingsInput,
): Promise<void> {
  await writeAppPreviewSettings(appId, input);
}

export async function writeAppPreviewSettings(
  appId: string,
  input: AppPreviewSettingsInput,
): Promise<void> {
  const { membership } = await requireAppCapability(appId, "manage_previews");
  const app = await loadAppGraph(appId);
  if (!app || app.teamId !== membership.teamId)
    throw userError("apps.notFound");
  const actor = await actorName();

  const patch: Partial<typeof appsTable.$inferInsert> = { updatedAt: nowIso() };
  if (input.enabled !== undefined) patch.previewEnabled = input.enabled;
  if (input.baseDomain !== undefined) {
    const clean = (input.baseDomain ?? "").trim().replace(/^\.+|\.+$/g, "");
    if (clean && !isValidPreviewBaseDomain(clean)) {
      throw userError("deployments.preview.baseDomainInvalid", {
        domain: clean,
      });
    }
    // A preview host never enters domains, so the cross-team guard there cannot see it. This is its twin.
    if (clean) await assertPreviewBaseNotAnotherTeams(clean, membership.teamId);
    patch.previewBaseDomain = clean || null;
  }
  if (input.maxActive !== undefined) {
    if (
      input.maxActive != null &&
      (input.maxActive < 1 || input.maxActive > 50)
    ) {
      throw userError("deployments.preview.limitRange");
    }
    patch.previewMaxActive = input.maxActive ?? null;
  }
  if (input.ttlDays !== undefined) {
    if (input.ttlDays != null && (input.ttlDays < 1 || input.ttlDays > 365)) {
      throw userError("deployments.preview.idleRange");
    }
    patch.previewTtlDays = input.ttlDays ?? null;
  }
  if (input.forkPolicy !== undefined) {
    patch.previewForkPolicy = input.forkPolicy
      ? forkPolicyOf(input.forkPolicy)
      : null;
  }
  if (input.https !== undefined) patch.previewHttps = Boolean(input.https);
  if (input.autoDeploy !== undefined) {
    patch.previewAutoDeploy = Boolean(input.autoDeploy);
  }
  if (input.buildDrafts !== undefined) {
    patch.previewBuildDrafts = Boolean(input.buildDrafts);
  }
  if (input.comment !== undefined)
    patch.previewComment = Boolean(input.comment);
  if (input.port !== undefined) {
    if (
      input.port != null &&
      input.port !== 0 &&
      (input.port < 1 || input.port > 65535)
    ) {
      throw userError("deployments.preview.portRange");
    }
    patch.previewPort = input.port ? input.port : null;
  }
  if (input.requiredLabels !== undefined) {
    const labels = parseRequiredLabels(input.requiredLabels);
    if (labels.length > 20) {
      throw userError("deployments.preview.labelsTooMany");
    }
    patch.previewRequiredLabels = labels.length ? labels.join("\n") : null;
  }
  // Last: it stops the running previews, so nothing after it may refuse the save.
  if (input.serverId !== undefined) {
    const wanted = (input.serverId ?? "").trim();
    if (wanted) {
      const usable = await listServersForTeam(membership.teamId);
      const picked = usable.find((s) => s.id === wanted);
      if (!picked) throw userError("deployments.preview.serverNotInTeam");
      if (!canHostWorkloads(picked))
        throw userError("deployments.preview.serverNoApps");
    }
    patch.previewServerId = wanted && wanted !== app.serverId ? wanted : null;
    const own = (await previewSettings(appId))?.serverId ?? null;
    const current = own ?? app.serverId;
    const next = patch.previewServerId ?? app.serverId;
    if (next !== current) {
      await assertServerChoiceAllowed(membership.teamId);
      await stopPreviewsForServerChange(appId, next);
    }
  }

  const rows = await getDb().transaction(async (tx) => {
    // The roster read above is not the gate: a revoke that landed since must win.
    if (patch.previewServerId)
      await assertServerAccessibleTx(
        tx,
        patch.previewServerId,
        membership.teamId,
      );
    return tx
      .update(appsTable)
      .set(patch)
      .where(
        and(eq(appsTable.id, appId), eq(appsTable.teamId, membership.teamId)),
      )
      .returning({ id: appsTable.id });
  });
  if (rows.length === 0) throw userError("apps.notFound");
  if (input.enabled === false) await destroyPreviewsForApp(appId);
  if (input.enabled !== undefined) {
    await recordActivity(
      "app",
      activityText(input.enabled ? "previews.enabled" : "previews.disabled", {
        app: app.name,
      }),
      actor,
      appId,
    );
  }
}

export interface PreviewEnvVarDTO {
  key: string;
  type: "plain" | "secret";
  updatedAt: string;
}

export const listPreviewEnvVars = cache(
  async (appId: string): Promise<PreviewEnvVarDTO[]> => {
    await requireNodeCapability({ kind: "app", id: appId }, "manage_env");
    await ownedApp(appId);
    const rows = await getDb()
      .select({
        key: appPreviewEnvVarsTable.key,
        type: appPreviewEnvVarsTable.type,
        updatedAt: appPreviewEnvVarsTable.updatedAt,
      })
      .from(appPreviewEnvVarsTable)
      .where(eq(appPreviewEnvVarsTable.appId, appId))
      .orderBy(asc(appPreviewEnvVarsTable.key));
    return rows.map((r) => ({
      ...r,
      type: r.type === "secret" ? "secret" : "plain",
    }));
  },
);

const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export async function setPreviewEnvVar(
  appId: string,
  key: string,
  value: string,
  type: "plain" | "secret" = "plain",
): Promise<void> {
  const { userId } = await requireAppCapability(appId, "manage_env");
  const app = await ownedApp(appId);
  const clean = key.trim();
  if (!ENV_KEY_RE.test(clean)) {
    throw userError("deployments.preview.variableNameInvalid", { key: clean });
  }
  const stored = await getDb()
    .select({ type: appPreviewEnvVarsTable.type })
    .from(appPreviewEnvVarsTable)
    .where(
      and(
        eq(appPreviewEnvVarsTable.appId, appId),
        eq(appPreviewEnvVarsTable.key, clean),
      ),
    )
    .limit(1);
  if (stored[0]?.type === "secret")
    throw userError("env.secretImmutable", { key: clean });
  const actor = await actorName();
  const now = nowIso();
  await getDb()
    .insert(appPreviewEnvVarsTable)
    .values({
      id: newId("penv"),
      appId,
      key: clean,
      valueEnc: encryptSecret(value),
      type,
      createdByUserId: userId,
      updatedByUserId: userId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [appPreviewEnvVarsTable.appId, appPreviewEnvVarsTable.key],
      set: {
        valueEnc: encryptSecret(value),
        type,
        updatedByUserId: userId,
        updatedAt: now,
      },
    });
  await recordActivity(
    "app",
    activityText("previews.overrideSet", { key: clean, app: app.name }),
    actor,
    appId,
  );
}

export async function deletePreviewEnvVar(
  appId: string,
  key: string,
): Promise<void> {
  await requireAppCapability(appId, "manage_env");
  const app = await ownedApp(appId);
  const actor = await actorName();
  const rows = await getDb()
    .delete(appPreviewEnvVarsTable)
    .where(
      and(
        eq(appPreviewEnvVarsTable.appId, appId),
        eq(appPreviewEnvVarsTable.key, key),
      ),
    )
    .returning({ key: appPreviewEnvVarsTable.key });
  if (rows.length === 0) throw userError("env.variableNotFound");
  await recordActivity(
    "app",
    activityText("previews.overrideRemoved", { key, app: app.name }),
    actor,
    appId,
  );
}

async function ownedPreview(
  previewId: string,
): Promise<typeof appPreviewsTable.$inferSelect> {
  const teamId = await requireActiveTeamId();
  const rows = await getDb()
    .select({ preview: appPreviewsTable })
    .from(appPreviewsTable)
    .innerJoin(appsTable, eq(appsTable.id, appPreviewsTable.appId))
    .where(
      and(eq(appPreviewsTable.id, previewId), eq(appsTable.teamId, teamId)),
    )
    .limit(1);
  const row = rows[0]?.preview;
  if (!row) throw userError("deployments.preview.notFound");
  return row;
}

async function previewById(previewId: string): Promise<AppPreviewDTO> {
  const rows = await getDb()
    .select()
    .from(appPreviewsTable)
    .where(eq(appPreviewsTable.id, previewId))
    .limit(1);
  if (!rows[0]) throw userError("deployments.preview.notFound");
  return toDTO(rows[0]);
}
