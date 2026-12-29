import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  DeploSettingsHeader,
  DeploSettingsPanel,
} from "@/components/settings/deplo-settings-panel/settings-tabs";
import { getInstanceSettings } from "@/lib/data/instance-settings/settings-store";
import { instanceProfile } from "@/lib/data/hosting/profile";
import { getInstanceEmail } from "@/lib/data/instance-settings/instance-email";
import { viewerIsInstanceOwner } from "@/lib/data/instance-owner";
import { listAllUsers } from "@/lib/data/members/instance-users";
import { listAllServers } from "@/lib/data/servers/roster";
import { getCurrentUser } from "@/lib/auth/current-user";
import { canExposePorts, isInstanceAdmin } from "@/lib/membership";
import { reportedAgentVersion } from "@/lib/version";
import { savedUpdates } from "@/lib/data/updates/saved";
import { fleetAgentStatus } from "@/lib/data/servers/agent-rollout";
import { canaryReleasesEnabled } from "@/lib/data/updates/release-channel";
import { readDeveloperMode } from "@/lib/data/developer-mode/settings";
import {
  betaFeatureOn,
  listBetaFeatures,
} from "@/lib/data/beta-features/settings";
import { runWithLocale } from "@/lib/i18n/request-locale";
import { getTeamIdentity } from "@/lib/data/teams";
import {
  listBuildServerChoices,
  listServerChoices,
} from "@/lib/data/servers/roster";
import { listMigrationTargetTeams } from "@/lib/data/migration-import/gates";
import {
  listAllMigrationRuns,
  resumableMigrationAnywhere,
} from "@/lib/data/migration-import/run-queries";
import { isDeploHostServer, sameMachineHost } from "@/lib/deploy/domains";
import { sourceMoveStatus } from "@/lib/data/deplo-move/source";
import { targetMoveReadiness } from "@/lib/data/deplo-move/target-connect";
import {
  currentTargetMove,
  moveStatus,
} from "@/lib/data/deplo-move/target-status";
import { networkLogDays } from "@/lib/data/hosting/server-setup";
import type { MigrationsTabData } from "@/components/settings/migrations/migrations-tab";
import {
  getInstanceBranding,
  type InstanceBranding,
} from "@/lib/data/branding/store";
import type { BrandingDraft } from "@/components/settings/branding/branding-tab";

function brandingDraft(b: InstanceBranding): BrandingDraft {
  return {
    name: b.customName ?? "",
    logoLight: b.logoLight,
    logoDark: b.logoDark,
    icon: b.icon,
    supportUrl: b.supportUrl ?? "",
    privacyUrl: b.privacyUrl ?? "",
    termsUrl: b.termsUrl ?? "",
    senderName: b.senderName ?? "",
    senderAddress: b.senderAddress ?? "",
    emailSignature: b.emailSignature ?? "",
    poweredBy: b.poweredBy,
    docsLinks: b.docsLinks,
  };
}

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return {
    title: t("group.settingsSection", { section: t("label.instance") }),
  };
}

export default async function DeploSettingsPage(
  props: PageProps<"/[team]/settings/platform">,
) {
  if (!(await isInstanceAdmin())) notFound();
  // Extensions was a tab here: the alerts already sent link to it.
  if (
    (await props.searchParams).tab === "extensions" &&
    (await betaFeatureOn("extensions"))
  )
    redirect(`/${(await props.params).team}/settings/extensions`);
  const locale = await getLocale();
  const branding = brandingDraft(await getInstanceBranding());
  const [
    settings,
    viewerIsOwner,
    users,
    servers,
    fleet,
    updates,
    viewer,
    developerMode,
    migrations,
    canary,
    betaFeatures,
    email,
  ] = await Promise.all([
    getInstanceSettings(),
    viewerIsInstanceOwner(),
    listAllUsers(),
    listAllServers(),
    fleetAgentStatus(),
    // Never holds the page back: it reads them again by itself.
    savedUpdates().catch(() => null),
    getCurrentUser(),
    readDeveloperMode(),
    migrationsTab(),
    canaryReleasesEnabled(),
    runWithLocale(locale, () => listBetaFeatures()),
    getInstanceEmail(),
  ]);

  const profile = await instanceProfile();

  const ownerCandidates = users
    .filter((u) => u.isInstanceAdmin && !u.isInstanceOwner && !u.suspended)
    .map((u) => ({
      userId: u.userId,
      username: u.username,
      avatarColor: u.avatarColor,
      avatarUrl: u.avatarUrl,
    }));

  const owner = users.find((u) => u.isInstanceOwner);

  const host = servers.find((s) => !s.importOnly && isDeploHostServer(s));

  return (
    <div className="space-y-3">
      <DeploSettingsHeader
        version={settings.version}
        developerMode={{
          canary,
          enabled: developerMode.enabled,
        }}
        facts={{
          host: settings.deploHostName,
          agent: (host && reportedAgentVersion(host)) ?? fleet.expected,
          profile,
          owner: {
            name: settings.ownerName,
            avatarUrl: owner?.avatarUrl ?? null,
            viewerIsOwner,
            viewerTwoFactorEnabled: viewer?.twoFactorEnabled ?? false,
            candidates: ownerCandidates,
          },
        }}
      />
      <DeploSettingsPanel
        settings={settings}
        fleet={fleet}
        updates={updates}
        canary={canary}
        developerMode={developerMode}
        betaFeatures={betaFeatures}
        migrations={migrations}
        branding={branding}
        email={email}
        networkLogDays={profile === "hosting" ? await networkLogDays() : null}
      />
    </div>
  );
}

async function migrationsTab(): Promise<MigrationsTabData> {
  const [
    team,
    targetTeams,
    servers,
    buildServers,
    runs,
    resumable,
    mayExpose,
    source,
    targetId,
    readiness,
  ] = await Promise.all([
    getTeamIdentity(),
    listMigrationTargetTeams(),
    listServerChoices(),
    listBuildServerChoices(),
    listAllMigrationRuns(),
    resumableMigrationAnywhere(),
    canExposePorts(),
    sourceMoveStatus(),
    currentTargetMove(),
    targetMoveReadiness(),
  ]);
  // A connected move has not started: connecting again picks it up, so it shows as the form.
  const target = targetId ? await moveStatus(targetId) : null;
  return {
    teamId: team.id,
    targetTeams,
    servers,
    buildServers,
    runs,
    resumable,
    sameMachineHost: sameMachineHost(),
    canExposePorts: mayExpose,
    move: {
      source,
      activeTargetId: target && target.state !== "connected" ? target.id : null,
      readiness,
    },
  };
}
