import "server-only";

import { and, eq, lt, notExists, sql } from "drizzle-orm";

import { getDb } from "../db/client";
import { apps as appsTable } from "../db/schema/control-plane/apps";
import {
  gitConnections as gitConnectionsTable,
  githubApps as githubAppsTable,
} from "../db/schema/control-plane/integrations";
import { oauthClient, oauthConsent, verification } from "../db/schema/auth";
import { decryptSecret } from "../crypto";
import { sweepRateLimits } from "../security";
import { probeCredential } from "../data/git-connections";
import { readAppAccess } from "../github/app";
import {
  grantedFromScopes,
  missingAccess,
  type AccessRequirement,
} from "../git/provider-access";
import { sweepDomainDns } from "../data/domains/dns-check";
import { reconcileDissolvedClusters } from "../data/clusters/dissolve";
import { reconcileNameForwarders } from "../data/clusters/forwarders";
import { reconcileClusterImages } from "../data/clusters/images";
import { reconcileFailoverBundles } from "../data/clusters/bundles";
import { reconcileDatabaseBundles } from "../data/clusters/database-bundles";
import { reconcileFailoverBackupHomes } from "../data/databases/failover";
import { expireAllSetAsideCopies } from "../data/apps/set-aside";
import { expireLeftBehindRuns } from "../data/backups/left-behind-expiry";
import { reconcileStandbys } from "../data/databases/standby";
import { rehostClusterAddresses } from "../data/clusters/failover-address";
import { reconcileClusterRelay } from "../data/clusters/relay";
import { reconcileClusterNetworks } from "../data/clusters/network";
import { sweepCloudflareCertificates } from "../data/domains/cloudflare-mode";
import { syncCertificatesEverywhere } from "../data/certificates/sync";
import { loadCertificates } from "../data/certificates/uses";
import { memberships } from "../db/schema/control-plane/access-control";
import { users as usersTable } from "../db/schema/control-plane/identity";
import { getUpdateInfo, type UpdateInfo } from "../data/updates";
import { sweepUpdateLog } from "../data/update-log";
import { autoUpdatePlan, statusFromPlan } from "../data/auto-updates";
import { sweepFinishedMigrationMarks } from "../data/migration-import/run-report";
import { autoLinkAllEnv } from "../data/database-autolink";
import { sendUsageReport } from "../usage-report/send";
import { dispatchAlert, dispatchToTeams } from "./dispatch";
import { allTeamIds } from "./server-teams";
import type { GitProviderId } from "../types/git";
import { instanceFrozen } from "../data/deplo-move/freeze";
import { experimentOn } from "../data/experiments";

const CERT_WARN_DAYS = 21;

export async function runMaintenanceSweep(): Promise<void> {
  if (await instanceFrozen()) return;
  await settle("Deplo update", checkDeploUpdate);
  await settle("certificates", checkCustomCertificates);
  await settle("domain dns", sweepDomainDns);
  await settle("cluster relay", reconcileClusterRelay);
  await settle("cluster network", reconcileClusterNetworks);
  await settle("dissolved clusters", reconcileDissolvedClusters);
  await settle("cluster images", reconcileClusterImages);
  await settle("name forwarders", reconcileNameForwarders);
  await settle("failover bundles", reconcileFailoverBundles);
  await settle("failover backups", reconcileFailoverBackupHomes);
  await settle("set-aside copies", () => expireAllSetAsideCopies());
  await settle("left-behind backups", () => expireLeftBehindRuns());
  await settle("database bundles", reconcileDatabaseBundles);
  await settle("standby copies", reconcileStandbys);
  await settle("cluster addresses", rehostClusterAddresses);
  await settle("cloudflare certificates", sweepCloudflareCertificates);
  await settle("git tokens", checkGitConnections);
  await settle("github app access", checkGithubAppAccess);
  await settle("rate limits", sweepRateLimits);
  await settle("migration marks", sweepFinishedMigrationMarks);
  await settle("database links", autoLinkAllEnv);
  await settle("oauth clients", sweepAbandonedOauthClients);
  await settle("expired challenges", sweepExpiredVerifications);
  await settle("update log", () => sweepUpdateLog());
  await settle("usage report", async () => {
    await sendUsageReport();
  });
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
  // Sent even while a stop waits: the admin has something to fix before the flaw is gone.
  if (info.securityFix)
    return {
      key: "deplo_security_fix" as const,
      dedupe: { id: "deplo-security-fix", state: info.securityFix },
      title: `Deplo ${info.securityFix} fixes a security flaw`,
      body: `This instance is on ${info.current}. Update it to close the flaw.`,
      path: "/settings/deplo?tab=updates",
    };
  // The automatic updates announce what they install once it is in.
  if (!info.next || installsItself) return null;
  return {
    key: "deplo_update_available" as const,
    dedupe: { id: "deplo-update", state: info.next },
    title: `Deplo ${info.next} is available`,
    body:
      info.nextIsStop && info.stop
        ? info.stop.reason
        : `This instance is on ${info.current}.`,
    path: "/settings/deplo?tab=updates",
  };
}

