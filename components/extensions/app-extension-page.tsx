import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";

import { getAppBySlug } from "@/lib/data/apps/listing";
import {
  getExtensionPage,
  issueContextToken,
} from "@/lib/data/extensions/pages";
import { ExtensionPageFrame } from "./extension-page";
import { appPagesAt } from "./page-href";

type Props = {
  params: Promise<{ slug: string; extension: string; path?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const viewOf = async ({ params }: Props) => {
  const { extension, path = [] } = await params;
  return getExtensionPage(extension, `/${path.join("/")}`, await getLocale());
};

/** An extension's page inside one app, in the app's own menu or in its settings. */
export async function AppExtensionPage({
  area,
  ...props
}: Props & { area: "app" | "settings" }) {
  const [{ slug, extension }, searchParams, lang, view] = await Promise.all([
    props.params,
    props.searchParams,
    getLocale(),
    viewOf(props),
  ]);
  const app = await getAppBySlug(slug);
  const token = view && (await issueContextToken(view.installationId));
  if (!app || !view || !token) notFound();
  const href = appPagesAt(slug, area, extension);
  return (
    <ExtensionPageFrame
      // Its other pages open here too, not in the team.
      view={{
        ...view,
        pages: view.pages.map((p) => ({ ...p, href: href(p) })),
      }}
      token={token}
      lang={lang}
      searchParams={searchParams}
      target={{ appId: app.id }}
    />
  );
}

export const appExtensionTitle = async (props: Props) => ({
  title: (await viewOf(props))?.page.title,
});
