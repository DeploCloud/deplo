"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  MoreHorizontal,
  Pencil,
  Plug,
  Trash2,
} from "lucide-react";

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { BetaChip } from "@/components/shared/beta-chip";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FieldLabel } from "@/components/ui/info-tip";
import { PageHeader } from "@/components/shared/page-header";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import { GitProviderMark } from "@/components/shared/brand-icons";
import { useGithubOwnerConnect } from "@/components/apps/github-connect-button";
import { ConnectGitProviderDialog } from "@/components/settings/git-connect-dialog";
import { NewReposSwitch } from "@/components/settings/new-repos-switch";
import { GitAccessNotice } from "@/components/shared/git-access-notice";
import { gqlAction } from "@/lib/graphql-client";
import type { GitConnectionDTO } from "@/lib/data/git/connections";
import type { GithubAppAccessDTO, GithubAppDTO } from "@/lib/data/git/github";
import type { GitProviderChoice } from "@/lib/types/git";
import { NoGitHostArt } from "@/components/art/settings";
import { useFormats } from "@/lib/i18n/format";
import { Spinner } from "@/components/ui/spinner";
import { ReaderTime } from "@/components/shared/reader-time";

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

function ConnectMenu({
  providers,
  onPick,
}: {
  providers: GitProviderChoice[];
  onPick: (id: string) => void;
}) {
  const t = useTranslations("integrations.git");
  const { items, dialog, pending } = useGithubOwnerConnect();

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" disabled={pending}>
            {pending ? (
              <Spinner className="size-4" />
            ) : (
              <Plug className="size-4" />
            )}
            {t("connect")}
            <ChevronDown className="size-3.5 opacity-70" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <GitProviderMark provider="github" className="size-5" />
              GitHub
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-52">
              {items}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          {providers.map((p) => (
            <DropdownMenuItem key={p.id} onSelect={() => onPick(p.id)}>
              <GitProviderMark provider={p.id} className="size-5" />
              {p.label}
              <BetaChip className="ml-auto" />
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {dialog}
    </>
  );
}

function HostCard({
  provider,
  title,
  href,
  subtitle,
  menu,
  children,
  loading = false,
}: {
  provider: string;
  title: string;
  href: string;
  subtitle: string;
  menu: React.ReactNode;
  children?: React.ReactNode;
  loading?: boolean;
}) {
  const t = useTranslations("integrations.git");
  const ts = useTranslations("shared");
  return (
    <Card className="p-4" inert={loading || undefined}>
      <div className="flex items-start gap-3">
        {loading ? (
          <Skeleton className="size-10 shrink-0 rounded-lg" />
        ) : (
          <GitProviderMark provider={provider} className="size-10" />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">
            <Bone loading={loading}>{title}</Bone>
          </p>
          <p className="mt-1 truncate text-xs text-muted-foreground">
            <Bone loading={loading}>{subtitle}</Bone>
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="-mr-1 shrink-0 text-muted-foreground hover:text-foreground"
              aria-label={ts("actionsFor", { name: title })}
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem asChild>
              <a href={href} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-4" />
                {t("manage")}
              </a>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {menu}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {children}
    </Card>
  );
}

function GithubAppCard({
  app,
  access,
  onRemove,
}: {
  app: GithubAppDTO;
  access?: GithubAppAccessDTO;
  onRemove: () => void;
}) {
  const t = useTranslations("integrations.git");
  const tc = useTranslations("common");
  return (
    <HostCard
      provider="github"
      title={app.name}
      href={app.htmlUrl}
      subtitle={t("installations", { count: app.installations.length })}
      menu={
        <DropdownMenuItem variant="destructive" onSelect={onRemove}>
          <Trash2 className="size-4" />
          {tc("remove")}
        </DropdownMenuItem>
      }
    >
      {access && access.missing.length > 0 && (
        <GitAccessNotice
          className="mt-3"
          heading={t("appMissingAccess")}
          items={access.missing}
          fix={{ href: access.settingsUrl, label: t("updateOnGithub") }}
        />
      )}

      {app.installations.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {app.installations.map((inst) => (
            <Badge key={inst.id} variant="secondary" className="gap-1.5">
              <CheckCircle2 className="size-3 text-[var(--success)]" />
              {inst.accountLogin}
            </Badge>
          ))}
        </div>
      )}
    </HostCard>
  );
}

function ConnectionCard({
  conn,
  testing,
  onTest,
  onEdit,
  onRemove,
}: {
  conn: GitConnectionDTO;
  testing: boolean;
  onTest: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const t = useTranslations("integrations.git");
  const f = useFormats();
  const tc = useTranslations("common");
  return (
    <HostCard
      provider={conn.provider}
      title={conn.label}
      href={conn.baseUrl}
      subtitle={
        conn.baseUrl.replace(/^https?:\/\//, "") +
        (conn.accountLogin ? ` · ${conn.accountLogin}` : "") +
        (conn.appCount > 0 ? ` · ${t("apps", { count: conn.appCount })}` : "")
      }
      menu={
        <>
          {conn.hasApi && (
            <DropdownMenuItem onSelect={onTest} disabled={testing}>
              {testing ? (
                <Spinner className="size-4" />
              ) : (
                <Plug className="size-4" />
              )}
              {t("test")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={onEdit}>
            <Pencil className="size-4" />
            {t("edit")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={onRemove}>
            <Trash2 className="size-4" />
            {tc("remove")}
          </DropdownMenuItem>
        </>
      }
    >
      {conn.health === "failing" ? (
        <div className="mt-3 rounded-xl border border-destructive/30 bg-destructive-wash p-3">
          <p className="flex items-center gap-1.5 text-xs font-medium">
            <AlertTriangle className="size-3.5 text-destructive" />
            {t("failing")}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {conn.healthError || t("failingFallback")}
          </p>
          <Button size="sm" className="mt-2" onClick={onEdit}>
            {t("replaceToken")}
          </Button>
        </div>
      ) : conn.missingAccess.length > 0 ? (
        <GitAccessNotice
          className="mt-3"
          heading={t("tokenMissingAccess", { name: conn.label })}
          items={conn.missingAccess}
          note={t("tokenMissingNote")}
          fix={{ label: t("replaceToken"), onClick: onEdit }}
        />
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="gap-1.5">
            <CheckCircle2 className="size-3 text-[var(--success)]" />
            {conn.lastCheckedAt
              ? t("checked", { when: f.timeAgo(conn.lastCheckedAt) })
              : t("connected")}
          </Badge>
          {conn.tokenExpiresAt && (
            <Badge variant="muted">
              <ReaderTime>
                {t("tokenExpires", { date: f.date(conn.tokenExpiresAt) })}
              </ReaderTime>
            </Badge>
          )}
          {conn.allowPrivateEndpoint && (
            <Badge variant="muted">{t("ownNetwork")}</Badge>
          )}
        </div>
      )}
    </HostCard>
  );
}

function EditDialog({
  connection,
  onClose,
}: {
  connection: GitConnectionDTO;
  onClose: () => void;
}) {
  const t = useTranslations("integrations.git");
  const tc = useTranslations("common");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [label, setLabel] = React.useState(connection.label);
  const [username, setUsername] = React.useState(connection.username);
  const [token, setToken] = React.useState("");

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    startTransition(async () => {
      const res = await gqlAction(
        `mutation ($id: ID!, $input: UpdateGitConnectionInput!) {
          updateGitConnection(id: $id, input: $input) { id }
        }`,
        {
          id: connection.id,
          input: {
            label: label.trim() || null,
            username: username.trim() || null,
            token: token.trim() || null,
          },
        },
      );
      if (!res.ok) {
        toast.error(res.error);
        return;
      }
      toast.success(t("saved"));
      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("editTitle")}</DialogTitle>
          <DialogDescription>{t("editDescription")}</DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <FieldLabel htmlFor="edit-git-label">{t("name")}</FieldLabel>
                <Input
                  id="edit-git-label"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  autoFocus
                />
              </div>
              <div className="space-y-2">
                <FieldLabel htmlFor="edit-git-username">
                  {t("username")}
                </FieldLabel>
                <Input
                  id="edit-git-username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-2">
              <FieldLabel htmlFor="edit-git-token">{t("newToken")}</FieldLabel>
              <Input
                id="edit-git-token"
                type="password"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={t("newTokenPlaceholder")}
                autoComplete="off"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={onClose} disabled={pending}>
              {tc("cancel")}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Spinner className="size-4" />}
              {tc("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