async function checkDeploUpdate(): Promise<void> {
  const info = await getUpdateInfo();
  const auto = statusFromPlan(await autoUpdatePlan(info));
  const alert = deploUpdateAlert(info, auto.installsAt !== null);
  if (!alert) return;
  const teams = await allTeamIds();
  if (teams.length === 0) return;
  await dispatchToTeams(teams, alert);
}

async function checkCustomCertificates(): Promise<void> {
  await syncCertificatesEverywhere();
  const due = (await loadCertificates()).filter(
    (c) => c.info && (c.info.expired || c.info.expiresInDays <= CERT_WARN_DAYS),
  );
  if (due.length === 0) return;
  const teams = await instanceAdminTeamIds();
  for (const c of due) {
    const { subject, expired, expiresInDays } = c.info!;
    await dispatchToTeams(teams, {
      key: "certificate_expiring",
      dedupe: { id: `cert:${c.id}`, state: expired ? "expired" : "expiring" },
      title: expired
        ? `The certificate for ${subject} has expired`
        : `The certificate for ${subject} expires in ${expiresInDays} days`,
      body: "Nothing renews your own certificate automatically. Upload the renewed one and it replaces this one.",
      path: "/settings/certificates",
    });
  }
}

// Only an instance admin can renew one: the teams they own hear it, not every team the certificate serves.
async function instanceAdminTeamIds(): Promise<string[]> {
  const rows = await getDb()
    .selectDistinct({ teamId: memberships.teamId })
    .from(memberships)
    .innerJoin(usersTable, eq(usersTable.id, memberships.userId))
    .where(
      and(eq(usersTable.isInstanceAdmin, true), eq(memberships.role, "owner")),
    );
  return rows.map((r) => r.teamId);
}

async function checkGitConnections(): Promise<void> {
  const rows = await getDb().select().from(gitConnectionsTable);
  for (const row of rows) {
    const cred = {
      provider: row.provider as GitProviderId,
      baseUrl: row.baseUrl,
      username: row.username,
      token: decryptSecret(row.tokenEnc),
    };
    const patch = await probeCredential(cred);
    await getDb()
      .update(gitConnectionsTable)
      .set(patch)
      .where(eq(gitConnectionsTable.id, row.id));

    raiseMissingAccess(
      row.teamId,
      `gitconn:${row.id}`,
      `The ${row.label} git connection is missing access`,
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
      title:
        patch.health === "failing"
          ? `The ${row.label} git connection stopped working`
          : `The ${row.label} git connection expires soon`,
      body:
        patch.health === "failing"
          ? `${patch.healthError || "The provider rejected the stored token."} Deploys from it will fail until the token is replaced.`
          : `Its token expires on ${(patch.tokenExpiresAt ?? "").slice(0, 10)}. Replace it in Settings → Git.`,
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
  // Previews paused by their experiment need no GitHub access nag.
  const previewTeams = new Set(
    !(await experimentOn("pullRequests"))
      ? []
      : (
          await db
            .selectDistinct({ teamId: appsTable.teamId })
            .from(appsTable)
            .where(eq(appsTable.previewEnabled, true))
        ).map((r) => r.teamId),
  );
  for (const app of apps) {
    const access = await readAppAccess(app.id);
    if (!access) continue;
    raiseMissingAccess(
      app.teamId,
      `ghapp:${app.id}`,
      `The ${app.name} GitHub App is missing access`,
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
  title: string,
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
    title,
    body: `Deplo cannot ${missing.map((r) => r.unlocks).join(", ")}. Allow ${missing
      .map((r) => r.label)
      .join(", ")} and it will work again.`,
    path: "/settings/git",
  });
}

const TOKEN_WARN_DAYS = 7;

export { CERT_WARN_DAYS };
