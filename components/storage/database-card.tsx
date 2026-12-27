"use client";

import * as React from "react";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import {
  Boxes,
  MoreHorizontal,
  Play,
  Square,
  ArrowUpRight,
  Trash2,
  Server as ServerIcon,
  Globe,
  Lock,
  Pencil,
  ArrowLeftRight,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Bone } from "@/components/ui/skeleton";
import { StatusDot } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { MenuSubTooltip, SimpleTooltip } from "@/components/ui/tooltip";
import {
  RenameInput,
  useInlineRename,
  type InlineRename,
} from "@/components/shared/inline-rename";
import { RENAME_DATABASE } from "@/components/storage/database-actions-menu";
import { DeleteDatabaseDialog } from "@/components/storage/delete-database-dialog";
import { TransferDatabaseDialog } from "@/components/storage/transfer-database-dialog";
import {
  useMoveDatabase,
  type ConnectedApp,
} from "@/components/storage/use-move-database";
import { DatabaseConnectionString } from "@/components/storage/database-connection-string";
import {
  DatabaseLiveStatusProvider,
  useLiveDatabaseStatus,
} from "@/components/storage/database-live-status";
import {
  DatabaseStatusBadge,
  DatabaseStatusDot,
} from "@/components/storage/database-status-badge";
import { OverlayLink } from "@/components/shared/overlay-link";
import { gql, gqlAction } from "@/lib/graphql-client";
import { DatabaseLogo } from "./database-logo";
import { DB_NAMES } from "./db-engines";
import { useNeedsCapability } from "@/components/apps/app-capabilities";
import type { DatabaseDTO } from "@/lib/data/databases/rows";
import type { Capability } from "@/lib/types/identity";
import type { EnvironmentOption } from "./environment-combobox";
import { SecurityShield } from "@/components/security-updates/security-shield";
import { HOVER_REVEAL } from "@/components/motion/hover-reveal";
import { Pulse } from "@/components/motion/pulse";

export function DatabaseCard({
  db,
  serverName,
  view = "grid",
  dragHandle,
  dragActive = false,
  canReveal = true,
  environments = [],
  canConfigure = false,
  canMove = false,
  canControl = false,
  canDelete = false,
}: {
  db: DatabaseDTO;
  serverName?: string;
  environments?: EnvironmentOption[];
  canConfigure?: boolean;
  canMove?: boolean;
  canControl?: boolean;
  canDelete?: boolean;
  view?: "grid" | "list";
  dragHandle?: React.ReactNode;
  dragActive?: boolean;
  canReveal?: boolean;
}) {
  const to = useTranslations("overview.appCard");
  // `inert`, not pointer-events-none, which the actions cluster opted back out of - Delete worked.
  if (db.migrationRunId)
    return (
      <Pulse from={0.7}>
        <div
          inert
          aria-busy
          title={to("migrating")}
          className="pointer-events-none opacity-70 select-none"
        >
          <DatabaseLiveStatusProvider
            initial={{
              id: db.id,
              name: db.name,
              status: db.status,
              restartLoopStoppedAt: db.restartLoopStoppedAt,
            }}
          >
            {view === "list" ? (
              <DatabaseCardList
                db={db}
                serverName={serverName}
                dragActive
                canReveal={canReveal}
                environments={[]}
                canConfigure={false}
              />
            ) : (
              <DatabaseCardGrid
                db={db}
                serverName={serverName}
                dragActive
                canReveal={canReveal}
                environments={[]}
                canConfigure={false}
              />
            )}
          </DatabaseLiveStatusProvider>
        </div>
      </Pulse>
    );

  return (
    <DatabaseLiveStatusProvider
      initial={{
        id: db.id,
        name: db.name,
        status: db.status,
        restartLoopStoppedAt: db.restartLoopStoppedAt,
      }}
    >
      {view === "list" ? (
        <DatabaseCardList
          db={db}
          serverName={serverName}
          dragHandle={dragHandle}
          dragActive={dragActive}
          canReveal={canReveal}
          environments={environments}
          canConfigure={canConfigure}
          canMove={canMove}
          canControl={canControl}
          canDelete={canDelete}
        />
      ) : (
        <DatabaseCardGrid
          db={db}
          serverName={serverName}
          dragHandle={dragHandle}
          dragActive={dragActive}
          canReveal={canReveal}
          environments={environments}
          canConfigure={canConfigure}
          canMove={canMove}
          canControl={canControl}
          canDelete={canDelete}
        />
      )}
    </DatabaseLiveStatusProvider>
  );
}

