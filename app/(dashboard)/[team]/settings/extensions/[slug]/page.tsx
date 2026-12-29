import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { ArrowLeft } from "lucide-react";

import { ScopedActivity } from "@/components/activity/scoped-activity";
import { ScopedActivitySkeleton } from "@/components/activity/scoped-activity-skeleton";
import {
  ExtensionDetail,
  ExtensionHeader,
} from "@/components/settings/extensions/extension-detail";
import { ExtensionSettings } from "@/components/settings/extensions/extension-settings";
import Link from "@/components/ui/link";
import { betaFeatureOn } from "@/lib/data/beta-features/settings";
import {
  listConfigurableExtensions,
  listExtensions,
  type InstalledExtension,
} from "@/lib/data/extensions/packages";
import {
  listExtensionPages,
  listInstancePages,
} from "@/lib/data/extensions/pages";
import { runWithLocale } from "@/lib/i18n/request-locale";
import { isInstanceAdmin } from "@/lib/membership";
import { cache } from "@/lib/request-cache";

type Props = PageProps<"/[team]/settings/extensions/[slug]">;

const readExtension = cache(
  async (slug: string): Promise<InstalledExtension | undefined> => {
    if (!(await betaFeatureOn("extensions"))) return undefined;
    const list = (await isInstanceAdmin())
      ? listExtensions
      : listConfigurableExtensions;
    return (await runWithLocale(await getLocale(), list)).find(
      (e) => e.slug === slug,
    );
  },
);

export async function generateMetadata(props: Props) {
  const t = await getTranslations("shell.nav");
  const e = await readExtension((await props.params).slug);
  return {
    title: t("group.settingsSection", {
      section: e?.name ?? t("label.extensions"),
    }),
  };
}

// The instance admin reads everything of it; a person given its settings finds those alone.
export default async function ExtensionPage(props: Props) {
  const { slug } = await props.params;
  const extension = await readExtension(slug);
  if (!extension) notFound();
  const t = await getTranslations("shell.nav");
  return (
    <div className="space-y-4">
      <Link
        href="/settings/extensions"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        {t("label.extensions")}
      </Link>
      {(await isInstanceAdmin()) ? (
        <ExtensionDetail
          extension={extension}
          openHref={await firstPage(slug)}
          activity={
            <Suspense fallback={<ScopedActivitySkeleton />}>
              <ExtensionActivity
                extension={extension}
                searchParams={await props.searchParams}
              />
            </Suspense>
          }
        />
      ) : (
        <>
          <ExtensionHeader extension={extension} />
          <ExtensionSettings extension={extension} />
        </>
      )}
    </div>
  );
}

async function firstPage(slug: string) {
  const lang = await getLocale();
  const [team, instance] = await Promise.all([
    listExtensionPages(lang),
    listInstancePages(lang),
  ]);
  const own = team.find((e) => e.slug === slug);
  const page = (own ?? instance.find((e) => e.slug === slug))?.pages[0];
  return page ? { href: page.href, outsideTeam: !own } : null;
}

async function ExtensionActivity({
  extension: { slug, name },
  searchParams,
}: {
  extension: InstalledExtension;
  searchParams: Awaited<Props["searchParams"]>;
}) {
  const t = await getTranslations("platform.extensions.detail");
  const ta = await getTranslations("monitoring.activity");
  return (
    <ScopedActivity
      scope={{ kind: "extension", slug }}
      base={`/settings/extensions/${slug}?tab=activity`}
      searchParams={searchParams}
      emptyDescription={t("activityEmpty", {
        name,
        filter: ta("instanceOnly"),
      })}
    />
  );
}
