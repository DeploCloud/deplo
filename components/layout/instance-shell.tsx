"use client";

import * as React from "react";
import { ChevronDown, Plus } from "lucide-react";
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
import type { ExtensionPages } from "@/lib/data/extensions/pages";
import { usePathname } from "@/lib/nav";
import type { PublicUser } from "@/lib/types/identity";
import {
  ExtensionIcon,
  ExtensionPagesProvider,
  useInstanceArea,
} from "./extension-pages";
import { canSee } from "./nav-config/nav-item";
import { NavProgress } from "./nav-progress";
import { NavigationHistoryTracker } from "./navigation-history";
import { Sidebar } from "./sidebar";
import { SidebarProvider } from "./sidebar-state";
import { UserMenu } from "./user-menu";

const NO_CAPABILITIES: ReadonlySet<string> = new Set();

/** The frame around the instance area's pages. AppShell needs a team, and the provider's staff may have none. */
export function InstanceShell({
  user,
  pages,
  teamHref,
  teamName,
  canCreateTeam,
  isAdmin,
  banner,
  children,
}: {
  user: PublicUser;
  pages: ExtensionPages[];
  // The last team they were in, or null for a person in none.
  teamHref: string | null;
  teamName?: string;
  canCreateTeam: boolean;
  isAdmin: boolean;
  banner?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <ExtensionPagesProvider
      instancePages={pages}
      teamHref={teamHref}
      teamName={teamName}
    >
      <SidebarProvider>
        <React.Suspense fallback={null}>
          <NavProgress />
        </React.Suspense>
        <NavigationHistoryTracker />
        <div className="flex h-dvh w-full overflow-hidden">
          <Sidebar search={false} isAdmin={isAdmin} />
          <div className="flex min-w-0 flex-1 flex-col">
            <InstanceTopbar
              user={user}
              pages={pages}
              teamHref={teamHref}
              canCreateTeam={canCreateTeam}
              isAdmin={isAdmin}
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
  isAdmin,
}: {
  user: PublicUser;
  pages: ExtensionPages[];
  teamHref: string | null;
  canCreateTeam: boolean;
  isAdmin: boolean;
}) {
  const t = useTranslations("shell");
  const pathname = usePathname();
  const [createOpen, setCreateOpen] = React.useState(false);
  const { menu, home } = useInstanceArea(pathname);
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
          {menu.map((section, i) => (
            <React.Fragment key={i}>
              {i > 0 && <DropdownMenuSeparator />}
              {section.items
                .filter((item) => canSee(item, NO_CAPABILITIES, isAdmin))
                .map((item) => (
                  <DropdownMenuItem
                    key={item.href}
                    asChild
                    className={
                      item.href === pathname ? "bg-secondary" : undefined
                    }
                  >
                    <Link
                      href={item.href}
                      outsideTeam
                      aria-current={item.href === pathname ? "page" : undefined}
                      className="cursor-pointer"
                    >
                      <item.icon className="size-4" />
                      <span className="truncate">
                        {item.text ?? t(`nav.label.${item.label}`)}
                      </span>
                    </Link>
                  </DropdownMenuItem>
                ))}
            </React.Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <span className="hidden min-w-0 items-center gap-2 text-sm font-medium md:flex">
        {teamHref && !home && (
          <>
            <Link
              href={`${teamHref}/settings`}
              outsideTeam
              className="cursor-pointer text-muted-foreground transition-colors hover:text-foreground"
            >
              {t("nav.label.settings")}
            </Link>
            <span className="text-muted-foreground/40" aria-hidden>
              /
            </span>
          </>
        )}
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
