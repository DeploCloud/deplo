import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import OverviewPage from "@/app/(dashboard)/[team]/(overview)/page";
import { AppShell } from "@/components/layout/app-shell";
import { draftOf } from "@/components/settings/branding/draft";
import { BrandingEditor } from "@/components/settings/branding/editor/branding-editor";
import { requireUser } from "@/lib/auth/current-user";
import { PRODUCT } from "@/lib/branding/current";
import { getInstanceBranding } from "@/lib/data/branding/store";
import { getBreadcrumbGraph } from "@/lib/data/breadcrumb";
import { getTeamIdentity, listMyTeams } from "@/lib/data/teams";
import { brandedStrings, rawMessage } from "@/lib/i18n/catalog";
import { isInstanceAdmin, reachableCapabilities } from "@/lib/membership";
import { notifyText } from "@/lib/notify/text";
import { userHasPasskey } from "@/lib/passkey-policy";

export async function generateMetadata() {
  const t = await getTranslations("platform.branding.editor");
  return { title: t("title") };
}

// https://deplo.build/docs/operations/branding
export default async function BrandingEditorPage(
  props: PageProps<"/[team]/settings/platform/branding">,
) {
  if (!(await isInstanceAdmin())) notFound();
  const user = await requireUser();
  const [branding, teams, team, capabilities, breadcrumb, hasPasskey, locale] =
    await Promise.all([
      getInstanceBranding(),
      listMyTeams(),
      getTeamIdentity(),
      reachableCapabilities(),
      getBreadcrumbGraph(),
      userHasPasskey(user.id),
      getLocale(),
    ]);

  return (
    <BrandingEditor
      branding={draftOf(branding)}
      exitHref="/settings/platform?tab=branding"
      branded={brandedStrings(locale)}
      email={{
        subject: rawMessage(locale, "notify.instanceEmail.test.subject"),
        body: rawMessage(locale, "notify.instanceEmail.test.body"),
        poweredBy: notifyText(locale, "instanceEmail.poweredBy", {
          product: PRODUCT,
        }),
        to: user.email ?? "",
      }}
      panel={
        <AppShell
          preview
          user={user}
          team={team}
          teams={teams}
          breadcrumb={breadcrumb}
          capabilities={capabilities}
          isAdmin
          hasPasskey={hasPasskey}
        >
          <OverviewPage
            params={props.params}
            searchParams={Promise.resolve({})}
          />
        </AppShell>
      }
    />
  );
}
