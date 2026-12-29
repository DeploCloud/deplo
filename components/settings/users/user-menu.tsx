"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import { toast } from "sonner";
import {
  ShieldCheck,
  ShieldOff,
  Ban,
  UserCheck,
  UserCog,
  MoreHorizontal,
  Trash2,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";
import type { GlobalUserDTO } from "@/lib/data/members/instance-users";
import { saveUserAdmin } from "@/components/settings/users/save-user-admin";

export function UserMenu({
  user,
  isSelf,
  onManage,
  onSuspend,
  onDelete,
}: {
  user: GlobalUserDTO;
  isSelf: boolean;
  onManage: () => void;
  onSuspend: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("members");
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const ownerLocked = user.isInstanceOwner;

  function flip(patch: { isInstanceAdmin?: boolean; suspended?: boolean }) {
    startTransition(async () => {
      const res = await saveUserAdmin(user, patch);
      if (res.ok) {
        toast.success(t("users.updated"));
        router.refresh();
      } else {
        toast.error(res.error);
      }
    });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="-mr-1 shrink-0"
          aria-label={t("users.menu", { username: user.username })}
        >
          <MoreHorizontal className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <SimpleTooltip content={t("users.manageTip")} side="left">
          <DropdownMenuItem onSelect={onManage}>
            <UserCog className="size-4" />
            {t("users.manage")}
          </DropdownMenuItem>
        </SimpleTooltip>
        <DropdownMenuSeparator />
        <SimpleTooltip
          content={
            ownerLocked ? t("users.ownerAlwaysAdmin") : t("users.adminTip")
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
              ? t("users.removeAdmin")
              : t("users.makeAdmin")}
          </DropdownMenuItem>
        </SimpleTooltip>
        <SimpleTooltip
          content={
            ownerLocked ? t("users.ownerNoSuspend") : t("users.suspendTip")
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
                onSuspend();
              }
            }}
          >
            {user.suspended ? (
              <UserCheck className="size-4" />
            ) : (
              <Ban className="size-4" />
            )}
            {user.suspended ? t("users.reactivate") : t("users.suspend")}
          </DropdownMenuItem>
        </SimpleTooltip>
        <DropdownMenuSeparator />
        <SimpleTooltip
          content={
            isSelf
              ? t("users.noDeleteSelf")
              : ownerLocked
                ? t("users.ownerNoDelete")
                : t("users.deleteTip")
          }
          side="left"
        >
          <DropdownMenuItem
            variant="destructive"
            disabled={isSelf || ownerLocked || pending}
            onSelect={onDelete}
          >
            <Trash2 className="size-4" />
            {t("users.delete")}
          </DropdownMenuItem>
        </SimpleTooltip>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
