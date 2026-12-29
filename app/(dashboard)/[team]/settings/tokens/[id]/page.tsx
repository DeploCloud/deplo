import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import Link from "@/components/ui/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import {
  isInstanceAdmin,
  reachesWholeTeam,
  requireActiveTeamId,
} from "@/lib/membership";
import { getToken } from "@/lib/data/tokens/listing";
import { listScopeTree } from "@/lib/data/tokens/scope-tree";

import { PageHeader } from "@/components/shared/page-header";
import { TokenEditor } from "@/components/settings/tokens/token-editor";
import { instancePublicBaseUrl } from "@/lib/data/instance-settings/settings-store";
import { formats } from "@/lib/i18n/format";

export async function generateMetadata(
  props: PageProps<"/[team]/settings/tokens/[id]">,
) {
  const { id } = await props.params;
  const [token, t] = await Promise.all([
    getToken(id).catch(() => null),
    getTranslations("shell.nav"),
  ]);
  return {
    title: t("group.settingsSection", {
      section: token ? token.name : t("label.apiTokens"),
    }),
  };
}

export default async function TokenPage(
  props: PageProps<"/[team]/settings/tokens/[id]">,
) {
  const { id, team } = await props.params;
  if (!(await reachesWholeTeam())) redirect(`/${team}/settings/tokens`);
  const [token, canGrantInstanceAdmin, tree, activeTeamId] = await Promise.all([
    getToken(id),
    isInstanceAdmin(),
    listScopeTree(),
    requireActiveTeamId(),
  ]);
  if (!token) notFound();
  const t = await getTranslations("tokens.page");
  const f = formats(await getFormatter(), await getLocale());

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Link
          href="/settings/tokens"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          {t("allTokens")}
        </Link>
        <PageHeader
          docs="tokens.overview"
          title={token.name}
          description={
            <>
              <code className="font-mono">{`${token.prefix}${"•".repeat(8)}`}</code>
              {" · "}
              {token.lastUsedAt
                ? t("used", {
                    created: f.timeAgo(token.createdAt),
                    used: f.timeAgo(token.lastUsedAt),
                  })
                : t("unused", { created: f.timeAgo(token.createdAt) })}
            </>
          }
        />
      </div>
      {token.oauthClientName ? (
        <p className="rounded-xl border border-border bg-surface p-3 text-sm text-muted-foreground">
          {t("oauthNote", { client: token.oauthClientName })}
        </p>
      ) : null}
      <TokenEditor
        mode="edit"
        token={token}
        tree={tree}
        activeTeamId={activeTeamId}

        canGrantInstanceAdmin={canGrantInstanceAdmin}
        publicUrl={await instancePublicBaseUrl()}
      />
    </div>
  );
}
