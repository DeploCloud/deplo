import type { ExtensionPageView } from "@/lib/data/extension-pages";
import type { Token } from "./call-client";
import { ExtensionShell } from "./extension-shell";
import { ExtensionPageNotice } from "./page-notice";

/** One extension page, in a team or in the instance area: its worker's notice, then the frame. */
export function ExtensionPageFrame({
  view,
  token,
  lang,
  appId,
}: {
  view: ExtensionPageView;
  token: Token;
  lang: string;
  appId?: string;
}) {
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
