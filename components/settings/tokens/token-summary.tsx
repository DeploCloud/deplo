"use client";

import * as React from "react";
import { ShieldAlert, FolderTree, ServerCog } from "lucide-react";
import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Bone } from "@/components/ui/skeleton";
import { InfoTip } from "@/components/ui/info-tip";
import { CapabilityCounts } from "@/components/settings/capability-counts";
import { ALL_CAPABILITIES, type Capability } from "@/lib/types/identity";
import { CAPABILITY_META } from "@/lib/capabilities";

export function TokenSummary({
  mode,
  name,
  preset,
  caps,
  access,
  scoped,
  instanceAdmin,
  loading,
  children,
}: {
  mode: "create" | "edit";
  name: string;
  /** The template the permissions match, or null for a custom set. */
  preset: string | null;
  caps: Capability[];
  access: string;
  scoped: boolean;
  instanceAdmin: boolean;
  loading: boolean;
  children: React.ReactNode;
}) {
  const t = useTranslations("tokens.editor");
  const granted = caps.filter((c) => c !== "view").length;
  const sensitive = caps.filter((c) => CAPABILITY_META[c].sensitive).length;
  return (
    <aside className="h-fit space-y-4 lg:sticky lg:top-20">
      <Card>
        <CardHeader>
          <CardTitle className="flex w-fit items-center gap-2 text-base">
            {t("summary")}
            <InfoTip content={t("summaryInfo")} docs="tokens.capabilities" />
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="space-y-2.5 text-sm">
            <div className="flex items-center gap-3">
              <dt className="shrink-0 text-muted-foreground">{t("name")}</dt>
              <dd className="min-w-0 flex-1 truncate text-right font-medium">
                {loading && mode === "edit" ? (
                  <Bone>{t("tokenName")}</Bone>
                ) : (
                  name.trim() || "-"
                )}
              </dd>
            </div>
            <div className="flex items-center gap-3">
              <dt className="shrink-0 text-muted-foreground">
                {t("template")}
              </dt>
              <dd className="min-w-0 flex-1 truncate text-right font-medium">
                <Bone loading={loading}>{preset ?? t("custom")}</Bone>
              </dd>
            </div>
            <div className="flex items-center gap-3">
              <dt className="shrink-0 text-muted-foreground">
                {t("permissions")}
              </dt>
              <dd className="min-w-0 flex-1 truncate text-right font-medium tabular-nums">
                <Bone loading={loading}>
                  {t("granted", {
                    granted,
                    total: ALL_CAPABILITIES.length - 1,
                  })}
                </Bone>
              </dd>
            </div>
            {sensitive > 0 && (
              <div className="flex items-center gap-3">
                <dt className="flex shrink-0 items-center gap-1 text-muted-foreground">
                  <ShieldAlert className="size-3.5 text-amber-500" />
                  {t("sensitive")}
                </dt>
                <dd className="min-w-0 flex-1 truncate text-right font-medium tabular-nums">
                  <Bone loading={loading}>{sensitive}</Bone>
                </dd>
              </div>
            )}
            <div className="flex items-center gap-3">
              <dt className="shrink-0 text-muted-foreground">{t("access")}</dt>
              <dd className="min-w-0 flex-1 truncate text-right font-medium">
                <Bone loading={loading}>{access}</Bone>
              </dd>
            </div>
          </dl>

          <div className="space-y-1.5">
            <CapabilityCounts capabilities={caps} loading={loading} />
          </div>

          {scoped && (
            <Badge variant="outline" className="w-full justify-center gap-1.5">
              <FolderTree className="size-3" />
              {t("limited")}
            </Badge>
          )}
          {instanceAdmin && (
            <Badge variant="outline" className="w-full justify-center gap-1.5">
              <ServerCog className="size-3" />
              {t("instanceAdmin")}
            </Badge>
          )}

          {children}
        </CardContent>
      </Card>
    </aside>
  );
}
