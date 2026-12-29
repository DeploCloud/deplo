import "server-only";

import { cache } from "@/lib/request-cache";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { actorName } from "../../auth/current-user";
import { currentExtension } from "../../auth/request-context";
import { getDb } from "../../db/client";
import { apps as appsTable } from "../../db/schema/control-plane/apps";
import { appPreviews as appPreviewsTable } from "../../db/schema/control-plane/deployments";
import { githubInstallation as githubInstallationTable } from "../../db/schema/control-plane/integrations";
import { closePreview } from "../../deploy/preview-lifecycle/close";
import { deployPreviewRow } from "../../deploy/preview-lifecycle/deploy";
import { refusalError } from "../../deploy/preview-lifecycle/fork-guard";
import { openOrSyncPreview } from "../../deploy/preview-lifecycle/open-sync";
import {
  previewSettings,
  type PreviewForkPolicy,
} from "../../deploy/preview-lifecycle/settings";
import {
  listOpenPullRequests,
  type GithubPullRequestSummary,
} from "../../github/pull-requests";
import { githubFullName } from "../../github/repo-id";
import type { AccessRequirement } from "../../git/provider-access";
import { nowIso } from "../../ids";
import { requireActiveTeamId } from "../../membership";
import { recordActivity } from "../activity";
import { activityText } from "../../i18n/activity-text";
import { loadAppGraph } from "../app-graph-load";
import { requireAppCapability, requireNodeCapability } from "../node-access";
import { userError } from "../../i18n/user-error";
import {
  type AppPreviewSettingsInput,
  writeAppPreviewSettings,
} from "./settings";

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

export async function ownedApp(appId: string) {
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

export async function setAppPreviewSettings(
  appId: string,
  input: AppPreviewSettingsInput,
): Promise<void> {
  await writeAppPreviewSettings(appId, input);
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
