"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { CheckCircle2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/shared/page-header";
import { Bone } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import { ConnectGitProviderDialog } from "@/components/settings/git/git-connect-dialog";
import { NewReposSwitch } from "@/components/settings/new-repos-switch";
import { gqlAction } from "@/lib/graphql-client";
import type { GitConnectionDTO } from "@/lib/data/git/connections";
import type { GithubAppAccessDTO, GithubAppDTO } from "@/lib/data/git/github";
import type { GitProviderChoice } from "@/lib/types/git";
import { NoGitHostArt } from "@/components/art/settings";
import { ConnectMenu } from "./connect-menu";
import { HostCard, GithubAppCard, ConnectionCard } from "./git-cards";
import { EditDialog } from "./edit-connection-dialog";

type AppAccess = Record<string, GithubAppAccessDTO>;

export function GitPanel({
  githubApps,
  connections,
  providers,
  appAccess,
  next,
  isInstanceAdmin,
  suggestNewRepos,
  loading = false,
}: {
  loading?: boolean;
  githubApps: GithubAppDTO[];
  connections: GitConnectionDTO[];
  providers: GitProviderChoice[];
  appAccess?: AppAccess;
  next?: string | null;
  isInstanceAdmin: boolean;
  suggestNewRepos: boolean;
}) {
  const t = useTranslations("integrations.git");
  const tc = useTranslations("common");
  const router = useRouter();
  const [connectProviderId, setConnectProviderId] = React.useState<
    string | null
  >(null);
  const [editing, setEditing] = React.useState<GitConnectionDTO | null>(null);
  const [deleting, setDeleting] = React.useState<GitConnectionDTO | null>(null);
  const [deletingApp, setDeletingApp] = React.useState<GithubAppDTO | null>(
    null,
  );
  const [testingId, setTestingId] = React.useState<string | null>(null);

  async function test(conn: GitConnectionDTO) {
    setTestingId(conn.id);
    const res = await gqlAction(
      `mutation ($id: ID!) { testGitConnection(id: $id) { id health } }`,
      { id: conn.id },
    );
    setTestingId(null);
    if (res.ok) toast.success(t("working", { name: conn.label }));
    else toast.error(res.error);
    router.refresh();
  }

  const {
    visible: apps,
    remove: hideApp,
    restore: restoreApp,
  } = useOptimisticRemove(githubApps, (a) => a.id);
  const {
    visible: conns,
    remove: hideConn,
    restore: restoreConn,
  } = useOptimisticRemove(connections, (c) => c.id);

  const empty = apps.length === 0 && conns.length === 0;
  const connectProvider =
    providers.find((p) => p.id === connectProviderId) ?? null;

  return (
    <div className="space-y-6" aria-busy={loading || undefined}>
      <PageHeader
        docs="git.providers"
        title={t("page.title")}
        description={t("page.description")}
        actions={
          <ConnectMenu
            providers={providers}
            onPick={(id) => setConnectProviderId(id)}
          />
        }
      />

      {(loading || !empty) && (
        <NewReposSwitch enabled={suggestNewRepos} loading={loading} />
      )}

      {loading ? (
        <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <HostCard
            loading
            provider="github"
            title={t("sampleApp")}
            href=""
            subtitle={t("installations", { count: 1 })}
            menu={null}
          >
            <div className="mt-3 flex flex-wrap gap-2">
              <Bone box>
                <Badge variant="secondary" className="gap-1.5">
                  <CheckCircle2 className="size-3" />
                  {t("sampleAccount")}
                </Badge>
              </Bone>
            </div>
          </HostCard>
        </div>
      ) : empty ? (
        <EmptyState
          graphic={<NoGitHostArt />}
          title={t("emptyTitle")}
          docs="git.providers"
          description={t("emptyDescription")}
        />
      ) : (
        <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {apps.map((app) => (
            <GithubAppCard
              key={app.id}
              app={app}
              access={appAccess?.[app.id]}
              onRemove={() => setDeletingApp(app)}
            />
          ))}
          {conns.map((conn) => (
            <ConnectionCard
              key={conn.id}
              conn={conn}
              testing={testingId === conn.id}
              onTest={() => test(conn)}
              onEdit={() => setEditing(conn)}
              onRemove={() => setDeleting(conn)}
            />
          ))}
        </div>
      )}

      {connectProvider && (
        <ConnectGitProviderDialog
          provider={connectProvider}
          isInstanceAdmin={isInstanceAdmin}
          next={next}
          onClose={() => setConnectProviderId(null)}
        />
      )}
      {editing && (
        <EditDialog connection={editing} onClose={() => setEditing(null)} />
      )}

      <ConfirmAction
        open={deletingApp !== null}
        onOpenChange={(v) => !v && setDeletingApp(null)}
        title={t("removeAppTitle")}
        description={t("removeAppDescription")}
        confirmLabel={tc("remove")}
        successMessage={t("appRemoved")}
        optimistic
        onConfirm={async () => {
          const id = deletingApp!.id;
          hideApp(id);
          const res = await gqlAction(
            `mutation ($id: ID!) { removeGithubApp(id: $id) }`,
            { id },
          );
          if (!res.ok) restoreApp(id);
          router.refresh();
          return res;
        }}
      />
      <ConfirmAction
        open={deleting !== null}
        onOpenChange={(v) => !v && setDeleting(null)}
        title={t("removeTitle")}
        description={
          deleting && deleting.appCount > 0
            ? t.rich("removeUsed", {
                count: deleting.appCount,
                strong: (c) => <strong>{c}</strong>,
              })
            : t("removeUnused")
        }
        consequence={
          deleting && deleting.appCount > 0 ? t("removeConsequence") : undefined
        }
        confirmLabel={tc("remove")}
        successMessage={t("removed")}
        optimistic
        onConfirm={async () => {
          const id = deleting!.id;
          hideConn(id);
          const res = await gqlAction(
            `mutation ($id: ID!) { removeGitConnection(id: $id) }`,
            { id },
          );
          if (!res.ok) restoreConn(id);
          router.refresh();
          return res;
        }}
      />
    </div>
  );
}
