"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { UserPlus, UserCog, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Bone } from "@/components/ui/skeleton";
import { AddMemberDialog } from "@/components/members/add-member-dialog";
import { RegisterUserWizard } from "@/components/settings/users/register-user-wizard";
import { ListToolbar, type ListView } from "@/components/shared/list-toolbar";
import { SortableHead, useTableSort } from "@/components/ui/table-sort";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { countBy, inAny } from "@/components/shared/facet-filtering";
import type { MemberDTO } from "@/lib/data/members/roster";
import { NoMatchingMembersArt } from "@/components/art/team";
import { MemberCard, MemberTableRow } from "./member-row";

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
              <span className="max-sm:sr-only">{t("list.manageUsers")}</span>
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
