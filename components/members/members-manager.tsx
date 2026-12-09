"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import {
  UserPlus,
  UserCog,
  ChevronRight,
  Crown,
  FolderTree,
  KeyRound,
  ShieldCheck,
} from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { AddMemberDialog } from "@/components/members/add-member-dialog";
import { RegisterUserWizard } from "@/components/settings/users/register-user-wizard";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { AccessDeltaBadge } from "@/components/members/access-delta-badge";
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
import { countBy, inAny } from "@/components/shared/facet-filtering";
import type { MemberDTO } from "@/lib/data/members/roster";
import { NoMatchingMembersArt } from "@/components/art/team";

const MEMBER_SORT = {
  member: (m: MemberDTO) => m.username,
  name: (m: MemberDTO) => (m.name && m.name !== m.username ? m.name : null),
  role: (m: MemberDTO) =>
    m.isPrimaryOwner ? "Primary owner" : (m.roleName ?? "Custom"),
  access: (m: MemberDTO) => m.capabilities.filter((c) => c !== "view").length,
};

export function MembersManager({
  members,
  currentUserId,
  canManage,
  isAdmin = false,
  adminNames = [],
  loading = false,
}: {
  members: MemberDTO[];
  currentUserId: string;
  canManage: boolean;
  isAdmin?: boolean;
  adminNames?: string[];
  loading?: boolean;
}) {
  const t = useTranslations("members");
  const [addOpen, setAddOpen] = React.useState(false);
  const [userOpen, setUserOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [roles, setRoles] = React.useState<string[]>([]);
  const [view, setView] = React.useState<ListView>("grid");
  const viewerIsOwner = members.some(
    (m) => m.userId === currentUserId && m.role === "owner",
  );

  const roleNames = [
    ...new Set(members.map((m) => m.roleName ?? t("custom"))),
  ].sort();
  const q = query.trim().toLowerCase();
  const shown = members.filter(
    (m) =>
      inAny(roles, [m.roleName ?? t("custom")]) &&
      (!q ||
        m.username.toLowerCase().includes(q) ||
        m.name.toLowerCase().includes(q)),
  );
  const sorted = useTableSort(shown, MEMBER_SORT);
  const actions = (isAdmin || canManage) && (
    <>
      {isAdmin && (
        <Bone box loading={loading}>
          <Button variant="outline" size="sm" asChild>
            <Link href="/settings/users">
              <UserCog className="size-4" />
              {t("list.manageUsers")}
            </Link>
          </Button>
        </Bone>
      )}
      {canManage && (
        <>
          <Bone box loading={loading}>
            <Button size="sm" onClick={() => setAddOpen(true)}>
              <UserPlus className="size-4" />
              {t("list.add")}
            </Button>
          </Bone>
          <AddMemberDialog
            open={addOpen}
            onOpenChange={setAddOpen}
            canCreateUser={isAdmin}
            adminNames={adminNames}
            canAssignOwner={viewerIsOwner}
            onCreateUser={() => setUserOpen(true)}
          />
          {isAdmin && (
            <RegisterUserWizard open={userOpen} onOpenChange={setUserOpen} />
          )}
        </>
      )}
    </>
  );

  return (
    <div className="space-y-6" aria-busy={loading || undefined}>
      <PageHeader
        docs="team.members"
        title={
          <span className="flex items-center gap-2">
            {t("list.title")}
            <Bone box loading={loading}>
              <Badge variant="secondary" className="tabular-nums">
                {members.length}
              </Badge>
            </Bone>
          </span>
        }
        description={t("list.description")}
        actions={actions}
      />
      {members.length > 1 && (
        <ListToolbar
          query={query}
          onQuery={setQuery}
          placeholder={t("list.search")}
          view={view}
          onView={setView}
          listLabel={t("tableView")}
          facets={[
            {
              id: "role",
              label: t("list.role"),
              icon: ShieldCheck,
              options: roleNames.map((r) => ({ value: r, label: r })),
              counts: countBy(members, (m) => m.roleName ?? t("custom")),
              values: roles,
              onChange: setRoles,
            },
          ]}
        />
      )}

      {shown.length === 0 ? (
        <EmptyState
          graphic={<NoMatchingMembersArt />}
          title={t("list.noMatchTitle")}
          description={t("list.noMatchDescription")}
        />
      ) : view === "grid" ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((m) => (
            <MemberCard
              key={m.userId}
              member={m}
              isSelf={m.userId === currentUserId}
              canManage={canManage}
              loading={loading}
            />
          ))}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <SortableHead
                  column="member"
                  sort={sorted.sort}
                  onSort={sorted.toggle}
                >
                  {t("list.columns.member")}
                </SortableHead>
                <SortableHead
                  column="name"
                  sort={sorted.sort}
                  onSort={sorted.toggle}
                >
                  {t("list.columns.name")}
                </SortableHead>
                <SortableHead
                  column="role"
                  sort={sorted.sort}
                  onSort={sorted.toggle}
                >
                  {t("list.columns.role")}
                </SortableHead>
                <SortableHead
                  column="access"
                  sort={sorted.sort}
                  onSort={sorted.toggle}
                >
                  {t("list.columns.access")}
                </SortableHead>
                <TableHead className="text-right" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.rows.map((m) => (
                <MemberTableRow
                  key={m.userId}
                  member={m}
                  isSelf={m.userId === currentUserId}
                  canManage={canManage}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

function MemberTableRow({
  member,
  isSelf,
  canManage,
}: {
  member: MemberDTO;
  isSelf: boolean;
  canManage: boolean;
}) {
  const t = useTranslations("members");
  const granted = member.capabilities.filter((c) => c !== "view").length;
  const name = (
    <span className="flex min-w-0 items-center gap-2">
      <UserAvatar
        name={member.name}
        username={member.username}
        avatarUrl={member.avatarUrl}
      />
      <span className="truncate font-medium">@{member.username}</span>
      {member.isPrimaryOwner && (
        <SimpleTooltip content={t("list.primaryOwnerTip")}>
          <Crown className="size-3.5 shrink-0 text-amber-500" />
        </SimpleTooltip>
      )}
      {member.isInstanceAdmin && (
        <SimpleTooltip content={t("list.instanceAdminTip")}>
          <ShieldCheck className="size-3.5 shrink-0 text-sky-500" />
        </SimpleTooltip>
      )}
      {isSelf && (
        <span className="text-xs text-muted-foreground">{t("you")}</span>
      )}
    </span>
  );
  return (
    <TableRow>
      <TableCell>
        {canManage ? (
          <Link
            href={`/settings/members/${member.userId}`}
            className="rounded focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            aria-label={t("list.manage", { username: member.username })}
          >
            {name}
          </Link>
        ) : (
          name
        )}
      </TableCell>
      <TableCell className="text-muted-foreground">
        {member.name && member.name !== member.username ? member.name : "-"}
      </TableCell>
      <TableCell>
        {member.isPrimaryOwner ? (
          <Badge className="gap-1 border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400">
            <Crown className="size-3" />
            {t("primaryOwner")}
          </Badge>
        ) : (
          <Badge variant="outline">{member.roleName ?? t("custom")}</Badge>
        )}
      </TableCell>
      <TableCell>
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">
            {granted === 0
              ? t("viewOnly")
              : t("permissionCount", { count: granted })}
          </Badge>
          {member.roleScoped && (
            <SimpleTooltip
              content={
                member.roleName
                  ? t("list.limitedTip", { role: member.roleName })
                  : t("list.limitedTipNoRole")
              }
            >
              <Badge variant="outline" className="gap-1">
                <FolderTree className="size-3" />
                {t("list.limitedAccess")}
              </Badge>
            </SimpleTooltip>
          )}
          <AccessDeltaBadge
            delta={member.accessDelta}
            roleName={member.roleName}
          />
          <TokenCountBadge member={member} />
        </span>
      </TableCell>
      <TableCell className="text-right">
        {canManage && (
          <Button variant="ghost" size="icon-sm" asChild>
            <Link
              href={`/settings/members/${member.userId}`}
              aria-label={t("list.manage", { username: member.username })}
            >
              <ChevronRight className="size-4" />
            </Link>
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

function MemberCard({
  member,
  isSelf,
  canManage,
  loading = false,
}: {
  member: MemberDTO;
  isSelf: boolean;
  canManage: boolean;
  loading?: boolean;
}) {
  const t = useTranslations("members");
  const isFounder = member.isPrimaryOwner;
  const granted = member.capabilities.filter((c) => c !== "view").length;

  const inner = (
    <div className="flex h-full flex-col gap-3 rounded-xl border border-border p-4 transition-colors group-hover:border-foreground/20">
      <div className="flex w-full items-center gap-3">
        {loading ? (
          <Skeleton className="size-8 shrink-0 rounded-full" />
        ) : (
          <UserAvatar
            name={member.name}
            username={member.username}
            avatarUrl={member.avatarUrl}
            size="lg"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1 text-sm font-medium">
            <Bone loading={loading} className="truncate">
              <span className="truncate">@{member.username}</span>
            </Bone>
            {isFounder && (
              <SimpleTooltip content={t("list.primaryOwnerTip")}>
                <span className="shrink-0 leading-none">
                  <Crown
                    className="size-3.5 text-amber-500"
                    aria-label={t("primaryOwner")}
                  />
                </span>
              </SimpleTooltip>
            )}
            {member.isInstanceAdmin && (
              <SimpleTooltip content={t("list.instanceAdminTip")}>
                <span className="shrink-0 leading-none">
                  <ShieldCheck
                    className="size-3.5 text-sky-500"
                    aria-label={t("instanceAdmin")}
                  />
                </span>
              </SimpleTooltip>
            )}
            {isSelf && (
              <span className="ml-0.5 shrink-0 text-xs text-muted-foreground">
                {t("you")}
              </span>
            )}
          </p>
          {member.name && member.name !== member.username && (
            <p className="truncate text-xs text-muted-foreground">
              <Bone loading={loading}>{member.name}</Bone>
            </p>
          )}
        </div>
        {canManage && (
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
        )}
      </div>
      <Bone box loading={loading}>
        <div className="flex flex-wrap items-center gap-1.5">
          {isFounder ? (
            <Badge className="gap-1 border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400">
              <Crown className="size-3" />
              {t("primaryOwner")}
            </Badge>
          ) : (
            <Badge variant="outline">{member.roleName ?? t("custom")}</Badge>
          )}
          <Badge variant="outline">
            {granted === 0
              ? t("viewOnly")
              : t("permissionCount", { count: granted })}
          </Badge>
          {member.roleScoped && (
            <SimpleTooltip
              content={
                member.roleName
                  ? t("list.limitedTip", { role: member.roleName })
                  : t("list.limitedTipNoRole")
              }
            >
              <Badge variant="outline" className="gap-1">
                <FolderTree className="size-3" />
                {t("list.limitedAccess")}
              </Badge>
            </SimpleTooltip>
          )}
          <AccessDeltaBadge
            delta={member.accessDelta}
            roleName={member.roleName}
          />
        </div>
      </Bone>
    </div>
  );

  if (!canManage) return inner;
  if (loading) return <div className="block h-full rounded-lg">{inner}</div>;

  return (
    <Link
      href={`/settings/members/${member.userId}`}
      className="group block h-full rounded-xl focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      aria-label={t("list.manage", { username: member.username })}
    >
      {inner}
    </Link>
  );
}

function TokenCountBadge({ member }: { member: MemberDTO }) {
  const t = useTranslations("members.list");
  if (member.tokenCount === 0) return null;
  return (
    <SimpleTooltip content={t("tokensTip")}>
      <Badge variant="outline" className="gap-1">
        <KeyRound className="size-3" />
        {t("tokens", {
          tokens: member.tokenCount,
          agents: member.agentCount,
        })}
      </Badge>
    </SimpleTooltip>
  );
}

const SKELETON_MEMBER: MemberDTO = {
  userId: "",
  membershipId: "",
  username: "username",
  name: "Full name",
  role: "owner",
  roleId: null,
  roleName: null,
  roleScoped: false,
  capabilities: [],
  accessDelta: null,
  tokenCount: 0,
  agentCount: 0,
  isPrimaryOwner: true,
  isInstanceAdmin: true,
  avatarColor: "",
  avatarUrl: null,
  createdAt: "",
};

/** A team of one, the shape most rosters start as: no search bar, one card. */
export function MembersManagerSkeleton() {
  return (
    <MembersManager
      members={[SKELETON_MEMBER]}
      currentUserId=""
      canManage
      isAdmin
      loading
    />
  );
}
