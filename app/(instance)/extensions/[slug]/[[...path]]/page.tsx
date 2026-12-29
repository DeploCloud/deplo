import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";

import { ExtensionPageFrame } from "@/components/extensions/extension-page";
import {
  getInstancePage,
  issueContextToken,
} from "@/lib/data/extensions/pages";

const pathOf = (segments: string[] = []) => `/${segments.join("/")}`;

export async function generateMetadata(
  props: PageProps<"/extensions/[slug]/[[...path]]">,
) {
  const { slug, path } = await props.params;
  const view = await getInstancePage(slug, pathOf(path), await getLocale());
  return { title: view?.page.title };
}

export default async function InstanceExtensionPage(
  props: PageProps<"/extensions/[slug]/[[...path]]">,
) {
  const { slug, path } = await props.params;
  const lang = await getLocale();
  const view = await getInstancePage(slug, pathOf(path), lang);
  const token =
    view && (await issueContextToken(view.installationId, "instance"));
  if (!view || !token) notFound();
  return (
    <ExtensionPageFrame
      view={view}
      token={token}
      lang={lang}
      searchParams={await props.searchParams}
    />
  );
}
