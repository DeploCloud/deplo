"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { ShieldCheck, Ban, Crown, ChevronRight } from "lucide-react";
import { type ListView } from "@/components/shared/list-toolbar";
import { TableCell, TableRow } from "@/components/ui/table";
import { UserAvatar } from "@/components/shared/user-avatar";
import { Badge } from "@/components/ui/badge";
import { EditUserDialog } from "@/components/settings/user-account-settings/edit-user-dialog";
import { DeleteUserDialog } from "@/components/settings/users/delete-user-dialog";
import { ConfirmAction } from "@/components/shared/confirm-action";
import { cn } from "@/lib/utils";
import { saveUserAdmin } from "@/components/settings/users/save-user-admin";
import { UserMenu } from "@/components/settings/users/user-menu";
import type { GlobalUserDTO } from "@/lib/data/members/instance-users";
import { useFormats } from "@/lib/i18n/format";

export function UserRow({
  user,
  isSelf,
  defaultOpen = false,
  onClosed,
  view = "grid",
}: {
  user: GlobalUserDTO;
  isSelf: boolean;
  defaultOpen?: boolean;
  onClosed: () => void;
  view?: ListView;
}) {
  const t = useTranslations("members");
  const f = useFormats();
  const router = useRouter();
  const [open, setOpen] = React.useState(defaultOpen);
  const [confirmSuspend, setConfirmSuspend] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);

  const meta = [
    user.name && user.name !== user.username ? user.name : null,
    t("users.teamCount", { count: user.teamCount }),
    t("users.joined", { time: f.timeAgo(user.createdAt) }),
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
              <span className="ml-1 text-xs text-muted-foreground">
                {t("you")}
              </span>
            )}
          </p>
          {user.isInstanceOwner ? (
            <Badge variant="secondary" className="gap-1 px-1.5 py-0">
              <Crown className="size-3" />
              {t("users.owner")}
            </Badge>
          ) : (
            user.isInstanceAdmin && (
              <Badge variant="secondary" className="gap-1 px-1.5 py-0">
                <ShieldCheck className="size-3" />
                {t("users.admin")}
              </Badge>
            )
          )}
          {user.suspended && (
            <Badge variant="destructive" className="gap-1 px-1.5 py-0">
              <Ban className="size-3" />
              {t("users.statusOptions.suspended")}
            </Badge>
          )}
        </div>
        <p className="truncate text-xs text-muted-foreground">{meta}</p>
      </div>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
    </button>
  );

  const menu = (
    <UserMenu
      user={user}
      isSelf={isSelf}
      onManage={() => setOpen(true)}
      onSuspend={() => setConfirmSuspend(true)}
      onDelete={() => setConfirmDelete(true)}
    />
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
                <span className="text-xs text-muted-foreground">
                  {t("you")}
                </span>
              )}
              {user.isInstanceOwner ? (
                <Badge variant="secondary" className="gap-1 px-1.5 py-0">
                  <Crown className="size-3" />
                  {t("users.owner")}
                </Badge>
              ) : (
                user.isInstanceAdmin && (
                  <Badge variant="secondary" className="gap-1 px-1.5 py-0">
                    <ShieldCheck className="size-3" />
                    {t("users.admin")}
                  </Badge>
                )
              )}
            </button>
          </TableCell>
          <TableCell className="text-muted-foreground">
            {user.name && user.name !== user.username ? user.name : "-"}
          </TableCell>
          <TableCell className="tabular-nums">{user.teamCount}</TableCell>
          <TableCell className="text-muted-foreground" suppressHydrationWarning>
            {f.timeAgo(user.createdAt)}
          </TableCell>
          <TableCell>
            {user.suspended ? (
              <Badge variant="destructive" className="gap-1">
                <Ban className="size-3" />
                {t("users.statusOptions.suspended")}
              </Badge>
            ) : (
              <span className="text-muted-foreground">
                {t("users.statusOptions.active")}
              </span>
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
          onOpenChange={(o) => {
            setOpen(o);
            if (!o) onClosed();
          }}
        />
      )}
      {confirmSuspend && (
        <ConfirmAction
          open={confirmSuspend}
          onOpenChange={setConfirmSuspend}
          title={t("users.suspendTitle", { username: user.username })}
          description={t("users.suspendDescription")}
          confirmLabel={t("users.suspend")}
          successMessage={t("users.suspended")}
          onConfirm={async () => {
            const res = await saveUserAdmin(user, { suspended: true });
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
