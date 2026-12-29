import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";

import { ExtensionPageFrame } from "@/components/extensions/extension-page";
import { targetOf } from "@/components/extensions/page-href";
import {
  getExtensionPage,
  issueContextToken,
} from "@/lib/data/extensions/pages";

const pathOf = (segments: string[] = []) => `/${segments.join("/")}`;

export async function generateMetadata(
  props: PageProps<"/[team]/extensions/[slug]/[[...path]]">,
) {
  const { slug, path } = await props.params;
  const view = await getExtensionPage(slug, pathOf(path), await getLocale());
  return { title: view?.page.title };
}

export default async function ExtensionPage(
  props: PageProps<"/[team]/extensions/[slug]/[[...path]]">,
) {
  const { slug, path } = await props.params;
  const searchParams = await props.searchParams;
  const lang = await getLocale();
  const view = await getExtensionPage(slug, pathOf(path), lang);
  const token = view && (await issueContextToken(view.installationId));
  if (!view || !token) notFound();
  return (
    <ExtensionPageFrame
      view={view}
      token={token}
      lang={lang}
      searchParams={searchParams}
      target={targetOf(searchParams)}
    />
  );
}
