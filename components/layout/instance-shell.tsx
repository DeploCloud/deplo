"use client";

import * as React from "react";
import { ArrowLeft, ChevronDown, Plus } from "lucide-react";
import { useTranslations } from "next-intl";

import { BrandMark } from "@/components/brand/brand-logo";
import { CreateTeamDialog } from "@/components/teams/create-team-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import Link from "@/components/ui/link";
import type { ExtensionPages } from "@/lib/data/extension-pages";
import { usePathname } from "@/lib/nav";
import type { PublicUser } from "@/lib/types/identity";
import { ExtensionIcon, ExtensionPagesProvider } from "./extension-pages";
import { NavProgress } from "./nav-progress";
import { NavigationHistoryTracker } from "./navigation-history";
import { Sidebar } from "./sidebar";
import { SidebarProvider } from "./sidebar-state";
import { UserMenu } from "./user-menu";

/** The frame around the instance area's pages. AppShell needs a team, and the provider's staff may have none. */
export function InstanceShell({
  user,
  pages,
  teamHref,
  canCreateTeam,
  banner,
  children,
}: {
  user: PublicUser;
  pages: ExtensionPages[];
  // The last team they were in, or null for a person in none.
  teamHref: string | null;
  canCreateTeam: boolean;
  banner?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <ExtensionPagesProvider pages={pages} backHref={teamHref}>
      <SidebarProvider>
        <React.Suspense fallback={null}>
          <NavProgress />
        </React.Suspense>
        <NavigationHistoryTracker />
        <div className="flex h-dvh w-full overflow-hidden">
          <Sidebar search={false} />
          <div className="flex min-w-0 flex-1 flex-col">
            <InstanceTopbar
              user={user}
              pages={pages}
              teamHref={teamHref}
              canCreateTeam={canCreateTeam}
            />
            {banner}
            <main className="flex min-h-0 flex-1 flex-col overflow-hidden max-md:pb-[env(safe-area-inset-bottom)]">
              {children}
            </main>
          </div>
        </div>
      </SidebarProvider>
    </ExtensionPagesProvider>
  );
}

function InstanceTopbar({
  user,
  pages,
  teamHref,
  canCreateTeam,
}: {
  user: PublicUser;
  pages: ExtensionPages[];
  teamHref: string | null;
  canCreateTeam: boolean;
}) {
  const t = useTranslations("shell");
  const pathname = usePathname();
  const [createOpen, setCreateOpen] = React.useState(false);
  const extension =
    pages.find((e) => e.pages.some((p) => p.href === pathname)) ?? pages[0];
  const page = extension.pages.find((p) => p.href === pathname);

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-3 border-b border-border bg-background/80 px-4 backdrop-blur-md">
      <Link
        href="/"
        aria-label={t("nav.label.overview")}
        className="-ms-2 grid size-11 place-items-center text-foreground md:hidden"
      >
        <BrandMark size={19} />
      </Link>
      <span className="-mx-1 text-xl text-ring md:hidden" aria-hidden>
        /
      </span>

      {/* The sidebar is hidden below md: this menu is the way between pages. */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            className="flex h-11 min-w-0 cursor-pointer items-center gap-2 rounded-lg px-2.5 text-[15px] hover:bg-accent md:hidden"
          >
            <ExtensionIcon
              url={(page ?? extension).iconUrl}
              className="size-4 shrink-0 text-muted-foreground"
            />
            <span className="truncate font-medium">
              {page?.title ?? extension.name}
            </span>
            <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          {pages.map((e, i) => (
            <React.Fragment key={e.installationId}>
              {i > 0 && <DropdownMenuSeparator />}
              {e.pages.map((p) => (
                <DropdownMenuItem
                  key={p.href}
                  asChild
                  className={p === page ? "bg-secondary" : undefined}
                >
                  <Link
                    href={p.href}
                    aria-current={p === page ? "page" : undefined}
                    className="cursor-pointer"
                  >
                    <ExtensionIcon url={p.iconUrl} className="size-4" />
                    <span className="truncate">{p.title}</span>
                  </Link>
                </DropdownMenuItem>
              ))}
            </React.Fragment>
          ))}
          {teamHref && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href={teamHref} className="cursor-pointer">
                  <ArrowLeft className="size-4" />
                  {t("nav.label.backToOverview")}
                </Link>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <span className="hidden min-w-0 items-center gap-2 text-sm font-medium md:flex">
        <ExtensionIcon
          url={extension.iconUrl}
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="truncate">{extension.name}</span>
        {page && (
          <>
            <span className="text-muted-foreground/40" aria-hidden>
              /
            </span>
            <span className="truncate">{page.title}</span>
          </>
        )}
      </span>

      <div className="flex flex-1 items-center justify-end gap-2">
        {/* An admin in no team would have no other way to one, nor to Settings. */}
        {!teamHref && canCreateTeam && (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCreateOpen(true)}
            >
              <Plus />
              {t("teams.create")}
            </Button>
            <CreateTeamDialog open={createOpen} onOpenChange={setCreateOpen} />
          </>
        )}
        <UserMenu user={user} settings={teamHref !== null} />
      </div>
    </header>
  );
}
