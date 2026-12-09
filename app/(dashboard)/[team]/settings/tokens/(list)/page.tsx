import { getTranslations } from "next-intl/server";
import { reachesWholeTeam, requireActiveTeamId } from "@/lib/membership";
import { listTokens } from "@/lib/data/tokens/listing";
import { listProjects } from "@/lib/data/projects/read";
import { listApps } from "@/lib/data/apps/listing";
import { listFolders } from "@/lib/data/folders";
import { listMyTeams } from "@/lib/data/teams";
import { PageHeader } from "@/components/shared/page-header";
import { EmptyState } from "@/components/shared/empty-state";
import { OutsideYourAccess } from "@/components/shared/outside-your-access";
import { NewTokenMenu } from "@/components/settings/tokens/new-token-menu";
import { TokensList } from "@/components/settings/tokens/tokens-list";
import { TokensLockedArt } from "@/components/art/access";
import { NoTokensArt } from "@/components/art/team";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav");
  return {
    title: t("group.settingsSection", { section: t("label.apiTokens") }),
  };
}

export default async function TokensPage() {
  const [t, nav] = await Promise.all([
    getTranslations("tokens.page"),
    getTranslations("shell.nav.label"),
  ]);
  if (!(await reachesWholeTeam()))
    return (
      <OutsideYourAccess
        graphic={<TokensLockedArt />}
        title={nav("apiTokens")}
        description={t("description")}
        what={nav("apiTokens")}
      />
    );

  const [tokens, projects, folders, apps, teams, activeTeamId] =
    await Promise.all([
      listTokens(),
      listProjects(),
      listFolders(),
      listApps(),
      listMyTeams(),
      requireActiveTeamId(),
    ]);
  const names = Object.fromEntries(
    [...teams, ...projects, ...folders, ...apps].map((n) => [n.id, n.name]),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        docs="tokens.overview"
        title={nav("apiTokens")}
        description={t("description")}
        actions={<NewTokenMenu />}
      />

      {tokens.length === 0 ? (
        <EmptyState
          graphic={<NoTokensArt />}
          title={t("emptyTitle")}
          docs="tokens.overview"
          description={t("emptyDescription")}
        />
      ) : (
        <TokensList tokens={tokens} names={names} activeTeamId={activeTeamId} />
      )}
    </div>
  );
}
