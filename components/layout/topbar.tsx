"use client";

import * as React from "react";
import { useFlatPathname } from "@/lib/nav";
import { Search, Settings } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import Link from "@/components/ui/link";
import { BrandMark } from "@/components/brand/brand-logo";
import { MigrationChip } from "./migration-activity";
import { UpdateChip } from "./update-chip";
import { SecurityAlertPill } from "@/components/security-updates/security-alert-pill";
import { UserMenu } from "./user-menu";
import { openPalette } from "@/components/command-palette/palette-open";
import { TeamSwitcher } from "./team-switcher";
import { Breadcrumbs } from "./breadcrumbs";
import {
  ExtensionIcon,
  useExtensionName,
  useInstanceArea,
} from "./extension-pages";
import { isNonTeamSettings, segmentLabelKey } from "./nav-config/active-route";
import type { NavLabel } from "./nav-config/nav-item";
import type { BreadcrumbGraph } from "@/lib/breadcrumb-model";
import type { PublicUser } from "@/lib/types/identity";
import type { TeamIdentity, TeamSummary } from "@/lib/types/team";

export function Topbar({
  user,
  team,
  teams,
  breadcrumb: graph,
  capabilities = [],
  isAdmin = false,
}: {
  user: PublicUser;
  team: TeamIdentity;
  teams: TeamSummary[];
  breadcrumb: BreadcrumbGraph;
  capabilities?: string[];
  isAdmin?: boolean;
}) {
  const t = useTranslations("shell");
  const nav = useTranslations("shell.nav");
  const pathname = useFlatPathname();
  const hideTeam = isNonTeamSettings(pathname);
  const area = useInstanceArea(pathname);
  const crumb = useExtensionName(pathname) ?? breadcrumb(pathname, nav);

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-background/80 px-4 backdrop-blur-md">
      <Link
        href="/"
        aria-label={nav("label.overview")}
        className="-ml-2 grid size-11 place-items-center text-foreground md:hidden"
      >
        <BrandMark size={19} />
      </Link>
      <span className="-mx-1 text-xl text-ring md:hidden" aria-hidden>
        /
      </span>

      {area.open && area.home ? (
        <span className="flex items-center gap-2 text-sm font-medium">
          <ExtensionIcon
            url={area.home.iconUrl}
            className="size-4 text-muted-foreground"
          />
          {area.home.name}
        </span>
      ) : hideTeam ? (
        <span className="flex items-center gap-2 text-sm font-medium">
          <Settings className="size-4 text-muted-foreground" />
          {nav("label.settings")}
        </span>
      ) : (
        <TeamSwitcher team={team} teams={teams} />
      )}

      <React.Suspense
        fallback={
          <span className="hidden items-center gap-2 sm:flex">
            <span className="text-muted-foreground/40">/</span>
            <span className="text-sm text-muted-foreground">{crumb}</span>
          </span>
        }
      >
        <Breadcrumbs
          pathname={pathname}
          graph={graph}
          capabilities={capabilities}
          fallback={crumb}
        />
      </React.Suspense>

      <div className="flex flex-1 items-center justify-end gap-2">
        <Button
          variant="ghost"
          size="icon-sm"
          className="md:hidden"
          aria-label={t("search")}
          aria-keyshortcuts="Meta+K Control+K"
          onClick={openPalette}
        >
          <Search className="size-5" />
        </Button>
        <MigrationChip canOpen={isAdmin} />
        <UpdateChip />
        <SecurityAlertPill teamId={team.id} />
        <UserMenu user={user} />
      </div>
    </header>
  );
}

function breadcrumb(
  pathname: string,
  t: ReturnType<typeof useTranslations<"shell.nav">>,
): string {
  if (pathname === "/") return t("label.overview");
  const segs = pathname.split("/").filter(Boolean);
  const seg =
    segs[0] === "settings" && segs.length > 1 ? segs[1] : (segs[0] ?? "");
  const key = `label.${segmentLabelKey(seg)}` as `label.${NavLabel}`;
  if (t.has(key)) return t(key);
  const words = seg.replaceAll("-", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}
