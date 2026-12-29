import { getTranslations } from "next-intl/server";
import Link from "@/components/ui/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import {
  isInstanceAdmin,
  reachesWholeTeam,
  requireActiveTeamId,
} from "@/lib/membership";

import { listScopeTree } from "@/lib/data/tokens/scope-tree";
import { tokenPreset } from "@/lib/token-presets";
import { PageHeader } from "@/components/shared/page-header";
import { TokenEditor } from "@/components/settings/tokens/token-editor";
import { instancePublicBaseUrl } from "@/lib/data/instance-settings/settings-store";

export async function generateMetadata() {
  const [nav, t] = await Promise.all([
    getTranslations("shell.nav"),
    getTranslations("tokens.page"),
  ]);
  return { title: nav("group.settingsSection", { section: t("newTitle") }) };
}

export default async function NewTokenPage(
  props: PageProps<"/[team]/settings/tokens/new">,
) {
  if (!(await reachesWholeTeam()))
    redirect(`/${(await props.params).team}/settings/tokens`);
  const sp = await props.searchParams;
  const wanted = Array.isArray(sp.preset) ? sp.preset[0] : sp.preset;
  const [canGrantInstanceAdmin, tree, activeTeamId] = await Promise.all([
    isInstanceAdmin(),
    listScopeTree(),
    requireActiveTeamId(),
  ]);
  const preset = wanted ? tokenPreset(wanted) : null;
  const t = await getTranslations("tokens");

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <Link
          href="/settings/tokens"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          {t("page.allTokens")}
        </Link>
        <PageHeader
          docs="tokens.overview"
          title={t("page.newTitle")}
          description={
            preset
              ? t("page.fromPreset", {
                  preset: t(`presets.${preset.id}.name`),
                })
              : t("page.blank")
          }
        />
      </div>
      <TokenEditor
        mode="create"
        preset={preset}
        tree={tree}
        activeTeamId={activeTeamId}

        canGrantInstanceAdmin={canGrantInstanceAdmin}
        publicUrl={await instancePublicBaseUrl()}
      />
    </div>
  );
}
