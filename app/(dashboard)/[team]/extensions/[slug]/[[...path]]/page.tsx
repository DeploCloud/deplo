import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";

import { ExtensionShell } from "@/components/extensions/extension-shell";
import { ExtensionPageNotice } from "@/components/extensions/page-notice";
import {
  getExtensionPage,
  issueContextToken,
} from "@/lib/data/extension-pages";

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
  const { app } = await props.searchParams;
  const appId = typeof app === "string" ? app : undefined;
  const lang = await getLocale();
  const view = await getExtensionPage(slug, pathOf(path), lang);
  const token = view && (await issueContextToken(view.installationId));
  if (!view || !token) notFound();
  return (
    <>
      {view.worker && view.worker.state !== "running" && (
        <div className="px-4 pt-6 sm:px-6">
          <ExtensionPageNotice
            installationId={view.installationId}
            name={view.name}
            worker={view.worker}
            canResume={view.isAdmin}
          />
        </div>
      )}
      <ExtensionShell
        key={`${view.installationId}${view.page.path}?${appId ?? ""}`}
        installationId={view.installationId}
        frameUrl={view.frameUrl}
        title={view.page.title}
        lang={lang}
        messages={view.messages}
        initialToken={token}
        pages={view.pages}
        appId={appId}
      />
    </>
  );
}
