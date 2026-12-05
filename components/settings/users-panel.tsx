"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "@/lib/nav";
import { toast } from "sonner";
import {
  UserPlus,
  ShieldCheck,
  ShieldOff,
  Ban,
  Crown,
  UserCheck,
  UserCog,
  MoreHorizontal,
  ChevronRight,
  Trash2,
  Users,
  CircleDot,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useUrlFacets } from "@/components/shared/filter-facet";
import { countBy, teamFacetOptions } from "@/components/shared/facet-filtering";
import {
  ACCESS_OPTIONS,
  USER_STATUS_OPTIONS,
  accessOf,
  filterUsers,
  statusOf,
} from "@/components/settings/users-filter";
import { ListToolbar, type ListView } from "@/components/shared/list-toolbar";
import { SortableHead, useTableSort } from "@/components/ui/table-sort";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PageHeader } from "@/components/shared/page-header";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Badge } from "@/components/ui/badge";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { InfoTip } from "@/components/ui/info-tip";
import { RegisterUserWizard } from "@/components/settings/users/register-user-wizard";
import { EditUserDialog } from "@/components/settings/user-account-settings/edit-user-dialog";
import { DeleteUserDialog } from "@/components/settings/delete-user-dialog";
import { RegistrationLinkRow } from "@/components/settings/registration-link-row";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { gqlAction } from "@/lib/graphql-client";
import { cn, timeAgo } from "@/lib/utils";
import type { GlobalUserDTO } from "@/lib/data/members/instance-users";
import type { RegistrationLinkDTO } from "@/lib/data/members/registration-links";
import { NoMatchingUsersArt } from "@/components/art/team";

const FACETS = ["team", "access", "status"] as const;

const USER_SORT = {
  user: (u: GlobalUserDTO) => u.username,
  name: (u: GlobalUserDTO) => (u.name && u.name !== u.username ? u.name : null),
  teams: (u: GlobalUserDTO) => u.teamCount,
  joined: (u: GlobalUserDTO) => Date.parse(u.createdAt),
  status: (u: GlobalUserDTO) => (u.suspended ? "Suspended" : "Active"),
};

