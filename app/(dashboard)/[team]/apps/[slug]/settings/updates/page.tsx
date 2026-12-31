import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { CircleArrowUp } from "lucide-react";
import { getAppBySlug } from "@/lib/data/apps/listing";
import { getStoreApp } from "@/lib/data/app-store/read";
import { SettingsSection } from "@/components/apps/settings/settings-shared";
import { StoreUpdates } from "@/components/apps/settings/store-updates";
import { localizeErrorText } from "@/lib/i18n/error-match";
import type { Locale } from "@/lib/i18n/locales";

export async function generateMetadata() {
  const t = await getTranslations("shell.nav.label");
  return { title: t("updates") };
}

export default async function AppUpdatesPage(
  props: PageProps<"/[team]/apps/[slug]/settings/updates">,
) {
  const { team, slug } = await props.params;
  const project = await getAppBySlug(slug);
  if (!project) notFound();
  const store = await getStoreApp(project.id);
  if (!store) redirect(`/${team}/apps/${slug}/settings`);
  const t = await getTranslations("shell.nav.label");
  const locale = (await getLocale()) as Locale;

  return (
    <section className="space-y-4">
      <SettingsSection
        icon={CircleArrowUp}
        title={t("updates")}
        docs="store.updates"
      />
      <StoreUpdates
        appId={project.id}
        version={store.version}
        autoUpdate={store.autoUpdate}
        next={
          store.next && {
            ...store.next,
            message: store.next.message?.[locale] ?? null,
          }
        }
        nextBlocked={store.nextBlocked}
        notCopied={store.notCopied}
        last={
          store.last && {
            ...store.last,
            error:
              store.last.error && localizeErrorText(locale, store.last.error),
          }
        }
        running={project.status !== "idle"}
      />
    </section>
  );
}
