"use client";

import { useTranslations } from "next-intl";
import { Pencil, Trash2, TriangleAlert, UserRound } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { RowActions } from "@/components/shared/row-actions";
import { Card } from "@/components/ui/card";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { EnvAuthorCell } from "@/components/env/env-author-cell";
import { BasicAuthPasswordCell } from "@/components/apps/basic-auth-password-cell";
import type { BasicAuthUserDTO } from "@/lib/data/basic-auth";
import { useFormats } from "@/lib/i18n/format";

export function CredentialCard({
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
