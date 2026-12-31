import * as React from "react";
import { Sidebar } from "./sidebar";
import { SidebarProvider } from "./sidebar-state";
import { Topbar } from "./topbar";
import { ShellFrame } from "./shell-frame";
import { UpdateProvider } from "./update-state";
import { NavigationHistoryTracker } from "./navigation-history";
import { NavProgress } from "./nav-progress";
import { ScrollToTop } from "./scroll-to-top";
import { MobileNav } from "./mobile-nav";
import { WarmTabs } from "./warm-tabs";
import { GitConnectToast } from "@/components/shared/git-connect-toast";
import { LoginLinkToast } from "@/components/shared/login-link-toast";
import { DeployActivityProvider } from "./deploy-activity";
import { TeamPulseProvider } from "./team-pulse";
import { MigrationActivityProvider } from "./migration-activity";
import { LogsDisplayVars } from "@/components/shared/logs-display";
import { SaveBarProvider } from "@/components/shared/save-bar/save-bar";
import { SlotActionsProvider } from "@/components/extensions/slot-actions";
import {
  type Slots,
  SlotsProvider,
} from "@/components/extensions/slot-context";
import { ExtensionPagesProvider } from "./extension-pages";
import { CommandPalette } from "@/components/command-palette/command-palette/command-palette";
import type { BreadcrumbGraph } from "@/lib/breadcrumb-model";
import type { ExtensionPages } from "@/lib/data/extensions/pages";
import type { PublicUser } from "@/lib/types/identity";
import type { TeamIdentity, TeamSummary } from "@/lib/types/team";

const NO_SLOTS: Slots = {};

export function AppShell({
  user,
  team,
  teams,
  breadcrumb,
  capabilities,
  isAdmin,
  hasPasskey = false,
  announceV1 = false,
  extensionPages = [],
  instancePages = [],
  extensionSlots = NO_SLOTS,
  banner,
  children,
}: {
  user: PublicUser;
  team: TeamIdentity;
  teams: TeamSummary[];
  breadcrumb: BreadcrumbGraph;
  capabilities: string[];
  isAdmin: boolean;
  // A passkey that works here already counts as a second factor (ADR-0024).
  hasPasskey?: boolean;
  announceV1?: boolean;
  extensionPages?: ExtensionPages[];
  // Pages outside every team, for the provider's own people.
  instancePages?: ExtensionPages[];
  // What extensions add to every page: their entries in the search.
  extensionSlots?: Slots;
  // Shown between the top bar and the page, e.g. while a Deplo move pauses changes.
  banner?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <ExtensionPagesProvider
      pages={extensionPages}
      instancePages={instancePages}
      teamName={team.name}
    >
      <SidebarProvider>
        <LogsDisplayVars />
        <WarmTabs />
        <React.Suspense fallback={null}>
          <NavProgress />
          <ScrollToTop />
        </React.Suspense>
        <TeamPulseProvider key={team.id} userId={user.id}>
          <SlotsProvider slots={extensionSlots}>
            <SlotActionsProvider>
              <DeployActivityProvider key={team.id}>
                <MigrationActivityProvider key={team.id}>
                  <UpdateProvider enabled={isAdmin}>
                    <SaveBarProvider>
                      <ShellFrame
                        contentKey={team.id}
                        banner={banner}
                        sidebar={
                          <>
                            <NavigationHistoryTracker />
                            <GitConnectToast />
                            <LoginLinkToast user={user} />
                            <Sidebar
                              capabilities={capabilities}
                              isAdmin={isAdmin}
                              hasSecondFactor={
                                user.twoFactorEnabled || hasPasskey
                              }
                              announceV1={announceV1}
                            />
                          </>
                        }
                        header={
                          <Topbar
                            user={user}
                            team={team}
                            teams={teams}
                            breadcrumb={breadcrumb}
                            capabilities={capabilities}
                            isAdmin={isAdmin}
                          />
                        }
                      >
                        {children}
                      </ShellFrame>
                      <MobileNav
                        user={user}
                        team={team}
                        teams={teams}
                        capabilities={capabilities}
                        isAdmin={isAdmin}
                        hasSecondFactor={user.twoFactorEnabled || hasPasskey}
                      />
                      <CommandPalette
                        userId={user.id}
                        team={team}
                        teams={teams}
                        breadcrumb={breadcrumb}
                        capabilities={capabilities}
                        isAdmin={isAdmin}
                      />
                    </SaveBarProvider>
                  </UpdateProvider>
                </MigrationActivityProvider>
              </DeployActivityProvider>
            </SlotActionsProvider>
          </SlotsProvider>
        </TeamPulseProvider>
      </SidebarProvider>
    </ExtensionPagesProvider>
  );
}
