"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "@/lib/nav";
import { useUrlFacets } from "@/components/shared/filter-facet";
import { countBy, teamFacetOptions } from "@/components/shared/facet-filtering";
import {
  accessOf,
  filterUsers,
  statusOf,
} from "@/components/settings/users/users-filter";
import { type ListView } from "@/components/shared/list-toolbar";
import { SortableHead, useTableSort } from "@/components/ui/table-sort";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { EmptyState } from "@/components/shared/empty-state";
import { RegisterUserWizard } from "@/components/settings/users/register-user-wizard";
import { useOptimisticRemove } from "@/components/shared/use-optimistic-remove";
import type { GlobalUserDTO } from "@/lib/data/members/instance-users";
import type { RegistrationLinkDTO } from "@/lib/data/members/registration-links";
import { NoMatchingUsersArt } from "@/components/art/team";
import {
  FACETS,
  UsersToolbar,
} from "@/components/settings/users/users-toolbar";
import { UsersHeader } from "@/components/settings/users/users-header";
import { UserRow } from "@/components/settings/users/user-row";
import { PendingLinksCard } from "@/components/settings/users/pending-links-card";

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
  const t = useTranslations("members.users");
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
  const linkedUserId = useSearchParams().get("user");
  const [linkSeen, setLinkSeen] = React.useState(false);
  const focusUserId = linkSeen ? null : linkedUserId;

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
          title={t("noMatchTitle")}
          description={t("noMatchDescription")}
        />
      ) : view === "grid" ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {shown.map((u) => (
            <UserRow
              key={u.userId}
              user={u}
              isSelf={u.userId === currentUserId}
              defaultOpen={u.userId === focusUserId}
              onClosed={() => setLinkSeen(true)}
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
                  {t("columns.user")}
                </SortableHead>
                <SortableHead
                  column="name"
                  sort={sorted.sort}
                  onSort={sorted.toggle}
                >
                  {t("columns.name")}
                </SortableHead>
                <SortableHead
                  column="teams"
                  sort={sorted.sort}
                  onSort={sorted.toggle}
                >
                  {t("columns.teams")}
                </SortableHead>
                <SortableHead
                  column="joined"
                  sort={sorted.sort}
                  onSort={sorted.toggle}
                >
                  {t("columns.joined")}
                </SortableHead>
                <SortableHead
                  column="status"
                  sort={sorted.sort}
                  onSort={sorted.toggle}
                >
                  {t("columns.status")}
                </SortableHead>
                <TableHead className="text-right">
                  {t("columns.actions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sorted.rows.map((u) => (
                <UserRow
                  key={u.userId}
                  user={u}
                  isSelf={u.userId === currentUserId}
                  defaultOpen={u.userId === focusUserId}
                  onClosed={() => setLinkSeen(true)}
                  view="list"
                />
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {pendingLinks.length > 0 && (
        <PendingLinksCard
          pendingLinks={pendingLinks}
          remove={remove}
          restore={restore}
        />
      )}
    </div>
  );
}
