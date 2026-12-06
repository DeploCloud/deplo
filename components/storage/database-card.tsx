"use client";

import * as React from "react";
import Link from "@/components/ui/link";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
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
  ShieldAlert,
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
import { DisconnectAppsDialog } from "@/components/storage/disconnect-apps-dialog";
import { DatabaseConnectionString } from "@/components/storage/database-connection-string";
import { DatabaseLiveStatusProvider } from "@/components/storage/database-live-status";
import {
  DatabaseStatusBadge,
  DatabaseStatusDot,
} from "@/components/storage/database-status-badge";
import { OverlayLink } from "@/components/shared/overlay-link";
import { gql, gqlAction } from "@/lib/graphql-client";
import { DatabaseLogo } from "./database-logo";
import { DB_NAMES } from "./db-engines";
import type { DatabaseDTO } from "@/lib/data/databases/rows";
import type { EnvironmentOption } from "./environment-combobox";
import { SecurityShield } from "@/components/security-updates/security-shield";

export function DatabaseCard({
  db,
  serverName,
  view = "grid",
  dragHandle,
  dragActive = false,
  pollMs = 15000,
  canReveal = true,
  environments = [],
  canConfigure = false,
  canMove = false,
}: {
  db: DatabaseDTO;
  serverName?: string;
  environments?: EnvironmentOption[];
  canConfigure?: boolean;
  canMove?: boolean;
  view?: "grid" | "list";
  dragHandle?: React.ReactNode;
  dragActive?: boolean;
  pollMs?: number;
  canReveal?: boolean;
}) {
  // `inert`, not pointer-events-none, which the actions cluster opted back out of - Delete worked.
  if (db.migrationRunId)
    return (
      <div
        inert
        aria-busy
        title="This is still being brought over by a migration"
        className="pointer-events-none animate-pulse opacity-70 select-none"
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
              pollMs={pollMs}
              canReveal={canReveal}
              environments={[]}
              canConfigure={false}
            />
          ) : (
            <DatabaseCardGrid
              db={db}
              serverName={serverName}
              dragActive
              pollMs={pollMs}
              canReveal={canReveal}
              environments={[]}
              canConfigure={false}
            />
          )}
        </DatabaseLiveStatusProvider>
      </div>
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
          pollMs={pollMs}
          canReveal={canReveal}
          environments={environments}
          canConfigure={canConfigure}
          canMove={canMove}
        />
      ) : (
        <DatabaseCardGrid
          db={db}
          serverName={serverName}
          dragHandle={dragHandle}
          dragActive={dragActive}
          pollMs={pollMs}
          canReveal={canReveal}
          environments={environments}
          canConfigure={canConfigure}
          canMove={canMove}
        />
      )}
    </DatabaseLiveStatusProvider>
  );
}

function useDatabaseRename(db: DatabaseDTO) {
  return useInlineRename(db.id, db.name, RENAME_DATABASE, "Database renamed");
}

function DatabaseTitle({ rename }: { rename: InlineRename }) {
  return rename.editing ? (
    <RenameInput rename={rename} label="Database name" />
  ) : (
    <p className="truncate font-medium">{rename.name}</p>
  );
}

interface Inner {
  db: DatabaseDTO;
  serverName?: string;
  dragHandle?: React.ReactNode;
  dragActive: boolean;
  pollMs: number;
  canReveal: boolean;
  environments: EnvironmentOption[];
  canConfigure: boolean;
  canMove?: boolean;
}

function DatabaseCardGrid({
  db,
  serverName,
  dragHandle,
  dragActive,
  pollMs,
  canReveal,
  environments,
  canConfigure,
  canMove = false,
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
            db={db}
            dragHandle={dragHandle}
            pollMs={pollMs}
            onRename={rename.start}
          />
        </div>

        <div className="rounded-xl border border-border bg-surface p-3">
          <ConnectionChip db={db} canReveal={canReveal} />
          <div className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
            <ServerIcon className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">{serverName ?? "—"}</span>
            <span className="shrink-0 text-muted-foreground/40">·</span>
            <Reach db={db} />
            {db.backedUp === false && (
              <>
                <span className="shrink-0 text-muted-foreground/40">·</span>
                <NoBackups />
              </>
            )}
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
  pollMs,
  environments,
  canConfigure,
  canMove = false,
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
        {db.backedUp === false && (
          <span className="hidden items-center gap-1.5 text-xs md:flex">
            <NoBackups />
          </span>
        )}
        <span className="hidden items-center gap-1.5 text-xs text-muted-foreground md:flex">
          <Reach db={db} />
        </span>
        <span className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:flex">
          <ServerIcon className="size-3.5 shrink-0" />
          <span className="max-w-32 truncate">{serverName ?? "—"}</span>
        </span>
      </div>
      {db.securityUpdates && <SecurityShield {...db.securityUpdates} />}
      <CardActions
        environments={environments}
        canConfigure={canConfigure}
        canMove={canMove}
        db={db}
        dragHandle={dragHandle}
        pollMs={pollMs}
        listView
        onRename={rename.start}
      />
    </Card>
  );
}