function useDatabaseRename(db: DatabaseDTO) {
  const t = useTranslations("databases.card");
  return useInlineRename(db.id, db.name, RENAME_DATABASE, t("renamed"));
}

function DatabaseTitle({ rename }: { rename: InlineRename }) {
  const t = useTranslations("databases.card");
  return rename.editing ? (
    <RenameInput rename={rename} label={t("nameLabel")} />
  ) : (
    <p className="truncate font-medium">{rename.name}</p>
  );
}

interface Inner {
  db: DatabaseDTO;
  serverName?: string;
  dragHandle?: React.ReactNode;
  dragActive: boolean;
  canReveal: boolean;
  environments: EnvironmentOption[];
  canConfigure: boolean;
  canMove?: boolean;
  canControl?: boolean;
  canDelete?: boolean;
}

function DatabaseCardGrid({
  db,
  serverName,
  dragHandle,
  dragActive,
  canReveal,
  environments,
  canConfigure,
  canMove = false,
  canControl = false,
  canDelete = false,
}: Inner) {
  const href = `/storage/databases/${db.id}`;
  const rename = useDatabaseRename(db);
  return (
    <Card className="group relative flex flex-col gap-4 p-5 transition-colors hover:border-foreground/20">
      <OverlayLink href={href} label={rename.name} inert={dragActive} />

      <div className="pointer-events-none relative z-[1] flex flex-1 flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <DatabaseLogo type={db.type} logo={db.logo} size={36} />
            <div className="min-w-0 flex-1">
              <DatabaseTitle rename={rename} />
              <p className="mt-1 truncate text-xs text-muted-foreground">
                {DB_NAMES[db.type] ?? db.type} · v{db.version}
              </p>
            </div>
          </div>
          {db.securityUpdates && <SecurityShield {...db.securityUpdates} />}
          <CardActions
            environments={environments}
            canConfigure={canConfigure}
            canMove={canMove}
            canControl={canControl}
            canDelete={canDelete}
            db={db}
            dragHandle={dragHandle}
            onRename={rename.start}
          />
        </div>

        <div className="rounded-xl border border-border bg-surface p-3">
          <ConnectionChip db={db} canReveal={canReveal} />
          <div className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
            <ServerIcon className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">{serverName ?? "-"}</span>
            <span className="shrink-0 text-muted-foreground/40">·</span>
            <Reach db={db} />
          </div>
        </div>
      </div>
    </Card>
  );
}

function DatabaseCardList({
  db,
  serverName,
  dragHandle,
  dragActive,
  environments,
  canConfigure,
  canMove = false,
  canControl = false,
  canDelete = false,
}: Inner) {
  const href = `/storage/databases/${db.id}`;
  const rename = useDatabaseRename(db);
  return (
    <Card className="group relative flex items-center gap-4 p-4 transition-colors hover:border-foreground/20">
      <OverlayLink href={href} label={rename.name} inert={dragActive} />
      <div className="pointer-events-none relative z-[1] flex min-w-0 flex-1 items-center gap-4">
        <DatabaseLogo type={db.type} logo={db.logo} size={36} />
        <div className="min-w-0 flex-1">
          <DatabaseTitle rename={rename} />
          <p className="mt-1 truncate text-xs text-muted-foreground">
            {DB_NAMES[db.type] ?? db.type} · v{db.version} ·{" "}
            <span className="font-mono">
              {db.host}:{db.port}
            </span>
          </p>
        </div>
        <span className="hidden items-center gap-1.5 text-xs text-muted-foreground md:flex">
          <Reach db={db} />
        </span>
        <span className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:flex">
          <ServerIcon className="size-3.5 shrink-0" />
          <span className="max-w-32 truncate">{serverName ?? "-"}</span>
        </span>
      </div>
      {db.securityUpdates && <SecurityShield {...db.securityUpdates} />}
      <CardActions
        environments={environments}
        canConfigure={canConfigure}
        canMove={canMove}
        canControl={canControl}
        canDelete={canDelete}
        db={db}
        dragHandle={dragHandle}
        listView
        onRename={rename.start}
      />
    </Card>
  );
}

