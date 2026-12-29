import type { ExtensionPageView } from "@/lib/data/extensions/pages";
import type { Token } from "./call-client";
import { ExtensionShell } from "./extension-shell";
import { ExtensionPageNotice } from "./page-notice";
import type { SlotTarget } from "./page-href";
import { pageQuery } from "./shell-protocol";

/** One extension page, in a team or in the instance area: its worker's notice, then the frame. */
export function ExtensionPageFrame({
  view,
  token,
  lang,
  searchParams,
  target,
}: {
  view: ExtensionPageView;
  token: Token;
  lang: string;
  searchParams: Record<string, string | string[] | undefined>;
  target?: SlotTarget;
}) {
  const query = pageQuery(searchParams);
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
        // The page reads its query once: another one starts it again.
        key={`${view.installationId}${view.page.path}?${JSON.stringify(query)}`}
        installationId={view.installationId}
        frameUrl={view.frameUrl}
        title={view.page.title}
        lang={lang}
        messages={view.messages}
        initialToken={token}
        pages={view.pages}
        target={target}
        query={query}
      />
    </>
  );
}