export function UsersPanel({
  users,
  links,
  currentUserId,
}: {
  users: GlobalUserDTO[];
  links: RegistrationLinkDTO[];
  currentUserId: string;
}) {
  const router = useRouter();
  const [registerOpen, setRegisterOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [picked, setPicked] = useUrlFacets(FACETS);
  const [view, setView] = React.useState<ListView>("grid");
  const {
    visible: liveLinks,
    remove,
    restore,
  } = useOptimisticRemove(links, (l) => l.id);
  const pendingLinks = liveLinks.filter((l) => l.status === "pending");
  const focusUserId = useSearchParams().get("user");

  const shown = filterUsers(users, {
    query,
    teams: picked.team,
    access: picked.access,
    statuses: picked.status,
  });
  const teams = teamFacetOptions(users.map((u) => u.teams));
  const sorted = useTableSort(shown, USER_SORT);
  return (
    <div className="space-y-6">
      <UsersHeader
        count={users.length}
        onRegister={() => setRegisterOpen(true)}
      >
        <RegisterUserWizard
          open={registerOpen}
          onOpenChange={setRegisterOpen}
          pinActiveTeam={false}
        />
      </UsersHeader>
      {users.length > 1 && (
        <UsersToolbar
          query={query}
          onQuery={setQuery}
          view={view}
          onView={setView}
          teams={teams}
          picked={picked}
          onPick={setPicked}
          accessCounts={countBy(users, accessOf)}
          statusCounts={countBy(users, statusOf)}
        />
      )}

      {shown.length === 0 ? (
        <EmptyState
          graphic={<NoMatchingUsersArt />}
          title="No matching users"
          description="No account matches the current search and filters."
        />
      ) : view === "grid" ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((u) => (
            <UserRow
              key={u.userId}
              user={u}
              isSelf={u.userId === currentUserId}
              defaultOpen={u.userId === focusUserId}
            />
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <SortableHead
                  column="user"
                  sort={sorted.sort}
                  onSort={sorted.toggle}
                >
                  User
                </SortableHead>
                <SortableHead
                  column="name"
                  sort={sorted.sort}
                  onSort={sorted.toggle}
                >
                  Name
                </SortableHead>
                <SortableHead
                  column="teams"
                  sort={sorted.sort}
                  onSort={sorted.toggle}
                >
                  Teams
                </SortableHead>
                <SortableHead
                  column="joined"
                  sort={sorted.sort}
                  onSort={sorted.toggle}
                >
                  Joined
                </SortableHead>
                <SortableHead
                  column="status"
                  sort={sorted.sort}
                  onSort={sorted.toggle}
                >
                  Status
                </SortableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.rows.map((u) => (
                <UserRow
                  key={u.userId}
                  user={u}
                  isSelf={u.userId === currentUserId}
                  defaultOpen={u.userId === focusUserId}
                  view="list"
                />
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {pendingLinks.length > 0 && (
        <Card>
          <CardHeader className="flex-row items-center justify-between gap-4 space-y-0">
            <CardTitle className="flex w-fit items-center gap-2 text-base">
              Pending registration links
              <InfoTip
                content="Single-use links that haven't been used yet. Each works for 24 hours from the moment it was minted."
                docs="team.registrationLink"
              />
            </CardTitle>
            {pendingLinks.length > 1 && (
              <ConfirmAction
                trigger={
                  <Button
                    variant="outline"
                    size="sm"
                    className="border-destructive/40 text-destructive hover:bg-destructive-wash-strong hover:text-destructive"
                  >
                    Revoke all
                  </Button>
                }
                title="Revoke all pending links?"
                description={
                  <>
                    Every pending registration link is revoked{" "}
                    <strong>at once</strong>.
                  </>
                }
                consequence={`All ${pendingLinks.length} links stop working, whoever minted them. Anyone still holding one needs a new link.`}
                confirmLabel="Revoke all"
                successMessage="Pending links revoked"
                optimistic
                onConfirm={async () => {
                  const ids = pendingLinks.map((l) => l.id);
                  ids.forEach(remove);
                  const res = await gqlAction(
                    `mutation { revokeAllRegistrationLinks }`,
                  );
                  if (!res.ok) ids.forEach(restore);
                  router.refresh();
                  return res;
                }}
              />
            )}
          </CardHeader>
          <CardContent className="space-y-3">
            {pendingLinks.map((l) => (
              <RegistrationLinkRow
                key={l.id}
                link={l}
                onRemoved={() => remove(l.id)}
                onRestored={() => restore(l.id)}
              />
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function UsersHeader({
  count,
  onRegister,
  children,
}: {
  count: number | null;
  onRegister?: () => void;
  children?: React.ReactNode;
}) {
  return (
    <PageHeader
      docs="instance.users"
      title={
        <span className="flex items-center gap-2">
          Users
          <Bone box loading={count === null}>
            <Badge variant="secondary" className="tabular-nums">
              {count ?? 0}
            </Badge>
          </Bone>
        </span>
      }
      description="Instance-wide user administration."
      actions={
        <>
          <Button size="sm" disabled={!onRegister} onClick={onRegister}>
            <UserPlus className="size-4" />
            Register user
          </Button>
          {children}
        </>
      }
    />
  );
}

function UsersToolbar({
  query,
  onQuery,
  view,
  onView,
  teams,
  picked,
  onPick,
  accessCounts,
  statusCounts,
}: {
  query: string;
  onQuery: (v: string) => void;
  view: ListView;
  onView: (v: ListView) => void;
  teams: ReturnType<typeof teamFacetOptions>;
  picked: Record<(typeof FACETS)[number], string[]>;
  onPick: (key: (typeof FACETS)[number], values: string[]) => void;
  accessCounts?: Record<string, number>;
  statusCounts?: Record<string, number>;
}) {
  return (
    <ListToolbar
      query={query}
      onQuery={onQuery}
      placeholder="Search users"
      view={view}
      onView={onView}
      listLabel="Table view"
      facets={[
        {
          id: "team",
          label: "Team",
          icon: Users,
          options: teams.options,
          counts: teams.counts,
          values: picked.team,
          onChange: (v) => onPick("team", v),
          searchable: true,
        },
        {
          id: "access",
          label: "Access",
          icon: ShieldCheck,
          options: ACCESS_OPTIONS,
          counts: accessCounts,
          values: picked.access,
          onChange: (v) => onPick("access", v),
        },
        {
          id: "status",
          label: "Status",
          icon: CircleDot,
          options: USER_STATUS_OPTIONS,
          counts: statusCounts,
          values: picked.status,
          onChange: (v) => onPick("status", v),
        },
      ]}
    />
  );
}

// One option, so the facet draws as it will once loaded, not as an empty one.
const PLACEHOLDER_OPTIONS = [{ value: "", label: "" }];
const noop = () => {};
const SKELETON_USERS = ["@username", "@user", "@longer-name", "@name"];

export function UsersPanelSkeleton() {
  return (
    <div className="space-y-6" aria-busy>
      <UsersHeader count={null} />
      <UsersToolbar
        query=""
        onQuery={noop}
        view="grid"
        onView={noop}
        teams={{ options: PLACEHOLDER_OPTIONS, counts: {} }}
        picked={{ team: [], access: [], status: [] }}
        onPick={noop}
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {SKELETON_USERS.map((handle) => (
          <div
            key={handle}
            className="flex items-center gap-3 rounded-xl border border-border p-3"
          >
            <div className="flex min-w-0 flex-1 items-center gap-3 text-left">
              <Skeleton className="size-8 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p className="truncate text-sm font-medium">
                    <Bone>{handle}</Bone>
                  </p>
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  <Bone>Full name · 2 teams · joined 3mo ago</Bone>
                </p>
              </div>
              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
            </div>
            <Button
              variant="ghost"
              size="icon-sm"
              className="-mr-1 shrink-0"
              disabled
              aria-hidden
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

function UserRow({
  user,
  isSelf,
  defaultOpen = false,
  view = "grid",
}: {
  user: GlobalUserDTO;
  isSelf: boolean;
  defaultOpen?: boolean;
  view?: ListView;
}) {
  const router = useRouter();
  const [open, setOpen] = React.useState(defaultOpen);
  const [confirmSuspend, setConfirmSuspend] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [pending, startTransition] = React.useTransition();

  const ownerLocked = user.isInstanceOwner;

  function flip(patch: { isInstanceAdmin?: boolean; suspended?: boolean }) {
    startTransition(async () => {
      const res = await gqlAction(
        `mutation ($input: UpdateUserAdminInput!) {
          updateUserAdmin(input: $input) { userId }
        }`,
        {
          input: {
            userId: user.userId,
            isInstanceAdmin: patch.isInstanceAdmin ?? user.isInstanceAdmin,
            suspended: patch.suspended ?? user.suspended,
            canExposePorts: user.canExposePorts,
            canMountHostVolumes: user.canMountHostVolumes,
            canConfigureTraefik: user.canConfigureTraefik,
          },
        },
      );
      if (res.ok) {
        toast.success("User updated");
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  const meta = [
    user.name && user.name !== user.username ? user.name : null,
    `${user.teamCount} team${user.teamCount === 1 ? "" : "s"}`,
    `joined ${timeAgo(user.createdAt)}`,
  ]
    .filter(Boolean)
    .join(" · ");

  const card = (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="flex min-w-0 flex-1 items-center gap-3 text-left"
    >
      <UserAvatar
        name={user.name}
        username={user.username}
        avatarUrl={user.avatarUrl}
        size="lg"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <p className="truncate text-sm font-medium">
            @{user.username}
            {isSelf && (
              <span className="ml-1 text-xs text-muted-foreground">(you)</span>
            )}
          </p>
          {user.isInstanceOwner ? (
            <Badge variant="secondary" className="gap-1 px-1.5 py-0">
              <Crown className="size-3" />
              Owner
            </Badge>
          ) : (
            user.isInstanceAdmin && (
              <Badge variant="secondary" className="gap-1 px-1.5 py-0">
                <ShieldCheck className="size-3" />
                Admin
              </Badge>
            )
          )}
          {user.suspended && (
            <Badge variant="destructive" className="gap-1 px-1.5 py-0">
              <Ban className="size-3" />
              Suspended
            </Badge>
          )}
        </div>
        <p className="truncate text-xs text-muted-foreground">{meta}</p>
      </div>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );

  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="-mr-1 shrink-0"
          aria-label={`@${user.username} menu`}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <SimpleTooltip
          content="View details and edit this user's global permissions"
          side="left"
        >
          <DropdownMenuItem onSelect={() => setOpen(true)}>
            <UserCog className="size-4" />
            Manage user
          </DropdownMenuItem>
        </SimpleTooltip>
        <DropdownMenuSeparator />
        <SimpleTooltip
          content={
            ownerLocked
              ? "The instance owner is always an instance admin. Transfer ownership on Settings, Deplo first."
              : "Grant or revoke instance-admin"
          }
          side="left"
        >
          <DropdownMenuItem
            disabled={isSelf || ownerLocked || pending}
            onSelect={() => flip({ isInstanceAdmin: !user.isInstanceAdmin })}
          >
            {user.isInstanceAdmin ? (
              <ShieldOff className="size-4" />
            ) : (
              <ShieldCheck className="size-4" />
            )}
            {user.isInstanceAdmin
              ? "Remove instance admin"
              : "Make instance admin"}
          </DropdownMenuItem>
        </SimpleTooltip>
        <SimpleTooltip
          content={
            ownerLocked
              ? "The instance owner's account can't be suspended."
              : "Suspend or reactivate this account"
          }
          side="left"
        >
          <DropdownMenuItem
            variant={user.suspended ? undefined : "destructive"}
            disabled={isSelf || ownerLocked || pending}
            onSelect={() => {
              if (user.suspended) {
                flip({ suspended: false });
              } else {
                setConfirmSuspend(true);
              }
            }}
          >
            {user.suspended ? (
              <UserCheck className="size-4" />
            ) : (
              <Ban className="size-4" />
            )}
            {user.suspended ? "Reactivate account" : "Suspend account"}
          </DropdownMenuItem>
        </SimpleTooltip>
        <DropdownMenuSeparator />
        <SimpleTooltip
          content={
            isSelf
              ? "You can't delete your own account."
              : ownerLocked
                ? "The instance owner's account can't be deleted. Transfer ownership on Settings, Deplo first."
                : "Permanently delete this account, and, optionally, what it owns"
          }
          side="left"
        >
          <DropdownMenuItem
            variant="destructive"
            disabled={isSelf || ownerLocked || pending}
            onSelect={() => setConfirmDelete(true)}
          >
            <Trash2 className="size-4" />
            Delete user
          </DropdownMenuItem>
        </SimpleTooltip>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      {view === "list" ? (
        <TableRow className={cn(user.suspended && "opacity-60")}>
          <TableCell>
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="flex min-w-0 items-center gap-2 text-left"
            >
              <UserAvatar
                name={user.name}
                username={user.username}
                avatarUrl={user.avatarUrl}
              />
              <span className="truncate font-medium">@{user.username}</span>
              {isSelf && (
                <span className="text-xs text-muted-foreground">(you)</span>
              )}
              {user.isInstanceOwner ? (
                <Badge variant="secondary" className="gap-1 px-1.5 py-0">
                  <Crown className="size-3" />
                  Owner
                </Badge>
              ) : (
                user.isInstanceAdmin && (
                  <Badge variant="secondary" className="gap-1 px-1.5 py-0">
                    <ShieldCheck className="size-3" />
                    Admin
                  </Badge>
                )
              )}
            </button>
          </TableCell>
          <TableCell className="text-muted-foreground">
            {user.name && user.name !== user.username ? user.name : "—"}
          </TableCell>
          <TableCell className="tabular-nums">{user.teamCount}</TableCell>
          <TableCell className="text-muted-foreground">
            {timeAgo(user.createdAt)}
          </TableCell>
          <TableCell>
            {user.suspended ? (
              <Badge variant="destructive" className="gap-1">
                <Ban className="size-3" />
                Suspended
              </Badge>
            ) : (
              <span className="text-muted-foreground">Active</span>
            )}
          </TableCell>
          <TableCell className="text-right">{menu}</TableCell>
        </TableRow>
      ) : (
        <div
          className={cn(
            "flex items-center gap-3 rounded-xl border border-border p-3 transition-colors hover:border-foreground/20 hover:bg-accent",
            user.suspended && "opacity-60",
          )}
        >
          {card}
          {menu}
        </div>
      )}
      {open && (
        <EditUserDialog
          user={{
            userId: user.userId,
            username: user.username,
            name: user.name,
            avatarColor: user.avatarColor,
            avatarUrl: user.avatarUrl,
          }}
          seed={{
            isInstanceAdmin: user.isInstanceAdmin,
            isInstanceOwner: user.isInstanceOwner,
            suspended: user.suspended,
            canExposePorts: user.canExposePorts,
            canMountHostVolumes: user.canMountHostVolumes,
            canConfigureTraefik: user.canConfigureTraefik,
            createdAt: user.createdAt,
            teamCount: user.teamCount,
          }}
          isSelf={isSelf}
          open={open}
          onOpenChange={setOpen}
        />
      )}
      {confirmSuspend && (
        <ConfirmAction
          open={confirmSuspend}
          onOpenChange={setConfirmSuspend}
          title={`Suspend @${user.username}?`}
          description="This blocks the account from signing in. Team memberships are kept and you can reactivate at any time."
          confirmLabel="Suspend account"
          successMessage="Account suspended"
          onConfirm={async () => {
            const res = await gqlAction(
              `mutation ($input: UpdateUserAdminInput!) {
                updateUserAdmin(input: $input) { userId }
              }`,
              {
                input: {
                  userId: user.userId,
                  isInstanceAdmin: user.isInstanceAdmin,
                  suspended: true,
                  canExposePorts: user.canExposePorts,
                  canMountHostVolumes: user.canMountHostVolumes,
                  canConfigureTraefik: user.canConfigureTraefik,
                },
              },
            );
            if (res.ok) router.refresh();
            return res;
          }}
        />
      )}
      {confirmDelete && (
        <DeleteUserDialog
          userId={user.userId}
          username={user.username}
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
        />
      )}
    </>
  );
}