function Reach({ db }: { db: DatabaseDTO }) {
  const t = useTranslations("databases.card");
  if (!db.exposedPublicly)
    return (
      <>
        <Lock className="size-3.5 shrink-0" />
        <span className="shrink-0">{t("internal")}</span>
      </>
    );
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-warning">
      <Globe className="size-3.5 shrink-0" />
      {db.exposedPort ? t("publicPort", { port: db.exposedPort }) : t("public")}
    </span>
  );
}

function ConnectionChip({
  db,
  canReveal,
}: {
  db: DatabaseDTO;
  canReveal: boolean;
}) {
  return (
    <div
      data-card-actions
      className="pointer-events-auto relative z-10"
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      <DatabaseConnectionString
        id={db.id}
        masked={db.connectionStringMasked}
        canReveal={canReveal}
      />
    </div>
  );
}

/** A menu item, off with the permission it needs when the person lacks it. */
function GatedItem({
  cap,
  can,
  disabled,
  ...item
}: React.ComponentProps<typeof DropdownMenuItem> & {
  cap: Capability;
  can: boolean;
}) {
  const needsCapability = useNeedsCapability();
  const node = <DropdownMenuItem {...item} disabled={!can || disabled} />;
  return can ? (
    node
  ) : (
    <SimpleTooltip content={needsCapability(cap)} side="left">
      {node}
    </SimpleTooltip>
  );
}

