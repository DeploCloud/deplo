import "server-only";

import { and, eq, lt, notExists, sql } from "drizzle-orm";

import { getDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import {
  gitConnections as gitConnectionsTable,
  githubApps as githubAppsTable,
} from "../db/schema/control-plane/integrations";
import {
  oauthClient,
  oauthConsent,
  session,
  verification,
} from "../db/schema/auth";
import { decryptSecretOrThrow } from "../crypto";
import { nowIso } from "../ids";
import { sweepRateLimits } from "../security";
import { probeCredential } from "../data/git/connections";
import { readAppAccess } from "../github/app";
import {
  grantedFromScopes,
  missingAccess,
  type AccessRequirement,
} from "../git/provider-access";
import { sweepDomainDns } from "../data/domains/dns-check";
import { sweepCloudflareCertificates } from "../data/domains/cloudflare-mode";
import { syncCertificatesEverywhere } from "../data/certificates/sync";
import { certificateExpiryAlerts } from "../data/certificates/expiry";
import { sweepGithubLimits } from "../github/limit";
import { sweepDeploGithub } from "../data/updates/deplo-github";
import {
  BACKGROUND_READ,
  getUpdateInfo,
  type UpdateInfo,
} from "../data/updates";
import { sweepUpdateLog } from "../data/updates/log";
import { sweepOldHistory } from "../data/history-retention";
import {
  finishOpenReleases,
  releaseOrphanAddresses,
} from "../data/ip-pool/orphans";
import { sweepIpAssignments } from "../data/ip-pool/pool";
import { sweepWorkloadTransfers } from "../data/workload-transfers";
import { sweepExtensionLog } from "../extensions/log-retention";
import { autoUpdatePlan, statusFromPlan } from "../data/updates/auto";
import { sweepFinishedMigrationMarks } from "../data/migration-import/run-report";
import { sweepOldMigrationRuns } from "../data/migration-import/run-retention";
import { autoLinkAllEnv } from "../data/databases/autolink";
import { sendUsageReport } from "../usage-report/send";
import { dispatchAlert, dispatchToTeams } from "./dispatch";
import { localized, type NotifyKey } from "./text";
import { teamsForInstanceAlerts } from "./server-teams";
import type { GitProviderId } from "../types/git";
import { instanceFrozen } from "../data/deplo-move/freeze";
import {
  acquireLease,
  leaseOwner,
  MAINTENANCE_SWEEP_LEASE,
  releaseLease,
} from "../scheduler/lease";
import { localizeErrorText } from "../i18n/error-match";

let sweeping: string | null = null;

export async function runMaintenanceSweep(): Promise<void> {
  if (await instanceFrozen()) return;
  // One owner per run: a second instance, or a tick that overlaps a slow one, finds it held.
  const owner = leaseOwner();
  if (!(await acquireLease(MAINTENANCE_SWEEP_LEASE, owner))) return;
  sweeping = owner;
  try {
    await sweepAll();
  } finally {
    if (sweeping === owner) sweeping = null;
    await releaseLease(MAINTENANCE_SWEEP_LEASE, owner);
  }
}

// On shutdown mid-sweep: left held, the lease would skip the next start's sweep.
export async function releaseMaintenanceLease(): Promise<void> {
  if (sweeping) await releaseLease(MAINTENANCE_SWEEP_LEASE, sweeping);
}

async function sweepAll(): Promise<void> {
  await settle("Deplo update", checkDeploUpdate);
  await settle("certificates", checkCustomCertificates);
  await settle("domain dns", sweepDomainDns);
  await settle("cloudflare certificates", sweepCloudflareCertificates);
  await settle("git tokens", checkGitConnections);
  await settle("github app access", checkGithubAppAccess);
  await settle("rate limits", sweepRateLimits);
  await settle("github limits", sweepGithubLimits);
  await settle("github reads", sweepDeploGithub);
  await settle("migration marks", sweepFinishedMigrationMarks);
  await settle("migration history", () => sweepOldMigrationRuns());
  await settle("database links", autoLinkAllEnv);
  await settle("oauth clients", sweepAbandonedOauthClients);
  await settle("expired challenges", sweepExpiredVerifications);
  await settle("expired sessions", sweepExpiredSessions);
  await settle("update log", () => sweepUpdateLog());
  await settle("old history", () => sweepOldHistory());
  await settle("freed addresses", releaseOrphanAddresses);
  await settle("releases cut short", finishOpenReleases);
  await settle("ip assignments", async () => void (await sweepIpAssignments()));
  await settle("team transfers", () => sweepWorkloadTransfers());
  await settle("extension log", () => sweepExtensionLog());
  await settle("usage report", async () => {
    await sendUsageReport();
  });
}

export async function sweepExpiredSessions(): Promise<void> {
  await getDb().delete(session).where(lt(session.expiresAt, new Date()));
}

async function sweepExpiredVerifications(): Promise<void> {
  await getDb()
    .delete(verification)
    .where(lt(verification.expiresAt, new Date()));
}

async function sweepAbandonedOauthClients(): Promise<void> {
  const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  await getDb()
    .delete(oauthClient)
    .where(
      and(
        lt(oauthClient.createdAt, cutoff),
        notExists(
          getDb()
            .select({ one: sql`1` })
            .from(oauthConsent)
            .where(eq(oauthConsent.clientId, oauthClient.clientId)),
        ),
      ),
    );
}

async function settle(what: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    console.warn(`[deplo] maintenance sweep (${what}) failed:`, e);
  }
}

