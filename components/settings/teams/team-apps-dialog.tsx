"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { MoreHorizontal } from "lucide-react";
import { useRouter } from "@/lib/nav";
import { gqlAction } from "@/lib/graphql-client";
import type {
  InstanceAppDTO,
  InstanceTeamDTO,
} from "@/lib/data/team-lifecycle/list";
import { Bone } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { StatusBadge, useLifecycleActions } from "./lifecycle-actions";

const APPS = `query ($id: ID!) { instanceTeamApps(teamId: $id) { id name slug productionUrl suspendedAt suspendedReason suspendedPayUrl closesAt closureHeld pendingStops } }`;
const SKELETON_APPS = ["acme-web", "acme-api"];

// DEP-279: one App of a team suspended or closed while the rest carries on.
export function TeamAppsDialog({
  team,
  graceDays,
  hasOrigin,
  onClose,
}: {
  team: InstanceTeamDTO;
  graceDays: number;
  hasOrigin: boolean;
  onClose: () => void;
}) {
  const t = useTranslations("teams.lifecycle.admin");
  const router = useRouter();
  const [apps, setApps] = React.useState<InstanceAppDTO[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [version, setVersion] = React.useState(0);

  React.useEffect(() => {
    const ac = new AbortController();
    void gqlAction<{ instanceTeamApps: InstanceAppDTO[] }, InstanceAppDTO[]>(
      APPS,
      { id: team.id },
      (d) => d.instanceTeamApps,
      { signal: ac.signal },
    ).then((res) => {
      if (ac.signal.aborted) return;
      if (res.ok) setApps(res.data ?? []);
      else setError(res.error);
    });
    return () => ac.abort();
  }, [team.id, version]);

  const changed = () => {
    setVersion((v) => v + 1);
    router.refresh();
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {t("appsDialog.title", { team: team.name })}
          </DialogTitle>
          <DialogDescription className="text-balance">
            {t("appsDialog.description")}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p role="alert" className="text-sm text-balance text-destructive">
            {error}
          </p>
        ) : apps?.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border px-3 py-8 text-center text-sm text-balance text-muted-foreground">
            {t("appsDialog.empty")}
          </p>
        ) : (
          <ul
            aria-busy={!apps || undefined}
            className="max-h-[60vh] divide-y divide-border overflow-y-auto rounded-xl border border-border"
          >
            {apps
              ? apps.map((app) => (
                  <AppRow
                    key={app.id}
                    app={app}
                    graceDays={graceDays}
                    onDone={changed}
                    closesTeam={
                      team.deleteWhenEmpty &&
                      apps.every((a) => a.id === app.id || a.closesAt)
                        ? { team: team.name, hasOrigin }
                        : null
                    }
                  />
                ))
              : SKELETON_APPS.map((name) => (
                  <li key={name} className="px-3 py-2 text-sm">
                    <Bone>{name}</Bone>
                    <span className="block text-xs">
                      <Bone>{`${name}.example.com`}</Bone>
                    </span>
                  </li>
                ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

// Two Apps may share a name; the address tells them apart.
export const appAddress = (
  app: Pick<InstanceAppDTO, "productionUrl" | "slug">,
) => app.productionUrl?.replace(/^https?:\/\//, "") || app.slug;

function AppRow({
  app,
  graceDays,
  onDone,
  closesTeam,
}: {
  app: InstanceAppDTO;
  graceDays: number;
  onDone: () => void;
  /** The team's last live App, in a team that goes with it. */
  closesTeam: { team: string; hasOrigin: boolean } | null;
}) {
  const t = useTranslations("teams.lifecycle.admin.app");
  const lifecycle = useLifecycleActions(
    { kind: "app", ...app },
    graceDays,
    onDone,
    closesTeam
      ? t(closesTeam.hasOrigin ? "closesTeamOrigin" : "closesTeam", {
          team: closesTeam.team,
        })
      : undefined,
  );
  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2">
      <span className="min-w-0 text-sm">
        <span className="block truncate font-medium">{app.name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {appAddress(app)}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <StatusBadge state={app} />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="-me-1"
              aria-label={t("menu", { app: app.name })}
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            {lifecycle.items}
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
      {lifecycle.dialogs}
    </li>
  );
}