function CardActions({
  db,
  dragHandle,
  listView = false,
  environments,
  canConfigure,
  canMove,
  canControl,
  canDelete,
  onRename,
}: {
  db: DatabaseDTO;
  dragHandle?: React.ReactNode;
  listView?: boolean;
  environments: EnvironmentOption[];
  canConfigure: boolean;
  canMove: boolean;
  canControl: boolean;
  canDelete: boolean;
  onRename: () => void;
}) {
  const t = useTranslations("databases.card");
  const ta = useTranslations("databases.actions");
  const tc = useTranslations("databases.controls");
  const te = useTranslations("databases.environment");
  const router = useRouter();
  const [busy, startTransition] = React.useTransition();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [transferOpen, setTransferOpen] = React.useState(false);
  const moving = useMoveDatabase({ databaseId: db.id, databaseName: db.name });
  const pending = busy || moving.pending;
  const running = useLiveDatabaseStatus(db.status) === "running";
  const href = `/storage/databases/${db.id}`;

  function toggleRunning() {
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($id: ID!, $running: Boolean!) { setDatabaseRunning(id: $id, running: $running) { id } }`,
        { id: db.id, running: !running },
      );
      if (!res.ok) toast.error(res.error);
      else {
        toast.success(running ? tc("stopped") : tc("started"));
        router.refresh();
      }
    });
  }

  function moveToEnvironment(environmentId: string | null) {
    startTransition(async () => {
      const linked = await gql<{
        databaseAppLinks: { links: ConnectedApp[] } | null;
      }>(
        /* GraphQL */ `
          query ($id: ID!) {
            databaseAppLinks(databaseId: $id) {
              links {
                appId
                appName
                environmentId
              }
            }
          }
        `,
        { id: db.id },
      ).catch(() => null);
      moving.move(environmentId, linked?.databaseAppLinks?.links ?? []);
    });
  }

  return (
    <div
      data-card-actions
      className="pointer-events-auto relative z-10 flex items-center gap-1"
    >
      {listView ? (
        <DatabaseStatusBadge id={db.id} status={db.status} />
      ) : (
        <DatabaseStatusDot id={db.id} status={db.status} />
      )}
      {dragHandle && <span className={HOVER_REVEAL}>{dragHandle}</span>}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
      >
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={t("menu")}>
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <GatedItem
              cap="configure_databases"
              can={canConfigure}
              onSelect={onRename}
            >
              <Pencil className="size-4" />
              {ta("rename")}
            </GatedItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href={href}>
                <ArrowUpRight className="size-4" />
                {ta("open")}
              </Link>
            </DropdownMenuItem>
            <GatedItem
              cap="control_databases"
              can={canControl}
              onSelect={toggleRunning}
              disabled={pending}
            >
              {running ? (
                <Square className="size-4" />
              ) : (
                <Play className="size-4" />
              )}
              {running ? ta("stop") : ta("start")}
            </GatedItem>
            {environments.length > 0 && (
              <MenuSubTooltip
                Sub={DropdownMenuSub}
                SubTrigger={DropdownMenuSubTrigger}
                SubContent={DropdownMenuSubContent}
                content={t("moveToEnvironmentTip")}
                subContentClassName="max-h-72 overflow-y-auto"
                trigger={
                  <>
                    <Boxes className="size-4" />
                    {t("moveToEnvironment")}
                  </>
                }
              >
                {environments.map((e) => (
                  <SimpleTooltip
                    key={e.id}
                    content={t("moveTo", {
                      name: `${e.projectName} / ${e.name}`,
                    })}
                    side="left"
                  >
                    <DropdownMenuItem
                      onSelect={() => moveToEnvironment(e.id)}
                      disabled={
                        !canConfigure || pending || e.id === db.environmentId
                      }
                    >
                      {e.projectName} / {e.name}
                    </DropdownMenuItem>
                  </SimpleTooltip>
                ))}
                {db.environmentId && (
                  <>
                    <DropdownMenuSeparator />
                    <SimpleTooltip content={t("topLevelTip")} side="left">
                      <DropdownMenuItem
                        onSelect={() => moveToEnvironment(null)}
                        disabled={!canConfigure || pending}
                      >
                        {te("none")}
                      </DropdownMenuItem>
                    </SimpleTooltip>
                  </>
                )}
              </MenuSubTooltip>
            )}
            <DropdownMenuSeparator />
            <GatedItem
              cap="move_databases"
              can={canMove}
              onSelect={() => setTransferOpen(true)}
            >
              <ArrowLeftRight className="size-4" />
              {ta("transfer")}
            </GatedItem>
            <GatedItem
              cap="delete_databases"
              can={canDelete}
              variant="destructive"
              onSelect={() => setConfirmOpen(true)}
            >
              <Trash2 className="size-4" />
              {ta("delete")}
            </GatedItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <TransferDatabaseDialog
        open={transferOpen}
        onOpenChange={setTransferOpen}
        databaseId={db.id}
        databaseName={db.name}
        onTransferred={() => router.refresh()}
      />
      {moving.dialog}
      <DeleteDatabaseDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        databaseId={db.id}
        databaseName={db.name}
        onDeleted={() => router.refresh()}
      />
    </div>
  );
}

/** One database card while Storage loads, on the card's own frame. */
export function DatabaseCardSkeleton() {
  const t = useTranslations("databases.card");
  return (
    <Card className="group relative flex flex-col gap-4 p-5">
      <div className="pointer-events-none relative z-[1] flex flex-1 flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Bone box className="shrink-0">
              <DatabaseLogo type="postgres" logo={null} size={36} />
            </Bone>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">
                <Bone>database-name</Bone>
              </p>
              <p className="mt-1 truncate text-xs text-muted-foreground">
                <Bone>PostgreSQL · v17</Bone>
              </p>
            </div>
          </div>
          <div className="pointer-events-auto relative z-10 flex items-center gap-1">
            <Bone box className="rounded-full">
              <StatusDot status="running" />
            </Bone>
            <div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("menu")}
                disabled
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-border bg-surface p-3">
          <Bone box className="w-full">
            <div className="pointer-events-auto relative z-10 w-full">
              <DatabaseConnectionString
                id=""
                masked="postgres://user:••••@database-name:5432/db"
                canReveal
              />
            </div>
          </Bone>
          <div className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
            <ServerIcon className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">
              <Bone>server-name</Bone>
            </span>
            <span className="shrink-0 text-muted-foreground/40">·</span>
            <Lock className="size-3.5 shrink-0" />
            <span className="shrink-0">
              <Bone>{t("internal")}</Bone>
            </span>
          </div>
        </div>
      </div>
    </Card>
  );
}