/** Names what Update installs, which is an update stop when the newest release needs one first. */
export function deploUpdateAlert(info: UpdateInfo, installsItself = false) {
  const { securityFix: fix, next, current, stop } = info;
  // Sent even while a stop waits: the admin has something to fix before the flaw is gone.
  if (fix)
    return {
      key: "deplo_security_fix" as const,
      dedupe: { id: "deplo-security-fix", state: fix },
      ...localized((t) => ({
        title: t("updates.securityFix.title", {
          product: "Deplo",
          version: fix,
        }),
        body: t("updates.securityFix.body", { current }),
      })),
      path: "/settings/platform?tab=updates",
    };
  // The automatic updates announce what they install once it is in.
  if (!next || installsItself) return null;
  return {
    key: "deplo_update_available" as const,
    dedupe: { id: "deplo-update", state: next },
    ...localized((t) => ({
      title: t("updates.available.title", { product: "Deplo", version: next }),
      body:
        info.nextIsStop && stop
          ? stop.reason
          : t("updates.available.body", { current }),
    })),
    path: "/settings/platform?tab=updates",
  };
}

async function checkDeploUpdate(): Promise<void> {
  const info = await getUpdateInfo(BACKGROUND_READ);
  const auto = statusFromPlan(await autoUpdatePlan(info));
  const alert = deploUpdateAlert(info, auto.installsAt !== null);
  if (!alert) return;
  await dispatchToTeams(await teamsForInstanceAlerts(), alert);
}

async function checkCustomCertificates(): Promise<void> {
  await syncCertificatesEverywhere();
  const { teamIds, alerts } = await certificateExpiryAlerts();
  for (const alert of alerts) await dispatchToTeams(teamIds, alert);
}

async function checkGitConnections(): Promise<void> {
  const rows = await getDb().select().from(gitConnectionsTable);
  for (const row of rows) {
    let token: string | null = null;
    let patch: Awaited<ReturnType<typeof probeCredential>>;
    try {
      token = decryptSecretOrThrow(row.tokenEnc, "This git connection's token");
      patch = await probeCredential({
        provider: row.provider as GitProviderId,
        baseUrl: row.baseUrl,
        username: row.username,
        allowPrivate: row.allowPrivateEndpoint,
        token,
      });
    } catch (e) {
      // The host is down or slow, which says nothing about the token: its last answer stands.
      if (token !== null) continue;
      patch = {
        health: "failing",
        healthError: (e as Error).message,
        lastCheckedAt: nowIso(),
      };
    }
    await getDb()
      .update(gitConnectionsTable)
      .set(patch)
      .where(eq(gitConnectionsTable.id, row.id));

    raiseMissingAccess(
      row.teamId,
      `gitconn:${row.id}`,
      (t) => t("git.missing.connection", { label: row.label }),
      missingAccess(
        row.provider as GitProviderId,
        grantedFromScopes(
          row.provider as GitProviderId,
          patch.tokenScopes ?? row.tokenScopes,
        ),
      ),
    );

    const expiringSoon =
      patch.health === "ok" &&
      patch.tokenExpiresAt != null &&
      Date.parse(patch.tokenExpiresAt) - Date.now() <
        TOKEN_WARN_DAYS * 24 * 60 * 60 * 1000;
    if (patch.health !== "failing" && !expiringSoon) continue;

    dispatchAlert({
      teamId: row.teamId,
      key: "git_connection_failing",
      dedupe: {
        id: `gitconn:${row.id}`,
        state: patch.health === "failing" ? "failing" : "expiring",
      },
      ...localized((t, locale) =>
        patch.health === "failing"
          ? {
              title: t("git.failing.title", { label: row.label }),
              body: t("git.failing.body", {
                reason:
                  (patch.healthError &&
                    localizeErrorText(locale, patch.healthError)) ||
                  t("git.failing.reason"),
              }),
            }
          : {
              title: t("git.expiring.title", { label: row.label }),
              body: t("git.expiring.body", {
                date: (patch.tokenExpiresAt ?? "").slice(0, 10),
              }),
            },
      ),
      path: "/settings/git",
    });
  }
}

async function checkGithubAppAccess(): Promise<void> {
  const db = getDb();
  const apps = await db
    .select({
      id: githubAppsTable.id,
      teamId: githubAppsTable.teamId,
      name: githubAppsTable.name,
    })
    .from(githubAppsTable);
  if (apps.length === 0) return;
  const previewTeams = new Set(
    (
      await db
        .selectDistinct({ teamId: appsTable.teamId })
        .from(appsTable)
        .where(eq(appsTable.previewEnabled, true))
    ).map((r) => r.teamId),
  );
  for (const app of apps) {
    const access = await readAppAccess(app.id, "background");
    if (!access) continue;
    raiseMissingAccess(
      app.teamId,
      `ghapp:${app.id}`,
      (t) => t("git.missing.githubApp", { name: app.name }),
      [
        ...access.missingCore,
        ...(previewTeams.has(app.teamId) ? access.missingPreviews : []),
      ],
    );
  }
}

function raiseMissingAccess(
  teamId: string,
  dedupeId: string,
  title: (
    t: (key: NotifyKey, values?: Record<string, string>) => string,
  ) => string,
  missing: AccessRequirement[],
): void {
  if (missing.length === 0) return;
  dispatchAlert({
    teamId,
    key: "git_access_missing",
    dedupe: {
      id: dedupeId,
      state: missing
        .map((r) => r.key)
        .sort()
        .join(","),
    },
    ...localized((t, locale) => ({
      title: title(t),
      body: t("git.missing.body", {
        unlocks: missing
          .map((r) => localizeErrorText(locale, r.unlocks))
          .join(", "),
        permissions: missing.map((r) => r.label).join(", "),
      }),
    })),
    path: "/settings/git",
  });
}

const TOKEN_WARN_DAYS = 7;
