"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Fingerprint, ShieldAlert } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Bone } from "@/components/ui/skeleton";
import { InfoTip } from "@/components/ui/info-tip";
import { CapabilityCounts } from "@/components/settings/capability-counts";
import { ALL_CAPABILITIES, type Capability } from "@/lib/types/identity";
import { CAPABILITY_META } from "@/lib/capabilities";
import type { TeamRoleDTO } from "@/lib/data/roles/role-list";
import type { ExtensionPermissionGroup } from "@/lib/data/roles/extension-grants";
import { cn } from "@/lib/utils";

export function RoleSummary({
  mode,
  role,
  basedOn,
  name,
  caps,
  extensions,
  extPerms,
  access,
  outOfScope,
  twoFactor,
  loading,
  children,
}: {
  mode: "create" | "edit";
  role?: TeamRoleDTO;
  basedOn?: TeamRoleDTO | null;
  name: string;
  caps: Capability[];
  extensions: ExtensionPermissionGroup[];
  extPerms: string[];
  access: string;
  outOfScope: number;
  twoFactor: boolean;
  loading: boolean;
  children: React.ReactNode;
}) {
  const t = useTranslations("members");
  const granted = caps.filter((c) => c !== "view").length;
  const sensitive = caps.filter((c) => CAPABILITY_META[c].sensitive).length;
  return (
    <aside className="h-fit space-y-4 xl:sticky xl:top-20">
      <Card>
        <CardHeader>
          <CardTitle className="flex w-fit items-center gap-2 text-base">
            {t("roles.editor.summary")}
            <InfoTip
              content={t("roles.editor.summaryInfo")}
              docs="roles.capabilities"
            />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="space-y-2.5 text-sm">
            <div className="flex items-center gap-3">
              <dt className="shrink-0 text-muted-foreground">
                {t("roles.editor.name")}
              </dt>
              <dd className="min-w-0 flex-1 truncate text-right font-medium">
                <Bone loading={loading}>
                  {name.trim() || t("roles.editor.namePlaceholder")}
                </Bone>
              </dd>
            </div>
            {mode === "create" && (
              <div className="flex items-center gap-3">
                <dt className="shrink-0 text-muted-foreground">
                  {t("roles.editor.basedOn")}
                </dt>
                <dd className="min-w-0 flex-1 truncate text-right font-medium">
                  <Bone loading={loading}>
                    {basedOn ? basedOn.name : t("roles.editor.blank")}
                  </Bone>
                </dd>
              </div>
            )}
            {mode === "edit" && (
              <div className="flex items-center gap-3">
                <dt className="shrink-0 text-muted-foreground">
                  {t("roles.editor.members")}
                </dt>
                <dd className="min-w-0 flex-1 truncate text-right font-medium tabular-nums">
                  <Bone loading={loading}>{role?.memberCount ?? 0}</Bone>
                </dd>
              </div>
            )}
            <div className="flex items-center gap-3">
              <dt className="shrink-0 text-muted-foreground">
                {t("roles.editor.access")}
              </dt>
              <dd className="min-w-0 flex-1 truncate text-right font-medium">
                <Bone loading={loading}>{access}</Bone>
              </dd>
            </div>
            <div className="flex items-center gap-3">
              <dt className="shrink-0 text-muted-foreground">
                {t("roles.editor.permissions")}
              </dt>
              <dd className="min-w-0 flex-1 truncate text-right font-medium tabular-nums">
                <Bone loading={loading}>
                  {t("roles.editor.grantedOf", {
                    granted,
                    total: ALL_CAPABILITIES.length - 1,
                  })}
                </Bone>
              </dd>
            </div>
            {outOfScope > 0 && (
              <div className="flex items-center gap-3">
                <dt className="flex shrink-0 items-center gap-1 text-muted-foreground">
                  {t("roles.editor.outOfReach")}
                  <InfoTip
                    content={t("roles.editor.outOfReachInfo")}
                    docs="roles.sensitive"
                  />
                </dt>
                <dd className="min-w-0 flex-1 truncate text-right font-medium tabular-nums">
                  {outOfScope}
                </dd>
              </div>
            )}
            {sensitive > 0 && (
              <div className="flex items-center gap-3">
                <dt className="flex shrink-0 items-center gap-1 text-muted-foreground">
                  <ShieldAlert className="size-3.5 text-amber-500" />
                  {t("roles.editor.sensitive")}
                </dt>
                <dd className="min-w-0 flex-1 truncate text-right font-medium tabular-nums">
                  <Bone loading={loading}>{sensitive}</Bone>
                </dd>
              </div>
            )}
          </dl>

          <div className="space-y-1.5">
            <CapabilityCounts capabilities={caps} loading={loading} />
            {extensions.map((g) => {
              const givable = g.permissions.filter(
                (p) => p.reach !== "instance",
              );
              if (!givable.length) return null;
              const n = givable.filter((p) => extPerms.includes(p.name)).length;
              return (
                <div
                  key={g.slug}
                  className="flex items-center justify-between gap-2 text-xs"
                >
                  <span
                    className={cn(
                      "truncate",
                      n === 0
                        ? "text-muted-foreground/60"
                        : "text-muted-foreground",
                    )}
                  >
                    {g.name}
                  </span>
                  <Badge
                    variant={n === 0 ? "muted" : "secondary"}
                    className="tabular-nums"
                  >
                    {n}/{givable.length}
                  </Badge>
                </div>
              );
            })}
          </div>

          {twoFactor && (
            <Badge variant="outline" className="w-full justify-center gap-1.5">
              <Fingerprint className="size-3" />
              {t("roles.twoFactorRequired")}
            </Badge>
          )}

          {children}
        </CardContent>
      </Card>
    </aside>
  );
}
