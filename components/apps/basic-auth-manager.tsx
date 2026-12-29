"use client";

import { Bone } from "@/components/ui/skeleton";
import { useSettingsLoading } from "@/components/apps/settings/settings-loading";
import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { EmptyState } from "@/components/shared/empty-state";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { EnvFilters } from "@/components/env/env-filters/env-filters-toolbar";
import {
  creatorFacet,
  editorFacet,
  updatedFacet,
} from "@/components/env/env-filters/facets";
import { useEnvFilters } from "@/components/env/env-filters/use-env-filters";
import {
  PendingCards,
  usePendingCreate,
} from "@/components/shared/pending-create";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import { gqlAction } from "@/lib/graphql-client";
import type { BasicAuthUserDTO } from "@/lib/data/basic-auth";
import {
  NoBasicAuthArt,
  NoMatchingCredentialsArt,
} from "@/components/art/apps";
import { CredentialCard } from "./basic-auth-card";
import { BasicAuthDialog } from "./basic-auth-dialog";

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
