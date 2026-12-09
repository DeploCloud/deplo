"use client";

import { Ban, Crown, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import { TeamAvatar, UserAvatar } from "@/components/shared/user-avatar";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type { UserDetailDTO } from "@/lib/data/members/instance-users";
import type { EditUserSeedUser } from "./account-editor";
import { useFormats } from "@/lib/i18n/format";

export function AccountHeader({
  user,
  isOwner,
  isAdmin,
  suspended,
  email,
}: {
  user: EditUserSeedUser;
  isOwner: boolean;
  isAdmin: boolean;
  suspended: boolean;
  email?: string;
}) {
  const t = useTranslations("account.userEditor");
  const tm = useTranslations("members.users");
  return (
    <div className="flex items-center gap-3">
      <UserAvatar
        name={user.name}
        username={user.username}
        avatarUrl={user.avatarUrl}
        size="xl"
        className="shrink-0"
      />
      <div className="min-w-0">
        <h2 className="flex flex-wrap items-center gap-2 text-base leading-none font-semibold tracking-tight lg:text-lg">
          @{user.username}
          {isOwner ? (
            <Badge variant="secondary" className="gap-1 px-1.5 py-0">
              <Crown className="size-3" />
              {tm("owner")}
            </Badge>
          ) : (
            isAdmin && (
              <Badge variant="secondary" className="gap-1 px-1.5 py-0">
                <ShieldCheck className="size-3" />
                {tm("admin")}
              </Badge>
            )
          )}
          {suspended && (
            <Badge variant="destructive" className="gap-1 px-1.5 py-0">
              <Ban className="size-3" />
              {t("suspended")}
            </Badge>
          )}
        </h2>
        <p className="mt-1 truncate text-sm text-muted-foreground">
          {user.name && user.name !== user.username ? `${user.name} · ` : ""}
          {email ?? t("headerFallback")}
        </p>
      </div>
    </div>
  );
}

export function AccountMeta({
  createdAt,
  teamCount,
  suspended,
  teams,
}: {
  createdAt: string | null;
  teamCount: number;
  suspended: boolean;
  teams: UserDetailDTO["teams"] | null;
}) {
  const t = useTranslations("account.userEditor");
  const tm = useTranslations("members.users.columns");
  const f = useFormats();
  return (
    <>
      <div className="grid grid-cols-3 gap-2 rounded-xl border border-border p-3">
        <Meta
          label={tm("joined")}
          value={createdAt ? f.timeAgo(createdAt) : "—"}
        />
        <Meta label={tm("teams")} value={String(teamCount)} />
        <Meta
          label={t("signIn")}
          value={suspended ? t("blocked") : t("allowed")}
        />
      </div>
      {teams == null && teamCount > 0 && (
        <div className="flex flex-wrap gap-1.5">
          <Skeleton className="h-[22px] w-32 rounded-full" />
        </div>
      )}
      {teams && teams.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {teams.map((team) => (
            <span
              key={team.teamId}
              className="inline-flex items-center gap-1.5 rounded-full border border-border px-2 py-0.5 text-xs"
            >
              <TeamAvatar
                name={team.teamName}
                avatarUrl={team.teamAvatarUrl}
                size="xs"
              />
              <span className="font-medium">{team.teamName}</span>
              <span className="text-muted-foreground capitalize">
                {t(`rank.${team.role}`)}
              </span>
            </span>
          ))}
        </div>
      )}
    </>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium">{value}</p>
    </div>
  );
}
