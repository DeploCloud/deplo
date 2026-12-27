"use client";

import { Bone } from "@/components/ui/skeleton";
import { useSettingsLoading } from "@/components/apps/settings/settings-loading";
import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import {
  Dices,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  Trash2,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RowActions } from "@/components/shared/row-actions";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { InfoTip } from "@/components/ui/info-tip";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { EnvAuthorCell } from "@/components/env/env-author-cell";
import { EnvFilters } from "@/components/env/env-filters/env-filters-toolbar";
import {
  creatorFacet,
  editorFacet,
  updatedFacet,
} from "@/components/env/env-filters/facets";
import { useEnvFilters } from "@/components/env/env-filters/use-env-filters";
import { BasicAuthPasswordCell } from "@/components/apps/basic-auth-password-cell";
import {
  PendingCards,
  usePendingCreate,
} from "@/components/shared/pending-create";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import { gqlAction } from "@/lib/graphql-client";
import { generatePassword } from "@/lib/password-policy";
import type { BasicAuthUserDTO } from "@/lib/data/basic-auth";
import {
  NoBasicAuthArt,
  NoMatchingCredentialsArt,
} from "@/components/art/apps";
import { useFormats } from "@/lib/i18n/format";

type CredentialRow = BasicAuthUserDTO & { key: string };

export function BasicAuthManager({
  appId,
  users,
}: {
  appId: string;
  users: BasicAuthUserDTO[];
}) {
  const t = useTranslations("app.basicAuth");
  const te = useTranslations("env");
  const [editing, setEditing] = React.useState<BasicAuthUserDTO | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [deleting, setDeleting] = React.useState<BasicAuthUserDTO | null>(null);
  const router = useRouter();
  const { pending } = usePendingCreate();
  const loading = useSettingsLoading();

  const {
    visible: liveUsers,
    remove,
    restore,
  } = useOptimisticRemove(users, (u) => u.id);

  const rows = React.useMemo<CredentialRow[]>(
    () => liveUsers.map((u) => ({ ...u, key: u.username })),
    [liveUsers],
  );

  const facets = React.useMemo(
    () => [
      creatorFacet(rows, te, "credential"),
      editorFacet(rows, te, "credential"),
      updatedFacet<CredentialRow>(te),
    ],
    [rows, te],
  );
  const {
    state: filters,
    setState: setFilters,
    shown,
    counts,
  } = useEnvFilters(rows, facets);

  const hasUsers = rows.length > 0;
  const hasMatches = shown.length > 0;

  const addButton = (size: "sm" | "default") => (
    <Button
      size={size}
      onClick={() => {
        setEditing(null);
        setDialogOpen(true);
      }}
    >
      <Plus className="size-4" />
      {t("add")}
    </Button>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="flex w-fit items-center gap-2 text-sm font-medium">
            {t("title")}
            <InfoTip content={t("titleTip")} />
          </h3>
          <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
            {t("description")}
          </p>
        </div>
        {!hasUsers && pending.length === 0 && (
          <Bone box loading={loading}>
            {addButton("sm")}
          </Bone>
        )}
      </div>

      {hasUsers && (
        <EnvFilters
          state={filters}
          onChange={setFilters}
          facets={facets}
          counts={counts}
          actions={addButton("default")}
          noun="credentials"
          keySortLabel={t("sortByUsername")}
        />
      )}

      {!hasUsers && pending.length === 0 ? (
        <Bone box loading={loading} className="w-full rounded-xl">
          <EmptyState
            graphic={<NoBasicAuthArt />}
            title={t("empty.title")}
            description={t("empty.description")}
          />
        </Bone>
      ) : !hasMatches && pending.length === 0 ? (
        <EmptyState
          graphic={<NoMatchingCredentialsArt />}
          title={t("noMatch.title")}
          description={t("noMatch.description")}
        />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((row) => (
            <CredentialCard
              key={row.id}
              user={row}
              onEdit={() => {
                setEditing(row);
                setDialogOpen(true);
              }}
              onDelete={() => setDeleting(row)}
            />
          ))}
          <PendingCards lines={1} />
        </div>
      )}

      <BasicAuthDialog
        key={editing?.id ?? "new"}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        appId={appId}
        editing={editing}
      />
      <ConfirmAction
        open={deleting !== null}
        onOpenChange={(v) => !v && setDeleting(null)}
        title={t("delete.title")}
        description={t.rich(
          rows.length === 1 ? "delete.last" : "delete.description",
          {
            name: deleting?.username ?? t("delete.thisLogin"),
            strong: (c) => <strong>{c}</strong>,
          },
        )}
        consequence={
          rows.length === 1 ? t("delete.lastConsequence") : undefined
        }
        confirmLabel={t("delete.confirm")}
        successMessage={t("delete.done")}
        optimistic
        onConfirm={async () => {
          const id = deleting!.id;
          remove(id);
          const res = await gqlAction<{ removeBasicAuthUser: boolean }>(
            `mutation($id: ID!) { removeBasicAuthUser(id: $id) }`,
            { id },
          );
          if (!res.ok) restore(id);
          router.refresh();
          return res;
        }}
      />
    </div>
  );
}