function Reach({ db }: { db: DatabaseDTO }) {
  if (!db.exposedPublicly)
    return (
      <>
        <Lock className="size-3.5 shrink-0" />
        <span className="shrink-0">Internal</span>
      </>
    );
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-warning">
      <Globe className="size-3.5 shrink-0" />
      {db.exposedPort ? `Public · ${db.exposedPort}` : "Public"}
    </span>
  );
}

function NoBackups() {
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-warning">
      <ShieldAlert className="size-3.5 shrink-0" />
      No backups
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

function CardActions({
  db,
  dragHandle,
  pollMs,
  listView = false,
  environments,
  canConfigure,
  canMove,
  onRename,
}: {
  db: DatabaseDTO;
  dragHandle?: React.ReactNode;
  pollMs: number;
  listView?: boolean;
  environments: EnvironmentOption[];
  canConfigure: boolean;
  canMove: boolean;
  onRename: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const [transferOpen, setTransferOpen] = React.useState(false);
  const [lockedBy, setLockedBy] = React.useState<string[]>([]);
  const [lockOpen, setLockOpen] = React.useState(false);
  const running = db.status === "running";
  const href = `/storage/databases/${db.id}`;

  function toggleRunning() {
    startTransition(async () => {
      const res = await gqlAction(
        `mutation($id: ID!, $running: Boolean!) { setDatabaseRunning(id: $id, running: $running) { id } }`,
        { id: db.id, running: !running },
      );
      if (!res.ok) toast.error(res.error);
      else {
        toast.success(running ? "Database stopped" : "Database started");
        router.refresh();
      }
    });
  }

  // An app reaches a database by name only from its own environment (ADR-0028).
  function moveToEnvironment(environmentId: string | null) {
    startTransition(async () => {
      const linked = await gql<{
        databaseAppLinks: { links: { appName: string }[] } | null;
      }>(
        /* GraphQL */ `
          query ($id: ID!) {
            databaseAppLinks(databaseId: $id) {
              links {
                appName
              }
            }
          }
        `,
        { id: db.id },
      ).catch(() => null);
      const apps = [
        ...new Set(linked?.databaseAppLinks?.links.map((l) => l.appName)),
      ];
      if (apps.length > 0) {
        setLockedBy(apps);
        return setLockOpen(true);
      }
      const res = await gqlAction(
        `mutation($id: ID!, $environmentId: ID) {
           moveDatabaseToEnvironment(id: $id, environmentId: $environmentId)
         }`,
        { id: db.id, environmentId },
      );
      if (!res.ok) toast.error(res.error);
      else {
        toast.success(
          environmentId ? "Moved to environment" : "Moved out of environment",
        );
        router.refresh();
      }
    });
  }

  return (
    <div
      data-card-actions
      className="pointer-events-auto relative z-10 flex items-center gap-1"
    >
      {listView ? (
        <DatabaseStatusBadge id={db.id} status={db.status} pollMs={pollMs} />
      ) : (
        <DatabaseStatusDot id={db.id} status={db.status} pollMs={pollMs} />
      )}
      {dragHandle && (
        <span className="hidden animate-in items-center duration-200 fade-in-0 slide-in-from-right-2 group-hover:flex focus-within:flex">
          {dragHandle}
        </span>
      )}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
      >
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Database menu">
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-44">
            <DropdownMenuItem onSelect={onRename} disabled={!canConfigure}>
              <Pencil className="size-4" />
              Rename
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href={href}>
                <ArrowUpRight className="size-4" />
                Open
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={toggleRunning} disabled={pending}>
              {running ? (
                <Square className="size-4" />
              ) : (
                <Play className="size-4" />
              )}
              {running ? "Stop" : "Start"}
            </DropdownMenuItem>
            {environments.length > 0 && (
              <MenuSubTooltip
                Sub={DropdownMenuSub}
                SubTrigger={DropdownMenuSubTrigger}
                SubContent={DropdownMenuSubContent}
                content="Apps reach a database by name only from the same environment, on the same server"
                subContentClassName="max-h-72 overflow-y-auto"
                trigger={
                  <>
                    <Boxes className="size-4" />
                    Move to environment
                  </>
                }
              >
                {environments.map((e) => (
                  <SimpleTooltip
                    key={e.id}
                    content={`Move to ${e.projectName} / ${e.name}`}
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
                    <SimpleTooltip
                      content="Move to the team's top level, out of any environment"
                      side="left"
                    >
                      <DropdownMenuItem
                        onSelect={() => moveToEnvironment(null)}
                        disabled={!canConfigure || pending}
                      >
                        No environment
                      </DropdownMenuItem>
                    </SimpleTooltip>
                  </>
                )}
              </MenuSubTooltip>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => setTransferOpen(true)}
              disabled={!canMove}
            >
              <ArrowLeftRight className="size-4" />
              Transfer to another team
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => setConfirmOpen(true)}
            >
              <Trash2 className="size-4" />
              Delete
            </DropdownMenuItem>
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
      <DisconnectAppsDialog
        open={lockOpen}
        onOpenChange={setLockOpen}
        databaseId={db.id}
        databaseName={db.name}
        apps={lockedBy}
      />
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
                aria-label="Database menu"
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
              <Bone>Internal</Bone>
            </span>
          </div>
        </div>
      </div>
    </Card>
  );
}
