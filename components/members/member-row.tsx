"use client";

import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import {
  ChevronRight,
  Crown,
  FolderTree,
  KeyRound,
  ShieldCheck,
} from "lucide-react";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { AccessDeltaBadge } from "@/components/members/access-delta-badge";
import { TableCell, TableRow } from "@/components/ui/table";
import type { MemberDTO } from "@/lib/data/members/roster";

export function MemberTableRow({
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

export function MemberCard({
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
