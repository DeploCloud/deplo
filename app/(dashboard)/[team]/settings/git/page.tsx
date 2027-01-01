import { getLocale, getTranslations } from "next-intl/server";

import { isInstanceAdmin, reachesWholeTeam } from "@/lib/membership";
import {
  githubAppsAccess,
  listGithubApps,
  teamUsesPreviews,
} from "@/lib/data/git/github";
import { listGitConnections } from "@/lib/data/git/connections";
import { suggestNewReposEnabled } from "@/lib/data/git/new-repos";
import { PROVIDERS, tokenHelpUrl } from "@/lib/git/providers/registry";
import {
  tokenScopesLine,
  type AccessRequirement,
} from "@/lib/git/provider-access";
import type { GitProviderId } from "@/lib/types/git";
import { OutsideYourAccess } from "@/components/shared/outside-your-access";
import { safeReturnPath } from "@/lib/utils";
import { GitPanel } from "@/components/settings/git/git-panel";
import { GitLockedArt } from "@/components/art/access";
import { localizeErrorText } from "@/lib/i18n/error-match";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return { title: t("group.settingsSection", { section: t("label.git") }) };
}

export default async function SettingsGitPage(props: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const sp = await props.searchParams;
  const next = safeReturnPath(Array.isArray(sp.next) ? sp.next[0] : sp.next);
  const t = await getTranslations("integrations.git.page");
  if (!(await reachesWholeTeam()))
    return (
      <OutsideYourAccess
        graphic={<GitLockedArt />}
        title={t("title")}
        description={t("description")}
      />
    );
  const locale = await getLocale();
  const inLocale = (r: AccessRequirement) => ({
    ...r,
    unlocks: localizeErrorText(locale, r.unlocks),
  });
  const githubApps = await listGithubApps();
  const appAccess = await githubAppsAccess({
    previews: await teamUsesPreviews(),
  });
  const connections = (await listGitConnections()).map((c) => ({
    ...c,
    healthError: localizeErrorText(locale, c.healthError),
    missingAccess: c.missingAccess.map(inLocale),
  }));
  const providers = (Object.keys(PROVIDERS) as GitProviderId[]).map((id) => ({
    id,
    label: PROVIDERS[id].label,
    defaultBaseUrl: PROVIDERS[id].defaultBaseUrl,
    defaultUsername: PROVIDERS[id].defaultUsername,
    tokenScopes: tokenScopesLine(id),
    hasApi: PROVIDERS[id].api != null,
    tokenHelpUrl: tokenHelpUrl(id, PROVIDERS[id].defaultBaseUrl ?? ""),
  }));

  return (
    <GitPanel
      githubApps={githubApps}
      connections={connections}
      providers={providers}
      appAccess={Object.fromEntries(
        Object.entries(appAccess).map(([id, a]) => [
          id,
          { ...a, missing: a.missing.map(inLocale) },
        ]),
      )}
      next={next}
      isInstanceAdmin={await isInstanceAdmin()}
      suggestNewRepos={await suggestNewReposEnabled()}
    />
  );
}
