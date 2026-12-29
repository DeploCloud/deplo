"use client";

import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { Crown, ShieldCheck, UserCog } from "lucide-react";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Badge } from "@/components/ui/badge";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { AccessDeltaBadge } from "@/components/members/access-delta-badge";
import { accessDelta } from "@/lib/membership-shared";
import type { MemberDTO } from "@/lib/data/members/roster";
import { titleClass } from "@/components/shared/page-header";
import { useFormats } from "@/lib/i18n/format";

export function MemberHeader({
  member,
  delta,
  roleName,
  canManageAccount,
  loading,
}: {
  member: MemberDTO;
  delta: ReturnType<typeof accessDelta>;
  roleName: string | null;
  canManageAccount: boolean;
  loading: boolean;
}) {
  const t = useTranslations("members");
  const f = useFormats();
  return (
    <header className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        {loading ? (
          <Skeleton className="size-10 shrink-0 rounded-full" />
        ) : (
          <UserAvatar
            name={member.name}
            username={member.username}
            avatarUrl={member.avatarUrl}
            size="xl"
          />
        )}
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className={titleClass.page}>
              <Bone loading={loading}>@{member.username}</Bone>
            </h1>
            {member.roleName && (
              <Bone box loading={loading}>
                <Badge variant="outline">{member.roleName}</Badge>
              </Bone>
            )}
            {!loading && <AccessDeltaBadge delta={delta} roleName={roleName} />}
            {member.isPrimaryOwner && (
              <Badge variant="secondary" className="gap-1">
                <Crown className="size-3" />
                {t("primaryOwner")}
              </Badge>
            )}
            {member.isInstanceAdmin && (
              <Badge variant="secondary" className="gap-1">
                <ShieldCheck className="size-3" />
                {t("instanceAdmin")}
              </Badge>
            )}
          </div>
          <p className="mt-1 max-w-md text-sm text-balance text-muted-foreground">
            <Bone loading={loading}>
              {member.name && member.name !== member.username
                ? `${member.name} · `
                : ""}
              {t("detail.joined", {
                time: loading ? "2 months ago" : f.timeAgo(member.createdAt),
              })}
            </Bone>
          </p>
        </div>
        {canManageAccount && (
          <Bone box loading={loading} className="ml-auto">
            <Button asChild variant="outline" size="sm" className="ml-auto">
              <Link href={`/settings/users?user=${member.userId}`}>
                <UserCog className="size-4" />
                {t("detail.manageAccount")}
              </Link>
            </Button>
          </Bone>
        )}
      </div>
    </header>
  );
}
