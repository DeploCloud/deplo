"use client";

import * as React from "react";
import { Plus, Unlink } from "lucide-react";
import { toast } from "sonner";
import { useTranslations } from "next-intl";
import { useRouter } from "@/lib/nav";
import Link from "@/components/ui/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Bone, Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { AppLogo } from "@/components/shared/project-logo";
import { AnimatedHeight } from "@/components/shared/animated-height";
import { EmptyState } from "@/components/shared/empty-state";
import {
  DatabaseLinkForm,
  useConnectedToast,
} from "@/components/storage/database-link-form";
import { gqlAction } from "@/lib/graphql-client";
import { DEFAULT_LINK_KEY, reachable } from "@/lib/databases/link";
import type {
  AppLinkOption,
  DatabaseAppLink,
} from "@/lib/data/databases/link-options";
import type { DatabaseType } from "@/lib/types/database";
import { DbNoAppsArt } from "@/components/art/data";

export function DatabaseConnectedApps({
  databaseId,
  databaseName,
  databaseType,
  links,
  apps,
}: {
  databaseId: string;
  databaseName: string;
  databaseType: DatabaseType;
  links: DatabaseAppLink[];
  apps: AppLinkOption[];
}) {
  const t = useTranslations("databases.connectedApps");
  const connectedToast = useConnectedToast();
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [unlinking, startUnlink] = React.useTransition();

  // Unlink keeps each variable's current value, so it needs no confirmation.
  function unlink(link: DatabaseAppLink) {
    startUnlink(async () => {
      const res = await gqlAction(
        /* GraphQL */ `
          mutation ($appId: ID!, $databaseId: ID!) {
            disconnectDatabase(appId: $appId, databaseId: $databaseId)
          }
        `,
        { appId: link.appId, databaseId },
      );
      if (!res.ok) return void toast.error(res.error);
      toast.success(
        t("unlinked", { app: link.appName, database: databaseName }),
        { description: t("unlinkedDescription") },
      );
      router.refresh();
    });
  }

  const byApp = new Map<string, DatabaseAppLink[]>();
  for (const l of links) byApp.set(l.appId, [...(byApp.get(l.appId) ?? []), l]);
  const connectedKeys = (appId: string) =>
    (byApp.get(appId) ?? []).map((l) => l.key);

  return (
    <Card>
      <ConnectedAppsHeader>
        {apps.length > 0 && (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            <Plus className="size-4" />
            {t("connect")}
          </Button>
        )}
      </ConnectedAppsHeader>
      <CardContent>
        {byApp.size === 0 ? (
          <p className="text-sm text-muted-foreground">{t("none")}</p>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
            {[...byApp.values()].map((group) => {
              const first = group[0];
              return (
                <div
                  key={first.appId}
                  className="flex items-center gap-3 px-3 py-2.5"
                >
                  <AppLogo logo={first.appLogo} size={28} />
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/apps/${first.appSlug}/environment`}
                      className="block truncate text-sm font-medium hover:underline"
                    >
                      {first.appName}
                    </Link>
                    {first.canManage && (
                      <p className="mt-1 truncate font-mono text-xs text-muted-foreground">
                        {group.map((l) => l.key).join(", ")}
                      </p>
                    )}
                  </div>
                  {!reachable(first.reach) && (
                    <SimpleTooltip content={first.hint}>
                      <Badge
                        variant="outline"
                        className="text-[10px] font-normal whitespace-nowrap text-destructive"
                      >
                        {t("unreachable")}
                      </Badge>
                    </SimpleTooltip>
                  )}
                  {first.canManage && (
                    <SimpleTooltip content={t("unlink")}>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("unlinkNamed", { name: first.appName })}
                        disabled={unlinking}
                        className="text-muted-foreground hover:text-foreground"
                        onClick={() => unlink(first)}
                      >
                        <Unlink className="size-4" />
                      </Button>
                    </SimpleTooltip>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          selfManaged
          className="flex max-h-[85vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
        >
          <DialogHeader className="px-6 pt-6 pb-4">
            <DialogTitle>{t("connect")}</DialogTitle>
            <DialogDescription>
              {t.rich("dialogDescription", {
                name: databaseName,
                strong: (c) => <strong>{c}</strong>,
              })}
            </DialogDescription>
          </DialogHeader>
          <AnimatedHeight scroll={false}>
            <DatabaseLinkForm
              noun="app"
              bodyClassName="max-h-[calc(var(--sheet-room,85vh)-12rem)] border-t border-border"
              targets={apps.map((a) => ({
                id: a.id,
                name: a.name,
                logo: <AppLogo logo={a.logo} size={28} />,
                place: a.place,
                reach: a.reach,
                hint: a.hint,
                defaultKey: DEFAULT_LINK_KEY[databaseType],
                takenKeys: a.keys,
                connectedKeys: connectedKeys(a.id),
              }))}
              empty={
                <EmptyState
                  graphic={<DbNoAppsArt />}
                  title={t("noAppsTitle")}
                  description={t("noAppsDescription")}
                  className="py-10"
                />
              }
              onCancel={() => setOpen(false)}
              onConnect={async (appId, key) => {
                const res = await gqlAction(
                  /* GraphQL */ `
                    mutation ($appId: ID!, $databaseId: ID!, $key: String!) {
                      connectDatabase(
                        appId: $appId
                        databaseId: $databaseId
                        key: $key
                      )
                    }
                  `,
                  { appId, databaseId, key },
                );
                if (res.ok) {
                  setOpen(false);
                  connectedToast(
                    t("connected", {
                      name: apps.find((a) => a.id === appId)?.name ?? "",
                    }),
                    appId,
                  );
                  router.refresh();
                }
                return res;
              }}
            />
          </AnimatedHeight>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function ConnectedAppsHeader({ children }: { children: React.ReactNode }) {
  const t = useTranslations("databases.connectedApps");
  return (
    <CardHeader className="flex-row items-center justify-between space-y-0">
      <CardTitle className="text-base">{t("title")}</CardTitle>
      {children}
    </CardHeader>
  );
}

export function DatabaseConnectedAppsSkeleton() {
  const t = useTranslations("databases.connectedApps");
  return (
    <Card>
      <ConnectedAppsHeader>
        <Bone box>
          <Button size="sm" variant="outline" disabled>
            <Plus className="size-4" />
            {t("connect")}
          </Button>
        </Bone>
      </ConnectedAppsHeader>
      <CardContent>
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
          <div className="flex items-center gap-3 px-3 py-2.5">
            <Skeleton className="size-7 shrink-0 rounded-lg" />
            <div className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">
                <Bone>app-name</Bone>
              </span>
              <p className="mt-1 truncate font-mono text-xs text-muted-foreground">
                <Bone>DATABASE_URL</Bone>
              </p>
            </div>
            <Bone box>
              <Button variant="ghost" size="icon-sm" disabled>
                <Unlink className="size-4" />
              </Button>
            </Bone>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
