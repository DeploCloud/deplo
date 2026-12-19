"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import Link from "@/components/ui/link";
import { useFlatPathname, useRouter } from "@/lib/nav";
import { titleClass } from "@/components/shared/page-header";
import {
  Plus,
  Crown,
  UserCog,
  Eye,
  Shield,
  Lock,
  FileText,
  Copy,
  Fingerprint,
  type LucideIcon,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Badge } from "@/components/ui/badge";
import { Bone } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { TeamRoleDTO } from "@/lib/data/roles/role-list";

const ROLE_ICON: Record<string, LucideIcon> = {
  owner: Crown,
  member: UserCog,
  viewer: Eye,
};

export function RolesRail({
  roles,
  canManage,
  loading = false,
}: {
  roles: TeamRoleDTO[];
  canManage: boolean;
  loading?: boolean;
}) {
  const t = useTranslations("members");
  const router = useRouter();
  const pathname = useFlatPathname();
  const activeId = pathname.startsWith("/settings/roles/")
    ? pathname.slice("/settings/roles/".length).split("/")[0]
    : null;

  return (
    <div className="space-y-2 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
      <div className="flex items-center justify-between gap-2 px-1">
        <h2 className={titleClass.group}>
          {t("roles.title")}
          <span className="ml-1.5 text-muted-foreground/70 tabular-nums">
            <Bone loading={loading}>{roles.length}</Bone>
          </span>
        </h2>
        {canManage && (
          <Bone box loading={loading}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="outline">
                  <Plus className="size-4" />
                  {t("roles.newTitle")}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-60">
                <DropdownMenuItem
                  className="cursor-pointer"
                  onSelect={() => router.push("/settings/roles/new")}
                >
                  <FileText className="size-4" />
                  <span className="flex flex-col">
                    <span>{t("roles.rail.scratch")}</span>
                    <span className="text-xs leading-relaxed text-muted-foreground">
                      {t("roles.rail.scratchHint")}
                    </span>
                  </span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>
                  {t("roles.rail.fromExisting")}
                </DropdownMenuLabel>
                {roles.map((r) => (
                  <DropdownMenuItem
                    key={r.id}
                    className="cursor-pointer"
                    onSelect={() =>
                      router.push(`/settings/roles/new?from=${r.id}`)
                    }
                  >
                    <Copy className="size-4" />
                    <span className="min-w-0 flex-1 truncate">{r.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {r.capabilities.filter((c) => c !== "view").length}
                    </span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </Bone>
        )}
      </div>

      <nav className="space-y-1">
        {roles.map((role) => {
          const Icon = role.builtinKey ? ROLE_ICON[role.builtinKey] : Shield;
          const active = role.id === activeId;
          const granted = role.capabilities.filter((c) => c !== "view").length;
          const className = cn(
            "flex items-center gap-2.5 rounded-xl border px-2.5 py-2 transition-colors",
            active
              ? "border-primary bg-primary-wash"
              : "border-transparent hover:bg-accent",
          );
          const body = (
            <>
              <Bone box loading={loading}>
                <span
                  className={cn(
                    "flex size-7 shrink-0 items-center justify-center rounded-md",
                    role.builtinKey === "owner"
                      ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                      : active
                        ? "bg-primary-wash-strong text-primary"
                        : "bg-muted text-muted-foreground",
                  )}
                >
                  <Icon className="size-3.5" aria-hidden />
                </span>
              </Bone>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-medium">
                    <Bone loading={loading}>{role.name}</Bone>
                  </span>
                  {role.locked && (
                    <Lock
                      className="size-3 shrink-0 text-muted-foreground"
                      aria-label={t("roles.rail.locked")}
                    />
                  )}
                  {role.requireTwoFactor && (
                    <SimpleTooltip content={t("roles.rail.twoFactorTip")}>
                      <span className="leading-none">
                        <Fingerprint
                          className="size-3 shrink-0 text-muted-foreground"
                          aria-label={t("roles.twoFactorRequired")}
                        />
                      </span>
                    </SimpleTooltip>
                  )}
                </span>
                <span className="block truncate text-xs text-muted-foreground tabular-nums">
                  <Bone loading={loading}>
                    {granted === 0
                      ? t("viewOnly")
                      : t("permissionCount", { count: granted })}
                    {role.memberCount > 0 &&
                      ` · ${t("roles.rail.memberCount", { count: role.memberCount })}`}
                  </Bone>
                </span>
              </span>
              {role.modified && !role.locked && (
                <Badge variant="outline" className="shrink-0">
                  {t("roles.rail.edited")}
                </Badge>
              )}
            </>
          );
          return loading ? (
            <div key={role.id} className={className}>
              {body}
            </div>
          ) : (
            <Link
              key={role.id}
              href={`/settings/roles/${role.id}`}
              aria-current={active ? "page" : undefined}
              className={className}
            >
              {body}
            </Link>
          );
        })}

        {activeId === "new" && (
          <div className="flex items-center gap-2.5 rounded-xl border border-dashed border-primary bg-primary-wash px-2.5 py-2">
            <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary-wash-strong text-primary">
              <Plus className="size-3.5" aria-hidden />
            </span>
            <span className="text-sm font-medium">{t("roles.newTitle")}</span>
          </div>
        )}
      </nav>
    </div>
  );
}

const SKELETON_ROLES: TeamRoleDTO[] = ["Owner", "Member", "Viewer"].map(
  (name) => ({
    id: name,
    name,
    description: null,
    builtinKey: null,
    capabilities: [],
    extensionPermissions: [],
    requireTwoFactor: false,
    memberCount: 0,
    modified: false,
    locked: false,
    scope: null,
    createdAt: "",
  }),
);

/** The three roles every team starts with. */
export function RolesRailSkeleton() {
  return <RolesRail roles={SKELETON_ROLES} canManage loading />;
}
