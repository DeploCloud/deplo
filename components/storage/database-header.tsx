"use client";

import { MoreHorizontal, RotateCcw, RotateCw, Square } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFlatPathname } from "@/lib/nav";
import { titleCase } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { DetailFrame } from "@/components/layout/detail-frame";
import { LogoEditLink } from "@/components/shared/logo-edit-link";
import { StatusBadge } from "@/components/shared/status-badge";
import { titleClass } from "@/components/shared/page-header";
import { DB_NAMES } from "@/components/storage/db-engines";
import { DatabaseLogo } from "@/components/storage/database-logo";
import { DatabaseStatusBadge } from "@/components/storage/database-status-badge";
import { DatabaseControls } from "@/components/storage/database-controls";
import { DatabaseRedeployButton } from "@/components/storage/database-redeploy-button";
import {
  DatabaseActionsMenu,
  RENAME_DATABASE,
} from "@/components/storage/database-actions-menu";
import {
  RenameInput,
  useInlineRename,
} from "@/components/shared/inline-rename";
import { cn } from "@/lib/utils";
import type { DatabaseStatus, DatabaseType } from "@/lib/types/database";

export type DatabaseHeaderData = {
  id: string;
  name: string;
  type: DatabaseType;
  logo: string | null;
  version: string;
  status: DatabaseStatus;
};

/** The database page header; without `db` it is its own loading state. */
export function DatabaseHeader({
  db,
  canConfigure = false,
  canDelete = false,
}: {
  db?: DatabaseHeaderData;
  canConfigure?: boolean;
  canDelete?: boolean;
}) {
  const t = useTranslations("databases");
  const tl = useTranslations("app.layout");
  const rename = useInlineRename(
    db?.id ?? "",
    db?.name ?? "",
    RENAME_DATABASE,
    t("card.renamed"),
  );
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-center gap-3">
        {db ? (
          <LogoEditLink
            href={`/storage/databases/${db.id}/settings`}
            label={tl("generalSettings")}
          >
            <DatabaseLogo type={db.type} logo={db.logo} size={44} />
          </LogoEditLink>
        ) : (
          <Skeleton className="size-11 shrink-0 rounded-md" />
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className={cn(titleClass.page, "min-w-0")}>
              {!db ? (
                <Bone>database</Bone>
              ) : rename.editing ? (
                <RenameInput rename={rename} label={t("card.nameLabel")} />
              ) : (
                rename.name
              )}
            </h1>
            {db ? (
              <DatabaseStatusBadge id={db.id} status={db.status} />
            ) : (
              <Bone box>
                <StatusBadge status="running" />
              </Bone>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {db ? (
              t("header.subtitle", {
                engine: DB_NAMES[db.type] ?? titleCase(db.type),
                version: db.version,
              })
            ) : (
              <Bone>
                {t("header.subtitle", { engine: "PostgreSQL", version: "17" })}
              </Bone>
            )}
          </p>
        </div>
      </div>
      {/* Below md the redeploy takes the whole first row; the rest share the second. */}
      <div className="flex flex-wrap items-center gap-2 max-md:grid max-md:grid-cols-[1fr_1fr_auto] max-md:[&>:has([data-primary-action])]:order-first max-md:[&>:has([data-primary-action])]:col-span-full max-md:[&>:last-child]:col-start-3 max-md:[&>[data-primary-action]]:order-first max-md:[&>[data-primary-action]]:col-span-full">
        {db ? (
          <>
            <DatabaseControls id={db.id} status={db.status} />
            <DatabaseRedeployButton id={db.id} />
            <DatabaseActionsMenu
              id={db.id}
              name={db.name}
              canConfigure={canConfigure}
              canDelete={canDelete}
              onRename={rename.start}
            />
          </>
        ) : (
          <>
            <Button variant="outline" size="sm" disabled>
              <Bone box className="gap-2">
                <Square className="size-4" />
                {t("actions.stop")}
              </Bone>
            </Button>
            <Button variant="outline" size="sm" disabled>
              <RotateCw className="size-4" />
              {t("actions.restart")}
            </Button>
            <Button data-primary-action="" size="sm" disabled>
              <RotateCcw className="size-4" />
              {t("actions.redeploy")}
            </Button>
            <Button
              variant="outline"
              size="icon-sm"
              disabled
              aria-label={t("menu.label")}
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** The database layout's frame while the layout itself is still loading. */
export function DatabaseFrameSkeleton({
  children,
}: {
  children: React.ReactNode;
}) {
  const tn = useTranslations("shell.nav.label");
  const pathname = useFlatPathname();
  const id = /^\/storage\/databases\/([^/]+)/.exec(pathname)?.[1] ?? "";
  return (
    <DetailFrame
      mobile={{
        root: `/storage/databases/${id}`,
        name: "",
        parent: { href: "/storage", label: tn("storage") },
      }}
      header={<DatabaseHeader />}
    >
      {children}
    </DetailFrame>
  );
}