function CredentialCard({
  user,
  onEdit,
  onDelete,
}: {
  user: BasicAuthUserDTO;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("app.basicAuth");
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden
            className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface text-muted-foreground"
          >
            <UserRound className="size-4" />
          </span>
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-1.5">
              <p
                className="truncate font-mono text-sm font-medium"
                title={user.username}
              >
                {user.username}
              </p>
              {user.imported ? (
                <SimpleTooltip content={t("weakTip")}>
                  <Badge variant="warning" className="shrink-0">
                    <TriangleAlert className="size-3" />
                    {t("weak")}
                  </Badge>
                </SimpleTooltip>
              ) : null}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {t("username")}
            </p>
          </div>
        </div>
        <RowActions
          title={user.username}
          actions={[
            { label: t("changePassword"), icon: Pencil, onSelect: onEdit },
            {
              label: t("delete.confirm"),
              icon: Trash2,
              destructive: true,
              onSelect: onDelete,
            },
          ]}
        >
          <div className="flex shrink-0 items-center gap-1">
            <SimpleTooltip content={t("changePassword")}>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onEdit}
                aria-label={t("changePasswordOf", { username: user.username })}
              >
                <Pencil className="size-4" />
              </Button>
            </SimpleTooltip>
            <SimpleTooltip content={t("delete.confirm")}>
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-destructive"
                onClick={onDelete}
                aria-label={t("deleteUser", { username: user.username })}
              >
                <Trash2 className="size-4" />
              </Button>
            </SimpleTooltip>
          </div>
        </RowActions>
      </div>

      <div>
        <p className="mb-1 text-xs text-muted-foreground">
          {t("passwordLabel")}
        </p>
        {/* A changed password drops the one on screen. */}
        <BasicAuthPasswordCell
          key={user.updatedAt}
          id={user.id}
          username={user.username}
        />
      </div>

      <div className="mt-auto space-y-1.5 border-t border-border pt-3">
        <MetaRow
          label={t("added")}
          author={user.createdBy}
          at={user.createdAt}
        />
        <MetaRow
          label={t("lastChange")}
          author={user.updatedBy ?? user.createdBy}
          at={user.updatedAt}
        />
      </div>
    </Card>
  );
}

function MetaRow({
  label,
  author,
  at,
}: {
  label: string;
  author: BasicAuthUserDTO["createdBy"];
  at: string;
}) {
  const f = useFormats();
  return (
    <div className="flex items-center gap-2">
      <span className="w-[5.5rem] shrink-0 text-xs text-muted-foreground">
        {label}
      </span>
      <EnvAuthorCell author={author} />
      <SimpleTooltip content={f.full(at)}>
        <span
          className="ml-auto shrink-0 text-xs text-muted-foreground"
          suppressHydrationWarning
        >
          {f.timeAgo(at)}
        </span>
      </SimpleTooltip>
    </div>
  );
}

function BasicAuthDialog({
  open,
  onOpenChange,
  appId,
  editing,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  appId: string;
  editing: BasicAuthUserDTO | null;
}) {
  const t = useTranslations("app.basicAuth");
  const tc = useTranslations("common");
  const [username, setUsername] = React.useState(editing?.username ?? "");
  const [password, setPassword] = React.useState("");
  const [visible, setVisible] = React.useState(false);
  const [pending, startTransition] = React.useTransition();
  const { create } = usePendingCreate();
  const router = useRouter();

  function close() {
    onOpenChange(false);
    setUsername(editing?.username ?? "");
    setPassword("");
    setVisible(false);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    submit();
  }

  function submit() {
    if (editing) {
      startTransition(async () => {
        const res = await gqlAction<{
          updateBasicAuthUserPassword: { id: string };
        }>(
          `mutation($id: ID!, $password: String!) {
              updateBasicAuthUserPassword(id: $id, password: $password) { id }
            }`,
          { id: editing.id, password },
        );
        if (res.ok) {
          toast.success(t("dialog.updated"));
          close();
        } else {
          toast.error(res.error);
        }
        router.refresh();
      });
      return;
    }

    const typed = { username: username.trim(), password };
    close();
    create(
      { label: typed.username, note: t("dialog.adding") },
      () =>
        gqlAction<{ addBasicAuthUser: { id: string } }>(
          `mutation($appId: ID!, $username: String!, $password: String!) {
              addBasicAuthUser(appId: $appId, username: $username, password: $password) { id }
            }`,
          { appId, username: typed.username, password: typed.password },
        ),
      {
        success: t("dialog.added"),
        onError: () => {
          setUsername(typed.username);
          setPassword(typed.password);
          onOpenChange(true);
        },
      },
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => (o ? onOpenChange(true) : close())}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {editing
              ? t("dialog.changeTitle", { username: editing.username })
              : t("dialog.addTitle")}
          </DialogTitle>
          <DialogDescription>
            {editing
              ? t("dialog.changeDescription")
              : t("dialog.addDescription")}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-4" onSubmit={onSubmit}>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="basic-auth-username">{t("username")}</Label>
              <Input
                id="basic-auth-username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="alice"
                className="font-mono text-sm"
                disabled={!!editing}
                autoComplete="off"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="basic-auth-password">{t("passwordLabel")}</Label>
              <div className="flex items-center gap-2">
                <div className="relative min-w-0 flex-1">
                  <Input
                    id="basic-auth-password"
                    type={visible ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      editing ? t("dialog.newPassword") : t("passwordLabel")
                    }
                    className="pr-9 font-mono text-sm"
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    onClick={() => setVisible((v) => !v)}
                    aria-label={
                      visible ? tc("password.hide") : tc("password.show")
                    }
                    className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {visible ? (
                      <EyeOff className="size-4" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                  </button>
                </div>
                <SimpleTooltip content={t("dialog.generate")}>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="shrink-0"
                    aria-label={t("dialog.generate")}
                    onClick={() => {
                      setPassword(generatePassword());
                      setVisible(true);
                    }}
                  >
                    <Dices className="size-4" />
                  </Button>
                </SimpleTooltip>
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={pending}>
              {tc("cancel")}
            </Button>
            <Button
              type="submit"
              disabled={
                pending || !password.trim() || (!editing && !username.trim())
              }
            >
              {pending ? t("dialog.saving") : tc("save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
